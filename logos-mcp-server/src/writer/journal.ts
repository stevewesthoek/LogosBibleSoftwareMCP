import { spawn } from "child_process";
import {
  closeSync, existsSync, fsyncSync, ftruncateSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync,
} from "fs";
import { join } from "path";
import { z } from "zod";
import type { Fingerprints } from "./notes-snapshot.js";
import { Stop } from "./types.js";

// Where a request stands.
//   waiting       the owner has not answered yet
//   running       approved; changes are being made one at a time
//   finished      every change was made and checked
//   refused       nothing was changed
//   stopped       some changes were made and checked, the rest were not started
//   needs_review  one change may or may not have been made
//   reviewed      the owner has dealt with an unclear change
const STATES = ["waiting", "running", "finished", "refused", "stopped", "needs_review", "reviewed"] as const;
export type RequestState = (typeof STATES)[number];
const RESULTS = ["started", "done", "already_done", "not_done", "unclear"] as const;
export type StepResult = (typeof RESULTS)[number];

const ChangeSchema = z.strictObject({
  change: z.string(),
  notebook: z.string(),
  notebookId: z.string().optional(),
  title: z.string().optional(),
  to: z.string().optional(),
  anchor: z.string().optional(),
  noteId: z.string().optional(),
  textHash: z.string().optional(),
});
/** What a change was, without the note's text. */
export type ChangeSummary = z.infer<typeof ChangeSchema>;

const EntrySchema = z.union([
  z.strictObject({
    id: z.uuid(), at: z.iso.datetime(), state: z.enum(STATES),
    source: z.string().optional(), request: z.string().optional(), changes: z.array(ChangeSchema).optional(), reason: z.string().optional(), message: z.string().optional(),
  }),
  z.strictObject({
    id: z.uuid(), at: z.iso.datetime(), step: z.number().int().min(0), result: z.enum(RESULTS),
    noteId: z.string().optional(), notebookId: z.string().optional(), reason: z.string().optional(),
  }),
]);
export type JournalEntry = z.infer<typeof EntrySchema>;
type NewEntry = JournalEntry extends infer E ? E extends JournalEntry ? Omit<E, "at"> : never : never;

export interface RecordedChange extends ChangeSummary {
  result: StepResult | "waiting";
  reason?: string;
}
/** Everything recorded about one request. */
export interface RequestRecord {
  id: string;
  submittedAt: string;
  at: string;
  state: RequestState;
  source: string;
  /** Hash of what was asked, to recognise the same request when it is repeated. */
  request?: string;
  reason?: string;
  message?: string;
  changes: RecordedChange[];
}

function writeAll(fd: number, text: string): void {
  const bytes = Buffer.from(text, "utf8");
  for (let done = 0; done < bytes.length;) done += writeSync(fd, bytes, done);
}

