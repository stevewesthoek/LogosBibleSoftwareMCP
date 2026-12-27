import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { AddressInfo } from "net";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readLibrarySettings } from "../../src/library/limits.js";
import { NotebookReader } from "../../src/services/notebooks.js";
import { acquireLock, READING_LOCK } from "../../src/writer/journal.js";
import { runCli, USAGE, type CliDeps } from "../../src/writer/cli.js";
import { startRemote } from "../../src/writer/remote.js";
import { grantAccess, revokeAccess, secretPath } from "../../src/writer/remote-access.js";
import { ChangeRequests } from "../../src/writer/requests.js";
import { createNotesServer } from "../../src/writer/server.js";
import { loadSettings, readSettings, settingsPath } from "../../src/writer/settings.js";
import { FakeLogos, id, OLD_NOTE, SERMONS } from "./fake-logos.js";

let logos: FakeLogos;
beforeEach(() => { logos = new FakeLogos(); });
afterEach(() => logos.close());

async function connect(remote = false): Promise<Client> {
  const [near, far] = InMemoryTransport.createLinkedPair();
  const server = createNotesServer({ requests: new ChangeRequests(logos.deps()), reader: new NotebookReader(() => logos.dbPath), remote });
  const client = new Client({ name: "claude-code", version: "1" });
  await Promise.all([server.connect(far), client.connect(near)]);
  return client;
}
/** Holds what a read of a book holds, and returns how to let go. */
async function readingBook(): Promise<() => Promise<void>> {
  const reading = (await acquireLock(logos.dir, 0, READING_LOCK))!, writer = (await acquireLock(logos.dir))!;
  return async () => { await writer(); await reading(); };
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = await client.callTool({ name, arguments: args });
  return { ...(r.structuredContent as Record<string, any>), isError: r.isError };
};

