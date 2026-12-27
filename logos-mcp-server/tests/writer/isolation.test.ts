import { execFileSync, spawn, spawnSync } from "child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { PassThrough } from "stream";
import { fileURLToPath } from "url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APPROVAL_SOURCE, readAnswer } from "../../src/writer/approval.js";
import { acquireLock } from "../../src/writer/journal.js";
import { appSource, writeEndpoint } from "../../src/writer/endpoint.js";
import { describePlan } from "../../src/writer/describe.js";
import { buildSwift } from "../../src/writer/swift-build.js";
import { whenClosed } from "../../src/writer/system.js";
import { HELPER_SOURCE, shownReference } from "../../src/writer/ui-helper.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const src = join(ROOT, "src");
const canBuild = process.platform === "darwin" && existsSync("/usr/bin/swiftc");

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "logos-notes-home-")); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

/** Every source file reachable from an entry point through relative imports. */
function reachable(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  for (const [, path] of readFileSync(entry, "utf8").matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g)) {
    reachable(resolve(dirname(entry), path.replace(/\.js$/, ".ts")), seen);
  }
  return seen;
}

describe("what can change notes, and what cannot", () => {
  it("the study server and its commands never load the part that makes changes", () => {
    for (const entry of ["index.ts", "cli.ts"]) {
      const files = [...reachable(join(src, entry))];
      expect(files.length).toBeGreaterThan(1);
      expect(files.filter((f) => f.startsWith(join(src, "writer")))).toEqual([]);
    }
  });
  it("the local server listens on no network port", () => {
    const text = [...reachable(join(src, "writer", "main.ts"))].map((f) => readFileSync(f, "utf8")).join("\n");
    expect(text).not.toMatch(/streamableHttp|startHttpTransport|node:http|from "https?"/);
  });
  it("the ChatGPT extension is still built from the study server alone", () => {
    expect(readFileSync(join(ROOT, "scripts", "build-extension.mjs"), "utf8")).not.toContain("writer");
  });
  it("no database is opened for writing", () => {
    const files = readdirSync(join(src, "writer")).map((f) => readFileSync(join(src, "writer", f), "utf8")).join("\n");
    expect(files).not.toMatch(/\b(INSERT|UPDATE|DELETE FROM|REPLACE INTO|DROP|ALTER|VACUUM)\b/);
    expect(files).not.toMatch(/better-sqlite3|node:sqlite|sqlite3"/);
    expect(HELPER_SOURCE).not.toMatch(/AXIsProcessTrustedWithOptions|NSAppleScript|Process\(\)|sqlite/);
  });
  it("runs over stdio, is off by default and leaves nothing behind", async () => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [TSX, join(src, "writer", "main.ts")], cwd: home, stderr: "ignore",
      env: { PATH: process.env.PATH ?? "", HOME: home, LOGOS_MCP_TRANSPORT: "http", LOGOS_MCP_HTTP_PORT: "0" },
    }));
    try {
      expect((await client.listTools()).tools).toHaveLength(20);
      const made = await client.callTool({ name: "create_note", arguments: { notebook: "N", text: "x" } });
      expect(made.structuredContent).toMatchObject({ state: "refused", reason: "disabled" });
      expect(readdirSync(home)).toEqual([]);
    } finally {
      await client.close();
    }
  }, 20_000);
  it("stops when the client closes the server's input", async () => {
    const input = new PassThrough();
    const signal = whenClosed(input);
    input.resume();
    expect(signal.aborted).toBe(false);
    input.end();
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
  });
  const LOADER = join(ROOT, "node_modules", "tsx", "dist", "loader.mjs");
  it.runIf(process.platform === "darwin")("ends in order when the client is gone and a reply cannot be written", async () => {
    const child = spawn(process.execPath, ["--import", LOADER, join(src, "writer", "main.ts")], { cwd: ROOT, env: { PATH: process.env.PATH ?? "", HOME: home, NODE_NO_WARNINGS: "1" } });
    let errors = "";
    child.stderr.on("data", (d) => (errors += d));
    const exited = new Promise((done) => child.once("exit", done));
    const send = (id: number, method: string, params: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    send(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } });
    await new Promise((done) => child.stdout.once("data", done));
    child.stdout.destroy();
    send(2, "tools/list", {});
    send(3, "tools/list", {});
    expect([await exited, errors]).toEqual([0, ""]);
  }, 20_000);
  it("closes once, however often and by whichever signal it is asked", async () => {
    const script = join(home, "ending.ts");
    writeFileSync(script, `import { whenClosed } from ${JSON.stringify(join(src, "writer", "system.ts"))};
      const alive = setInterval(() => {}, 1000);
      whenClosed().addEventListener("abort", () => { console.log("closing"); setTimeout(() => clearInterval(alive), 500); });
      console.log("ready");`);
    const child = spawn(process.execPath, ["--import", LOADER, script], { stdio: ["ignore", "pipe", "ignore"] });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    const exited = new Promise((done) => child.once("close", done));
    await vi.waitFor(() => expect(output).toContain("ready"), { timeout: 10_000 });
    child.kill("SIGHUP");
    await vi.waitFor(() => expect(output).toContain("closing"));
    child.kill("SIGTERM");
    child.kill("SIGINT");
    expect([await exited, output]).toEqual([0, "ready\nclosing\n"]);
  }, 20_000);
});