function syncDir(dir: string): void {
  const fd = openSync(dir, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * The append-only request journal. Every entry reaches the disk before
 * `append` returns, so it always describes at least what has happened.
 * Only append while holding the lock.
 */
export class Journal {
  private readonly path: string;

  constructor(private readonly dir: string) {
    this.path = join(dir, "requests.jsonl");
  }

  /**
   * Reads every request, oldest first. A last line cut off by a crash is
   * ignored: what came before it is still true, and always the safer reading.
   *
   * @throws Stop when a complete line cannot be read.
   */
  records(): RequestRecord[] {
    if (!existsSync(this.path)) return [];
    const lines = readFileSync(this.path, "utf8").split("\n");
    lines.pop();
    const byId = new Map<string, RequestRecord>();
    for (const [index, line] of lines.entries()) {
      try {
        this.apply(byId, EntrySchema.parse(JSON.parse(line)));
      } catch {
        throw new Stop("journal_damaged", `Line ${index + 1} of ${this.path} cannot be read. Nothing will be changed until it is repaired.`);
      }
    }
    return [...byId.values()];
  }

  private apply(byId: Map<string, RequestRecord>, entry: JournalEntry): void {
    let record = byId.get(entry.id);
    if ("step" in entry) {
      const change = record!.changes[entry.step];
      const { id: _id, at, step: _step, ...found } = entry;
      if (!change) throw new Error("no such change");
      Object.assign(change, found);
      record!.at = at;
      return;
    }
    if (!record) {
      record = { id: entry.id, submittedAt: entry.at, at: entry.at, state: entry.state, source: entry.source ?? "unknown", ...(entry.request ? { request: entry.request } : {}), changes: [] };
      byId.set(entry.id, record);
    }
    record.at = entry.at;
    record.state = entry.state;
    if (entry.changes) record.changes = entry.changes.map((change) => ({ ...change, result: "waiting" }));
    if (entry.reason !== undefined) record.reason = entry.reason;
    if (entry.message !== undefined) record.message = entry.message;
  }

  append(entry: NewEntry): void {
    const line = JSON.stringify(EntrySchema.parse({ ...entry, at: new Date().toISOString() })) + "\n";
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const isNew = !existsSync(this.path);
    const keep = isNew ? 0 : readFileSync(this.path).lastIndexOf(0x0a) + 1;
    const fd = openSync(this.path, isNew ? "a" : "r+", 0o600);
    try {
      // Tidiness only: a cut-off line has no line break, so records() ignores it.
      ftruncateSync(fd, keep);
      const bytes = Buffer.from(line, "utf8");
      for (let done = 0; done < bytes.length;) done += writeSync(fd, bytes, done, bytes.length - done, keep + done);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (isNew) syncDir(this.dir);
  }

  /** The request whose outcome a person has to look at first, if any. */
  unresolved(): RequestRecord | undefined {
    return this.records().find((r) =>
      r.state === "needs_review" || (r.state !== "reviewed" && r.changes.some((c) => c.result === "started" || c.result === "unclear")));
  }

  /** Closes requests whose program ended before it could. Only call while holding the lock. */
  closeInterrupted(): void {
    for (const r of this.records()) {
      if (r.state !== "waiting" && r.state !== "running") continue;
      if (r.changes.some((c) => c.result === "started" || c.result === "unclear")) {
        this.append({ id: r.id, state: "needs_review", reason: "interrupted", message: "The program ended in the middle of a change, which may be incomplete. New requests wait until the owner has reviewed it." });
        continue;
      }
      const made = r.changes.some((c) => c.result === "done");
      this.append({ id: r.id, state: made ? "stopped" : "refused", reason: "interrupted", message: "The program stopped before the next change." });
    }
  }

  /** What earlier runs of the same request already did, by the change's place in it. */
  earlier(request: string): Map<number, { noteId?: string; notebookId?: string }> {
    const found = new Map<number, { noteId?: string; notebookId?: string }>();
    for (const r of this.records()) {
      if (r.request !== request) continue;
      for (const [index, { result, noteId, notebookId }] of r.changes.entries()) {
        if (result === "done" || result === "already_done") found.set(index, { noteId, notebookId });
      }
    }
    return found;
  }

  /** IDs of notebooks made through this tool. */
  ownNotebooks(): Set<string> {
    return new Set(this.records().flatMap((r) =>
      r.changes.filter((c) => c.change === "create_notebook" && c.result === "done" && c.notebookId).map((c) => c.notebookId!)));
  }

  /** Keeps the state of every record from before a change, for a review after a crash. */
  saveBaseline(requestId: string, baseline: Fingerprints): void {
    const path = this.baselinePath(requestId);
    const temp = `${path}.tmp`;
    const fd = openSync(temp, "w", 0o600);
    try {
      writeAll(fd, JSON.stringify(baseline));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path);
    syncDir(this.dir);
  }

  loadBaseline(requestId: string): Fingerprints | null {
    const path = this.baselinePath(requestId);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Fingerprints) : null;
  }

  dropBaseline(requestId: string): void {
    rmSync(this.baselinePath(requestId), { force: true });
  }

  private baselinePath(requestId: string): string {
    return join(this.dir, `baseline-${z.uuid().parse(requestId)}.json`);
  }
}

/**
 * Takes the writer's lock, shared by every process on this Mac. The kernel
 * holds it for a child that lives only as long as this process's pipe to it,
 * so a crash frees the lock and no stale lock file has to be judged.
 *
 * @param waitSeconds - How long to wait for another process to give it back.
 * @param name - The lock's file. The library reader also holds one of its own.
 * @returns A release function, or null when another process holds the lock.
 */
export async function acquireLock(dir: string, waitSeconds = 0, name = "writer.lock"): Promise<(() => Promise<void>) | null> {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const child = spawn(
    "/usr/bin/lockf",
    ["-k", "-s", "-t", String(waitSeconds), join(dir, name), "/bin/sh", "-c", "echo locked; exec cat >/dev/null"],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.stdout.once("data", () => {
      resolve(async () => {
        child.stdin.end();
        await exited;
      });
    });
    void exited.then((code) => {
      // 75 is lockf's "already locked". After a successful lock this is a no-op.
      if (code === 75) resolve(null);
      else reject(new Stop("lock_failed", `The lock could not be taken (exit ${code}).`));
    });
  });
}

/** Held, together with the writer's lock, while a book is being read. */
export const READING_LOCK = "reading.lock";
const READING_WAIT_SECONDS = 30;
const activeChange = (dir: string) => new Journal(dir).records().some((r) => r.state === "waiting" || r.state === "running");

/**
 * The writer's lock for a change. A book that is being read is waited for,
 * because that takes seconds. Another change can take minutes, and is not.
 */
export async function acquireForChange(dir: string, waitSeconds = READING_WAIT_SECONDS): Promise<(() => Promise<void>) | null> {
  const free = await acquireLock(dir);
  if (free) return free;
  const reading = await acquireLock(dir, 0, READING_LOCK);
  if (!reading) return activeChange(dir) ? null : acquireLock(dir, waitSeconds);
  await reading();
  // The read may have ended between the two looks.
  return acquireLock(dir);
}

/**
 * Whether it is a book, and no request, that keeps the lock. A read also holds
 * its own lock while it waits for a change to end, so the journal is asked too.
 */
export async function onlyReading(dir: string): Promise<boolean> {
  const free = await acquireLock(dir, 0, READING_LOCK);
  if (free) {
    await free();
    return false;
  }
  return !activeChange(dir);
}

/**
 * The first, create-only version kept its own journal.
 *
 * @throws Stop when that version left a request nobody has reviewed.
 */
export function requireOldJournalSettled(dir: string): void {
  const path = join(dir, "journal.jsonl");
  if (!existsSync(path)) return;
  const last = new Map<string, string>();
  for (const line of readFileSync(path, "utf8").split("\n").slice(0, -1)) {
    try {
      const { requestId, state } = JSON.parse(line) as { requestId: string; state: string };
      last.set(requestId, state);
    } catch {
      throw new Stop("journal_damaged", `${path} cannot be read.`);
    }
  }
  const settled = ["requested", "approved", "verified", "refused", "abandoned", "reviewed"];
  if ([...last.values()].some((state) => !settled.includes(state))) {
    throw new Stop("review_required", `The earlier version left a request with an unclear result in ${path}. Check that note in Logos first.`);
  }
}
