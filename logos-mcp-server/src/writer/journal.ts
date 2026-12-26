import { spawn } from "child_process";
import {
  closeSync, existsSync, fsyncSync, ftruncateSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync,
} from "fs";
import { join } from "path";
import { z } from "zod";
import type { Fingerprints } from "./notes-snapshot.js";
import { Stop } from "./types.js";

const STATES = [
  "requested", "approved", "armed", "pressed", "blank_verified", "typing",
  "verified", "refused", "abandoned", "needs_review", "reviewed",
] as const;
export type RequestState = (typeof STATES)[number];

// A request resting in one of these can have left a note behind.
const UNRESOLVED: ReadonlySet<RequestState> = new Set([
  "armed", "pressed", "blank_verified", "typing", "needs_review",
]);

const EntrySchema = z.strictObject({
  requestId: z.uuid(),
  at: z.iso.datetime(),
  state: z.enum(STATES),
  notebook: z.string().optional(),
  notebookId: z.string().optional(),
  reference: z.string().optional(),
  bodyHash: z.string().optional(),
  noteId: z.string().optional(),
  reason: z.string().optional(),
});
export type JournalEntry = z.infer<typeof EntrySchema>;

/** A request with every field its entries recorded, and its latest state. */
export type RequestRecord = JournalEntry;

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
 * `append` returns, so a state always describes at least what has happened.
 * Only append while holding the lock.
 */
export class Journal {
  private readonly path: string;

  constructor(private readonly dir: string) {
    this.path = join(dir, "journal.jsonl");
  }

  /**
   * Reads every request, oldest first. A last line cut off by a crash is
   * ignored: the state before it is still true, and always the safer one.
   *
   * @throws Stop when a complete line cannot be read.
   */
  records(): RequestRecord[] {
    if (!existsSync(this.path)) return [];
    const lines = readFileSync(this.path, "utf8").split("\n");
    lines.pop();
    const byId = new Map<string, RequestRecord>();
    for (const [index, line] of lines.entries()) {
      let entry: JournalEntry;
      try {
        entry = EntrySchema.parse(JSON.parse(line));
      } catch {
        throw new Stop("journal_damaged", `Line ${index + 1} of ${this.path} cannot be read. Nothing will be created until it is repaired.`);
      }
      byId.set(entry.requestId, { ...byId.get(entry.requestId), ...entry });
    }
    return [...byId.values()];
  }

  append(entry: Omit<JournalEntry, "at">): void {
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

  unresolved(): RequestRecord | undefined {
    return this.records().find((r) => UNRESOLVED.has(r.state));
  }

  /** Closes requests whose program stopped before anything was pressed. */
  abandonUnfinished(): void {
    for (const r of this.records()) {
      if (r.state === "requested" || r.state === "approved") {
        this.append({ requestId: r.requestId, state: "abandoned", reason: "The program stopped before pressing New note." });
      }
    }
  }

  /** Keeps the state of every record from before the press, for a review after a crash. */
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
 * @returns A release function, or null when another process holds the lock.
 */
export async function acquireLock(dir: string): Promise<(() => Promise<void>) | null> {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const child = spawn(
    "/usr/bin/lockf",
    ["-k", "-s", "-t", "0", join(dir, "writer.lock"), "/bin/sh", "-c", "echo locked; exec cat >/dev/null"],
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