describe("the lock", () => {
  it("is freed when the process holding it is killed", async () => {
    const script = join(home, "hold.ts");
    writeFileSync(script, `import { acquireLock } from ${JSON.stringify(join(src, "writer", "journal.ts"))};
      void acquireLock(${JSON.stringify(home)}).then((r) => { console.log(r ? "held " + process.pid : "no"); setInterval(() => {}, 1000); });`);
    const child = spawn(process.execPath, ["--import", join(ROOT, "node_modules", "tsx", "dist", "loader.mjs"), script], { stdio: ["ignore", "pipe", "ignore"] });
    const line = await new Promise<string>((done) => child.stdout.once("data", (d) => done(String(d))));
    expect(line).toContain("held");
    expect(await acquireLock(home)).toBeNull();
    child.kill("SIGKILL");
    let release: Awaited<ReturnType<typeof acquireLock>> = null;
    for (let i = 0; i < 50 && !release; i++) {
      await new Promise((r) => setTimeout(r, 50));
      release = await acquireLock(home);
    }
    expect(release).not.toBeNull();
    await release!();
  });
});

describe("the approval window", () => {
  it("counts only its own button as a yes", () => {
    expect(readAnswer("approved\n")).toBe("approved");
    expect(readAnswer("expired\n")).toBe("expired");
    for (const other of ["", "declined", "Approved", "approved: x", "approved\napproved"]) expect(readAnswer(other)).toBe("declined");
  });
  it("cannot be answered with a key, and waits before it can be clicked", () => {
    // Return means Cancel, and no key means yes.
    expect(APPROVAL_SOURCE.match(/\w+\.keyEquivalent/g)).toEqual(["cancel.keyEquivalent"]);
    expect(APPROVAL_SOURCE).toMatch(/approve\.isEnabled = request\.picture != nil/);
  });
  it.runIf(canBuild)("shows every word, and declines what it cannot read", async () => {
    const [window, test] = await Promise.all([buildSwift("approval", APPROVAL_SOURCE, [], home), buildSwift("approval-test", APPROVAL_SOURCE, ["-D", "SELFTEST"], home)]);
    expect(execFileSync(window, { input: "not json", encoding: "utf8" })).toBe("declined\n");
    const text = Array.from({ length: 400 }, (_, i) => `Line ${i} “quoted” אהבה`).join("\n");
    const request = describePlan([{ change: "create_note", notebook: { id: "a", title: "Gifts" }, anchor: "John 3:16", text }], "ChatGPT, personal account");
    const drawn = execFileSync(test, { input: JSON.stringify({ ...request, seconds: 1, picture: join(home, "w.png") }), encoding: "utf8" });
    expect(drawn).toContain("on John 3:16");
    for (const line of text.split("\n")) expect(drawn).toContain(line);
  }, 60_000);
});

describe.runIf(canBuild)("the endpoint's own app", () => {
  it("runs exactly the given script, passes its end on, and is left alone when unchanged", async () => {
    const script = join(home, "remote.js");
    writeFileSync(script, "console.error('started ' + process.argv.length); process.exit(7)");
    const places = { apps: join(home, "a"), agents: join(home, "b"), logs: join(home, "c"), node: process.execPath, script };
    const { app, agent } = await writeEndpoint(places, home);
    const program = join(app, "Contents", "MacOS", "logos-notes");
    const ran = spawnSync(program, ["ignored"], { encoding: "utf8" });
    expect([ran.status, ran.stderr.trim()]).toEqual([7, "started 2"]);
    execFileSync("/usr/bin/codesign", ["--verify", app]);
    execFileSync("/usr/bin/plutil", ["-lint", agent, join(app, "Contents", "Info.plist")]);
    const made = statSync(program).ino;
    await writeEndpoint(places, home);
    expect(statSync(program).ino).toBe(made);
    expect(appSource('/a "b"', "/c")).toContain('"/a \\"b\\""');
  }, 60_000);
});

describe("the Logos interface", () => {
  it("names passages the way Logos shows them", () => {
    expect(["Psalms 23:1-6", "Jude 1:3", "3 John 1:4", "1 Corinthians 12:4-11", "Romans 8"].map(shownReference)).toEqual(["Psalm 23:1-6", "Jude 3", "3 John 4", "1 Corinthians 12:4-11", "Romans 8"]);
  });
  // Every request here is turned away before the helper does anything in Logos.
  it.runIf(canBuild)("compiles, and refuses what it does not know before touching anything", async () => {
    const binary = await buildSwift("logos-notes-ui", HELPER_SOURCE, [], home);
    const ask = (input: string) => JSON.parse(execFileSync(binary, { input, encoding: "utf8" })).outcome;
    expect(ask("not json")).toBe("not_done");
    expect(ask("{}")).toBe("not_done");
    expect(ask(JSON.stringify({ command: "status", extra: 1 }))).toBe("not_done");
    // A step must say how it works, so nothing takes the screen by omission.
    expect(ask(JSON.stringify({ command: "activate" }))).toBe("not_done");
    expect(ask(JSON.stringify({ command: "activate", mode: "background" }))).toBe("not_done");
    expect(ask(JSON.stringify({ command: "activate", mode: "either" }))).toBe("not_done");
  }, 60_000);
});