describe("the notes server", () => {
  it("marks what reads, what adds and what can destroy", async () => {
    const { tools } = await (await connect()).listTools();
    const kinds = Object.fromEntries(tools.map((t) => [t.name, t.annotations?.readOnlyHint ? "reads" : t.annotations?.destructiveHint ? "destructive" : "adds"]));
    expect(kinds).toEqual({
      list_notebooks: "reads", get_notebook: "reads", search_notes: "reads", get_note: "reads", preview_note_changes: "reads", get_change_request: "reads",
      create_notebook: "adds", create_note: "adds", create_bible_study: "adds", cancel_change_request: "adds",
      rename_notebook: "destructive", delete_notebook: "destructive", update_note: "destructive", move_note: "destructive", delete_note: "destructive", apply_note_changes: "destructive",
    });
  });
  it("creates a study, reads it back and changes it", async () => {
    const client = await connect();
    const study = await call(client, "create_bible_study", { notebook: "Hope", notes: [{ text: "First\n\nWhy?", anchor: "Romans 8:28" }, { text: "Second" }] });
    expect(study).toMatchObject({ state: "finished", completed: 3, total: 3, isError: false });
    expect(logos.approvals.at(-1)!.source).toBe("claude-code, on this Mac");
    const noteId = study.changes[1].noteId;
    expect(await call(client, "get_note", { noteId })).toMatchObject({ text: "First\n\nWhy?" });
    expect((await call(client, "search_notes", { query: "why" })).notes).toHaveLength(1);
    expect(await call(client, "update_note", { noteId, text: "Changed" })).toMatchObject({ state: "finished" });
    expect(await call(client, "get_change_request")).toMatchObject({ state: "finished", total: 1 });
  });
  it("previews without asking or recording", async () => {
    const client = await connect();
    const shown = await call(client, "preview_note_changes", { operations: [{ change: "delete_notebook", notebook: "Sermons" }] });
    expect(shown.changes).toEqual([{ change: "delete_notebook", notebook: "Sermons", notes: 1, highlights: 1, alreadyDone: false }]);
    expect(logos.approvals).toEqual([]);
    expect(await call(client, "get_change_request")).toMatchObject({ state: "none" });
  });
  it("explains a refusal, and refuses unknown fields", async () => {
    const client = await connect();
    expect(await call(client, "delete_note", { noteId: id(999) })).toMatchObject({ state: "refused", reason: "note_missing", isError: true });
    const odd = await client.callTool({ name: "apply_note_changes", arguments: { operations: [{ change: "delete_note", noteId: OLD_NOTE, approved: true }] } });
    expect(odd.isError).toBe(true);
    expect(logos.approvals).toEqual([]);
  });
  it("answers within one deadline, also after waiting for a book to be read", async () => {
    let answer = () => {};
    const requests = new ChangeRequests({ ...logos.deps(), approve: () => new Promise((done) => (answer = () => done("declined"))) });
    const [near, far] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "claude-code", version: "1" });
    await Promise.all([createNotesServer({ requests, remote: false }).connect(far), client.connect(near)]);
    const done = await readingBook();
    const arrived = logos.clock;
    const reply = call(client, "create_note", { notebook: "Study", text: "x" });
    await new Promise((r) => setTimeout(r, 300));
    logos.clock += 20_000;
    await done();
    expect(await reply).toMatchObject({ state: "waiting", requestId: expect.any(String) });
    expect(logos.clock - arrived).toBeLessThanOrEqual(46_000);
    expect(logos.clock - arrived).toBeGreaterThanOrEqual(45_000);
    answer();
    await requests.idle();
  });
  it("says that a book is being read, and keeps the other message for another request", async () => {
    const ask = () => new ChangeRequests({ ...logos.deps(), readingWaitSeconds: 0 }).submit({ operations: [{ change: "delete_note", noteId: OLD_NOTE }], source: "t", remote: false });
    const done = await readingBook();
    await expect(ask()).rejects.toThrow(/book is being read.*not asked/);
    // A read that itself waits for a request under way holds its lock too.
    logos.journal.append({ id: "5b0e8bb6-6a5c-4f3a-9d3a-0a4f1f0d2c11", state: "running", source: "t", changes: [{ change: "create_note", notebook: "Study" }] });
    await expect(ask()).rejects.toThrow(/Another request is waiting or running/);
    await done();
    expect(logos.approvals).toEqual([]);
  });
  it("reports a result only when the next request can be made", async () => {
    const requests = new ChangeRequests(logos.deps());
    // The end of a run, after its result is written, takes a moment.
    logos.settings.foreground = true;
    logos.restoreFront = () => new Promise((done) => setTimeout(done, 200));
    const add = (text: string) => requests.submit({ operations: [{ change: "create_note", notebook: "Study", text }], source: "t", remote: false });
    expect((await requests.wait(await add("One"), 60_000)).state).toBe("finished");
    expect((await requests.wait(await add("Two"), 60_000)).state).toBe("finished");
  });
  it("cancels a request that still waits for the owner", async () => {
    const requests = new ChangeRequests({ ...logos.deps(), approve: (_r, signal) => new Promise((done) => signal.addEventListener("abort", () => done("declined"))) });
    const requestId = await requests.submit({ operations: [{ change: "delete_note", noteId: OLD_NOTE }], source: "t", remote: false });
    expect((await requests.find(requestId))?.state).toBe("waiting");
    expect(requests.cancel(requestId)).toBe(true);
    await requests.idle();
    expect(await requests.find(requestId)).toMatchObject({ state: "refused", reason: "cancelled" });
    expect(logos.steps).toEqual([]);
  });
  it("finishes and checks a change under way before the program ends", async () => {
    const ending = new AbortController();
    const requests = new ChangeRequests(logos.deps(), ending.signal);
    logos.after.startNote = () => ending.abort();
    const requestId = await requests.submit({ operations: [{ change: "create_note", notebook: "Study", text: "One" }, { change: "create_note", notebook: "Study", text: "Two" }], source: "t", remote: false });
    await requests.idle();
    expect(await requests.find(requestId)).toMatchObject({ state: "stopped", changes: [{ result: "done" }, { result: "waiting" }] });
  });
  it.each([["started", "needs_review"], [null, "refused"]] as const)("reports a request whose program died (%s) as %s", async (step, state) => {
    const lost = "5b0e8bb6-6a5c-4f3a-9d3a-0a4f1f0d2c11";
    logos.journal.append({ id: lost, state: "running", source: "t", changes: [{ change: "create_note", notebook: "Study" }] });
    if (step) logos.journal.append({ id: lost, step: 0, result: step });
    const requests = new ChangeRequests(logos.deps());
    const release = await acquireLock(logos.dir);
    expect((await requests.find(lost))?.state).toBe("running");
    await release!();
    expect(await requests.find(lost)).toMatchObject({ state, reason: "interrupted" });
    expect(Boolean(logos.journal.unresolved())).toBe(state === "needs_review");
  });
  it("counts cancelled windows as refusals for ChatGPT", async () => {
    logos.clock = Date.now();
    const requests = new ChangeRequests({ ...logos.deps(), approve: (_r, signal) => new Promise((done) => signal.addEventListener("abort", () => done("declined"))) });
    const ask = () => requests.submit({ operations: [{ change: "delete_note", noteId: OLD_NOTE }], source: "ChatGPT, personal account", remote: true });
    for (let i = 0; i < 3; i++) { requests.cancel(await ask()); await requests.idle(); }
    expect(ask).toThrow(/last three/);
  });
  it("pauses ChatGPT after three refusals in a row, but not this Mac's own clients", async () => {
    logos.answer = "declined";
    const requests = new ChangeRequests(logos.deps());
    const ask = async (remote: boolean) => { await requests.submit({ operations: [{ change: "delete_note", noteId: OLD_NOTE }], source: remote ? "ChatGPT, personal account" : "t", remote }); await requests.idle(); };
    logos.clock = Date.now();
    for (let i = 0; i < 3; i++) await ask(true);
    expect(() => requests.submit({ operations: [{ change: "delete_note", noteId: OLD_NOTE }], source: "ChatGPT, personal account", remote: true })).toThrow(/last three/);
    await ask(false);
    logos.clock += 16 * 60_000;
    await ask(true);
  });
});

