import { execFileSync, spawn, spawnSync } from "child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { PassThrough } from "stream";
import { fileURLToPath } from "url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APPROVAL_SECONDS, askOwner, CREATE_DIALOG, DIALOG_SOURCE, dialogText, readAnswer, rehearsalDialog, REVIEW_BUTTON } from "../../src/writer/approval.js";
import { acquireLock, Journal } from "../../src/writer/journal.js";
import { plainBody, soleReferenceAnchor } from "../../src/writer/notes-snapshot.js";
import { createWriterServer } from "../../src/writer/server.js";
import { loadSettings } from "../../src/writer/settings.js";
import { buildSwift } from "../../src/writer/swift-build.js";
import { whenClosed } from "../../src/writer/system.js";
import { buildHelper, HELPER_SOURCE, runHelper } from "../../src/writer/ui-helper.js";
import { FakeLogos, REQUEST } from "./fake-logos.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "logos-writer-home-")); });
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

describe("separation from the study server", () => {
  const src = join(ROOT, "src");
  it("the study server and its commands never load the writer", () => {
    for (const entry of ["index.ts", "cli.ts"]) {
      const files = [...reachable(join(src, entry))];
      expect(files.length).toBeGreaterThan(1);
      expect(files.filter((f) => f.startsWith(join(src, "writer")))).toEqual([]);
    }
  });
  it("no other source file mentions the writer", () => {
    const others = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && !f.startsWith("writer"));
    expect(others.filter((f) => /writer\/|create_reference_note/.test(readFileSync(join(src, f), "utf8")))).toEqual([]);
  });
  it("the writer has no network transport and none of the study server's settings", () => {
    const files = [...reachable(join(src, "writer", "main.ts"))];
    expect(files).not.toContain(join(src, "config.ts"));
    expect(files.filter((f) => f.includes("transports"))).toEqual([]);
    const text = files.map((f) => readFileSync(f, "utf8")).join("\n");
    expect(text).not.toMatch(/streamableHttp|node:http|from "https?"|from "net"|LOGOS_MCP_TRANSPORT/);
  });
  it("the rehearsal has no path to the press, the typing or the creation helper", () => {
    for (const file of ["rehearsal.ts", "rehearse.ts"]) {
      expect(readFileSync(join(src, "writer", file), "utf8")).not.toMatch(/pressNewNote|typeBody|createUiHelper|createReferenceNote|\.append\(/);
    }
    const server = [...reachable(join(src, "writer", "main.ts"))].map((f) => f.split("/").at(-1));
    expect(server).not.toContain("rehearsal.ts");
  });
  it("is left out of the package, its commands and the extension", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(pkg.files).toContain("!dist/writer");
    expect(JSON.stringify(pkg.bin)).not.toContain("writer");
    expect(readFileSync(join(ROOT, "scripts", "build-extension.mjs"), "utf8")).not.toContain("writer");
  });
  it("the writer never opens a database for writing", () => {
    const files = readdirSync(join(src, "writer")).map((f) => readFileSync(join(src, "writer", f), "utf8")).join("\n");
    expect(files).not.toMatch(/\b(INSERT|UPDATE|DELETE FROM|REPLACE INTO|DROP|ALTER|VACUUM)\b/);
    expect(files).not.toMatch(/better-sqlite3|node:sqlite|sqlite3"/);
  });
});

describe("the writer server", () => {
  async function connect(env: Record<string, string> = {}): Promise<Client> {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [TSX, join(ROOT, "src", "writer", "main.ts")], cwd: home, stderr: "ignore",
      env: { PATH: process.env.PATH ?? "", HOME: home, ...env },
    }));
    return client;
  }
  it("offers exactly two tools over stdio, is off by default and ignores HTTP settings", async () => {
    const client = await connect({ LOGOS_MCP_TRANSPORT: "http", LOGOS_MCP_HTTP_PORT: "0" });
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => [t.name, t.annotations?.readOnlyHint])).toEqual([["create_reference_note", false], ["get_note_request", true]]);
      const made = await client.callTool({ name: "create_reference_note", arguments: { notebook: "N", reference: "John 3:16", body: "x" } });
      expect(made.structuredContent).toMatchObject({ result: "refused", code: "disabled", requestId: null });
      const looked = await client.callTool({ name: "get_note_request", arguments: {} });
      expect(looked.structuredContent).toEqual({ found: false });
      expect(readdirSync(home)).toEqual([]);
    } finally {
      await client.close();
    }
  });
});

describe("a request nobody waits for", () => {
  let logos: FakeLogos;
  beforeEach(() => { logos = new FakeLogos(); });
  afterEach(() => logos.dispose());
  it("is refused when the client cancels it during the dialog", async () => {
    const [near, far] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0" });
    const deps = logos.deps();
    const cancel = new AbortController();
    let closed = false;
    deps.approve = async (_request, signal) => {
      cancel.abort();
      await new Promise((done) => signal!.addEventListener("abort", done));
      closed = true;
      return "approved";
    };
    await Promise.all([createWriterServer(deps).connect(far), client.connect(near)]);
    await expect(client.callTool({ name: "create_reference_note", arguments: { ...REQUEST } }, undefined, { signal: cancel.signal })).rejects.toThrow();
    await vi.waitFor(() => expect(new Journal(logos.dir).records()[0]).toMatchObject({ state: "refused", reason: "cancelled" }));
    expect(closed).toBe(true);
    expect(logos.presses).toBe(0);
    await client.close();
  });
  it("is cancelled when the client closes the server's input", async () => {
    const input = new PassThrough();
    const signal = whenClosed(input);
    input.resume();
    expect(signal.aborted).toBe(false);
    input.end();
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
    expect(readFileSync(join(ROOT, "src", "writer", "main.ts"), "utf8")).toContain("signal: whenClosed(process.stdin)");
  });
});

describe("the review command", () => {
  it("offers no way to record a review by typing or piping a code", () => {
    const text = readFileSync(join(ROOT, "src", "writer", "review.ts"), "utf8");
    expect(text).not.toMatch(/readline|process\.stdin/);
    expect(text.match(/state: "reviewed"/g)).toHaveLength(1);
    const run = spawnSync(process.execPath, [TSX, join(ROOT, "src", "writer", "review.ts"), "resolve"], { env: { PATH: process.env.PATH ?? "", HOME: home }, encoding: "utf8" });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("Usage");
  });
});

describe("settings", () => {
  const write = (value: unknown, mode = 0o600) => writeFileSync(join(home, "settings.json"), JSON.stringify(value), { mode });
  const good = { enabled: true, notebooks: ["N"], logosVersions: ["1"] };
  it("are read when valid", () => { write(good); expect(loadSettings(home)).toEqual(good); });
  it("allow a rehearsal while writing is off, but not without a valid file", () => {
    expect(() => loadSettings(home, true)).toThrow(/off/);
    write({ ...good, enabled: false });
    expect(loadSettings(home, true).enabled).toBe(false);
  });
  it("refuse a file that others can change", () => {
    for (const mode of [0o620, 0o602]) {
      write(good);
      chmodSync(join(home, "settings.json"), mode);
      expect(() => loadSettings(home)).toThrow(/Other users can change/);
    }
  });
  it("refuse a missing, disabled, invalid or extended file", () => {
    expect(() => loadSettings(home)).toThrow(/off/);
    write({ ...good, enabled: false });
    expect(() => loadSettings(home)).toThrow(/turned off/);
    write({ ...good, enabled: "yes" });
    expect(() => loadSettings(home)).toThrow(/not valid/);
    write({ ...good, skipApproval: true });
    expect(() => loadSettings(home)).toThrow(/not valid/);
  });
});