describe("the ChatGPT endpoint", () => {
  const post = (port: number, headers: Record<string, string>) => fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  }).then((r) => r.status);

  it("answers only a current secret, and names the connection to the owner", async () => {
    await logos.run([{ change: "create_notebook", title: "Seed" }]);
    const requests = new ChangeRequests(logos.deps());
    const http = await startRemote(logos.dir, requests, 0);
    const { port, address } = http.address() as AddressInfo;
    try {
      expect(address).toBe("127.0.0.1");
      expect(await post(port, {})).toBe(401);
      const business = readFileSync(grantAccess(logos.dir, "business"), "utf8").trim();
      const first = readFileSync(grantAccess(logos.dir, "personal"), "utf8").trim();
      const personal = readFileSync(grantAccess(logos.dir, "personal"), "utf8").trim();
      expect(await post(port, { authorization: first })).toBe(401);
      expect(await post(port, { authorization: `${personal.slice(0, -1)}${personal.endsWith("A") ? "B" : "A"}` })).toBe(401);
      expect(await post(port, { authorization: personal, origin: "https://evil.example" })).toBe(403);

      const client = new Client({ name: "says it is trusted", version: "1" });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { authorization: business } } }));
      await client.callTool({ name: "delete_note", arguments: { noteId: OLD_NOTE } });
      expect(logos.approvals.at(-1)!.source).toBe("ChatGPT, Business workspace");
      logos.settings.remote = false;
      expect(await call(client, "delete_notebook", { notebook: SERMONS })).toMatchObject({ reason: "remote_disabled" });
      await client.close();

      revokeAccess(logos.dir, "business");
      expect(existsSync(secretPath(logos.dir, "business"))).toBe(false);
      expect(await post(port, { authorization: business })).toBe(401);
      expect(await post(port, { authorization: personal })).toBe(200);
    } finally {
      http.close();
    }
  });
  it("keeps the secret out of the list of allowed connections", async () => {
    await logos.run([{ change: "create_notebook", title: "Seed" }]);
    const path = grantAccess(logos.dir, "personal");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(logos.dir, "remote-access.json"), "utf8")).not.toContain(readFileSync(path, "utf8").trim().slice(7));
  });
});

describe("the owner's command", () => {
  const lines: string[] = [];
  const deps = (): CliDeps => ({ dir: logos.dir, databases: () => logos.databases, status: () => logos.status(), print: (l) => void lines.push(l), install: async () => "/x/Logos Notes.app", remove: async () => {} });
  const run = (...args: string[]) => { lines.length = 0; return runCli(args, deps()); };

  it("starts with everything off, and needs a Logos version first", async () => {
    expect(await run("status")).toBe(0);
    expect(lines.join("\n")).toMatch(/Changes: +off/);
    expect(await run("on")).toBe(1);
    expect(readSettings(logos.dir)).toBeNull();
    await run("logos-version");
    await run("on");
    expect(loadSettings(logos.dir)).toMatchObject({ enabled: true, notebooks: [], changes: ["create"], remote: false });
    await run("off");
    expect(() => loadSettings(logos.dir)).toThrow(/off/);
  });
  it("allows exact notebooks and known kinds of change only", async () => {
    expect(await run("notebooks", "add", "study")).toBe(1);
    expect(await run("notebooks", "add", "Study")).toBe(0);
    expect(await run("changes", "create", "everything")).toBe(2);
    await run("changes", "delete", "create");
    await run("chatgpt", "on");
    expect(readSettings(logos.dir)).toMatchObject({ notebooks: ["Study"], changes: ["create", "delete"], remote: true });
    await run("notebooks", "remove", "Study");
    expect(readSettings(logos.dir)!.notebooks).toEqual([]);
    expect(await run("nonsense")).toBe(2);
    expect(lines).toEqual([USAGE]);
  });
  it("sets the limits for reading books in a file that earlier versions do not read", async () => {
    expect(await run("library", "chatgpt", "on")).toBe(0);
    expect(await run("library", "limit", "answer", "5000")).toBe(0);
    expect(readLibrarySettings(logos.dir)).toEqual({ chatgpt: true, answer: 5000, comparison: 6, day: 500_000 });
    expect(await run("library", "limit", "answer", "5")).toBe(1);
    for (const wrong of [["limit", "books", "5"], ["limit", "answer"], ["chatgpt", "maybe"], ["everything"]]) expect(await run("library", ...wrong)).toBe(2);
    expect(readLibrarySettings(logos.dir).answer).toBe(5000);
    expect(existsSync(settingsPath(logos.dir))).toBe(false);
    lines.length = 0;
    expect(await run("library")).toBe(0);
    expect(lines.join("\n")).toMatch(/ChatGPT: ON\n.*5000.*\n.*6 books\n.*500000.*, 0 used today/);
  });
  it("tells the owner how to connect a tunnel without showing the secret", async () => {
    await run("logos-version");
    expect(await run("chatgpt", "connect", "business")).toBe(0);
    const secret = readFileSync(secretPath(logos.dir, "business"), "utf8").trim().slice(7);
    expect(lines.join("\n")).toContain(`--mcp.extra-headers "Authorization: file:${secretPath(logos.dir, "business")}"`);
    expect(lines.join("\n")).not.toContain(secret);
    expect(await run("chatgpt", "connect", "stranger")).toBe(2);
    await run("chatgpt", "disconnect", "business");
    expect(existsSync(secretPath(logos.dir, "business"))).toBe(false);
  });
  it("shows an unclear change without note text, and records nothing without the owner's click", async () => {
    logos.after.startNote = () => { logos.replies.enterText = { outcome: "unknown", detail: "?" }; };
    const r = await logos.run([{ change: "create_note", notebook: "Study", anchor: "Romans 8:28", text: "Private words" }]);
    expect(r.state).toBe("needs_review");
    expect(await run("review")).toBe(0);
    expect(lines.join("\n")).toMatch(/Unclear change 1 of 1: create_note in "Study" on Romans 8:28/);
    expect(lines.join("\n")).toContain("New note");
    expect(lines.join("\n")).not.toContain("Private");
    expect(logos.journal.unresolved()?.id).toBe(r.id);
  });
  it("says that a book is being read when a review has to wait for it", async () => {
    const done = await readingBook();
    await expect(run("review")).rejects.toThrow(/book is being read/);
    await done();
    const other = await acquireLock(logos.dir);
    await expect(run("review")).rejects.toThrow(/A request is running/);
    await other!();
  });
  it("says so when the first version left something unclear", async () => {
    mkdirSync(logos.dir, { recursive: true });
    writeFileSync(join(logos.dir, "journal.jsonl"), '{"requestId":"a","state":"typing"}\n');
    await run("status");
    expect(lines.join("\n")).toMatch(/Needs you: The earlier version/);
    expect(await run("review")).toBe(1);
  });
  it("works in the background unless the owner chooses otherwise, and leaves no trace of the default", async () => {
    await run("status");
    expect(lines.join("\n")).toMatch(/Works in: +the background/);
    await run("logos-version");
    await run("on");
    expect(await run("work", "foreground")).toBe(0);
    expect(loadSettings(logos.dir).foreground).toBe(true);
    expect(lines.join("\n")).toMatch(/Works in: +the foreground\. Logos takes over/);
    expect(await run("work", "background")).toBe(0);
    // Version 1.3.0 refuses a settings file with a field it does not know.
    expect(readFileSync(join(logos.dir, "settings.json"), "utf8")).not.toContain("foreground");
    expect(await run("work", "sideways")).toBe(2);
    expect(await run("work")).toBe(2);
  });
  it("refuses settings that others can change", async () => {
    await run("logos-version");
    chmodSync(join(logos.dir, "settings.json"), 0o666);
    expect(() => loadSettings(logos.dir)).toThrow(/Other users can change/);
    writeFileSync(join(logos.dir, "settings.json"), JSON.stringify({ enabled: true, notebooks: ["N"], logosVersions: ["1"] }));
    chmodSync(join(logos.dir, "settings.json"), 0o600);
    // A file of the first version keeps its meaning: creating only, this Mac only.
    expect(loadSettings(logos.dir)).toEqual({ enabled: true, notebooks: ["N"], logosVersions: ["1"], changes: ["create"], remote: false });
  });
});