describe("the lock", () => {
  it("is exclusive, and free again after release", async () => {
    const first = await acquireLock(home);
    expect(first).not.toBeNull();
    expect(await acquireLock(home)).toBeNull();
    await first!();
    const again = await acquireLock(home);
    expect(again).not.toBeNull();
    await again!();
  });
  it("is freed when the process holding it is killed", async () => {
    const script = join(home, "hold.ts");
    writeFileSync(script, `import { acquireLock } from ${JSON.stringify(join(ROOT, "src", "writer", "journal.ts"))};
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

describe("the approval dialog", () => {
  it("defaults to Cancel, expires and takes the note as data", () => {
    // The first button named is the default one, which Return presses.
    expect(DIALOG_SOURCE).toMatch(/"Cancel" as CFString, button as CFString, nil/);
    expect(DIALOG_SOURCE).toMatch(/DisplayAlert\(\s*seconds,/);
    expect(APPROVAL_SECONDS).toBe(60);
    const text = dialogText({ notebook: "N", reference: "John 3:16", body: '" & quit' }, CREATE_DIALOG);
    expect(text).toContain("Notebook: N\nVerse: John 3:16\n\nText of the note, 8 characters:\n");
    expect(text.split("\n").slice(4, 7)).toEqual(["\u2500".repeat(12), '" & quit', "\u2500".repeat(12)]);
    expect(DIALOG_SOURCE).not.toContain("quit");
  });
  it("shows the owner the whole request", async () => {
    let shown = "";
    const request = { notebook: "My Notebook", reference: "John 3:16", body: "The exact text" };
    await askOwner(request, CREATE_DIALOG, undefined, async (_title, text) => { shown = text; return "declined"; });
    for (const part of Object.values(request)) expect(shown).toContain(part);
  });
  it.runIf(process.platform === "darwin")("counts only the named button as a yes", async () => {
    const program = await buildSwift("approval-test", DIALOG_SOURCE, ["-D", "SELFTEST"], join(home, "cache"));
    const ask = (more: object) => execFileSync(program, { encoding: "utf8", input: JSON.stringify({ title: "t", text: "t", button: "Create note", seconds: "1", ...more }) }).trim();
    // macOS: 0 is the default button (Cancel), 1 the second, 2 a third, 3 no answer in time.
    expect(["0", "1", "2", "3"].map((response) => ask({ response }))).toEqual(["declined", "approved: Create note", "declined", "expired"]);
    expect(ask({ response: "1", failed: "yes" })).toBe("declined");
  }, 60_000);
  it("accepts only the exact button", () => {
    expect(readAnswer("approved: Create note\n", CREATE_DIALOG)).toBe("approved");
    expect(readAnswer("expired\n", CREATE_DIALOG)).toBe("expired");
    for (const other of ["", "Cancel", "Create note", "approved", "approved: create note", "approved: Create note again"]) expect(readAnswer(other, CREATE_DIALOG)).toBe("declined");
  });
  it.runIf(process.platform === "darwin")("compiles, and declines a request it cannot read without showing anything", async () => {
    const program = await buildSwift("approval", DIALOG_SOURCE, [], join(home, "cache"));
    expect(execFileSync(program, { input: "not json", encoding: "utf8" })).toBe("declined\n");
  }, 60_000);
  it("keeps rehearsal approval separate from creation approval", () => {
    const kind = rehearsalDialog("1 of 5");
    expect(kind.title).toContain("REHEARSAL");
    expect(dialogText({ notebook: "N", reference: "John 3:16", body: "x" }, kind)).toContain("No note will be created");
    expect(readAnswer("approved: Rehearse\n", kind)).toBe("approved");
    expect(readAnswer("approved: Rehearse\n", CREATE_DIALOG)).toBe("declined");
    expect(readAnswer("approved: Create note\n", kind)).toBe("declined");
    expect(readAnswer(`approved: ${REVIEW_BUTTON}\n`, CREATE_DIALOG)).toBe("declined");
    expect(readAnswer("approved: Create note\n", { button: REVIEW_BUTTON })).toBe("declined");
  });
});

describe("reading stored notes", () => {
  it("reads only the plain paragraph the writer types", () => {
    const run = (t: string) => `<Run FontSize="12" Text="${t}"/>`;
    expect(plainBody(`<Paragraph>${run("a &amp; b &#x27;c&apos;")}</Paragraph>`)).toBe("a & b 'c'");
    expect(plainBody(`<Paragraph>${run("a ")}${run("b")}</Paragraph>`)).toBe("a b");
    for (const other of [
      null, "", "a", `<Paragraph>${run("a")}</Paragraph><Paragraph>${run("b")}</Paragraph>`,
      `<Paragraph><Run FontBold="True" Text="a"/></Paragraph>`, `<Paragraph>${run("&unknown;")}</Paragraph>`,
    ]) expect(plainBody(other)).toBeNull();
  });
  it("accepts one Reference anchor and nothing else", () => {
    expect(soleReferenceAnchor('[{"reference":{"raw":"bible+nkjv.66.8.28"}}]')).toBe("Romans 8:28");
    for (const other of [null, "x", "[]", "{}", '[{"textRange":{}}]', '[{"reference":{"raw":"bible.66.8.28"},"textRange":{}}]', '[{"reference":{"raw":"bible.50.1.1"}}]']) {
      expect(soleReferenceAnchor(other)).toBeNull();
    }
  });
});

describe.runIf(process.platform === "darwin" && existsSync("/usr/bin/swiftc"))("the Accessibility helper", () => {
  it("has exactly the approved commands", () => {
    expect([...HELPER_SOURCE.matchAll(/^ {2}case "([a-z-]+)":/gm)].map((m) => m[1])).toEqual([
      "status", "activate", "restore-front", "open-verse", "fresh-panel", "select-notebook", "read-panel",
      "check-boundary", "press-new-note", "type-body", "simulate-typing", "simulate-press", "simulate-orphan",
    ]);
    expect(HELPER_SOURCE).not.toMatch(/AXIsProcessTrustedWithOptions|NSAppleScript|Process\(\)|sqlite/);
    // Its value is frozen while a command runs, so it may only name the app to return to.
    expect(HELPER_SOURCE.match(/frontmostApplication/g)).toHaveLength(1);
    expect(HELPER_SOURCE.match(/kAXPressAction/g)).toHaveLength(2); // the replaced tab's close button, and New note
  });
  // These requests are all rejected before the helper looks for Logos.
  it("compiles, is built once and rejects anything else", async () => {
    mkdirSync(join(home, "cache"));
    const cache = join(home, "cache");
    const [binary, rehearsal] = await Promise.all([buildHelper("creation", cache), buildHelper("rehearsal", cache)]);
    expect(await buildHelper("creation", cache)).toBe(binary);
    expect(rehearsal).not.toBe(binary);

    // The creation commands do not exist in the rehearsal program, and it does
    // not even link the system call that types.
    for (const command of ["press-new-note", "type-body"]) {
      await expect(runHelper(rehearsal, { command, help: "x", notebook: "x", reference: "x", body: "x" }, 5000)).rejects.toThrow("unknown command");
    }
    await expect(runHelper(binary, { command: "check-boundary", help: "x", notebook: "x" }, 5000)).rejects.toThrow("unknown command");
    const symbols = (path: string) => execFileSync("/usr/bin/nm", ["-u", path], { encoding: "utf8" });
    expect(symbols(binary)).toContain("CGEventKeyboardSetUnicodeString");
    expect(symbols(rehearsal)).not.toMatch(/CGEventKeyboardSetUnicodeString|CGEventCreateKeyboardEvent|CGEventPostToPid/);
    const typingMessage = "the editor kept moving";
    expect(readFileSync(binary, "latin1")).toContain(typingMessage);
    expect(readFileSync(rehearsal, "latin1")).not.toContain(typingMessage);

    await expect(runHelper(binary, { command: "click" }, 5000)).rejects.toThrow("unknown command");
    await expect(runHelper(binary, {}, 5000)).rejects.toThrow("invalid request");
    for (const url of ["https://example.com", "logos4:NotesTool", "logosref:Bible.Ro8", "logosref:Bible.Ro8.28;x"]) {
      await expect(runHelper(binary, { command: "open-verse", url }, 5000)).rejects.toThrow("not a verse link");
    }
  }, 60_000);
});
