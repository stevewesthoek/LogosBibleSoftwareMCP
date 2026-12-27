import { acquireLock, Journal, type RequestRecord } from "./journal.js";
import type { PlannedChange } from "./plan.js";
import { previewChanges, runChanges, type ChangeRequest, type RunDeps } from "./run.js";
import { Stop } from "./types.js";

const POLL_MS = 500;
const ACTIVE = new Set(["waiting", "running"]);
/** After this many refusals in a row, remote requests wait, so windows cannot be used to wear the owner down. */
const REMOTE_REFUSALS = 3;
const REMOTE_PAUSE_MS = 15 * 60_000;

/** Starts requests in the background and reports on them from the journal. */
export class ChangeRequests {
  /** Every request from its submission to its very end, also before it has an ID. */
  private readonly active = new Set<{ id: string; controller: AbortController; done: Promise<void> }>();

  /** @param stop - Fires when this server is about to end. Its requests stop before their next change. */
  constructor(private readonly deps: RunDeps, private readonly stop?: AbortSignal) {}

  /** The time that `wait` goes by. */
  now(): number {
    return this.deps.now();
  }

  preview(request: ChangeRequest): PlannedChange[] {
    return previewChanges(request, this.deps);
  }

  /**
   * Submits a request and returns once it is recorded and the owner is being
   * asked.
   *
   * @throws Stop when it was refused before that. Nothing was changed then.
   */
  submit(request: ChangeRequest): Promise<string> {
    if (request.remote) this.requireRemoteCalm();
    const controller = new AbortController();
    const signal = this.stop ? AbortSignal.any([controller.signal, this.stop]) : controller.signal;
    return new Promise((resolve, reject) => {
      const entry = { id: "", controller, done: Promise.resolve() };
      this.active.add(entry);
      entry.done = runChanges(request, this.deps, (id) => {
        entry.id = id;
        resolve(id);
      }, signal).catch(reject).finally(() => this.active.delete(entry));
    });
  }

  private requireRemoteCalm(): void {
    const last = new Journal(this.deps.dir).records().filter((r) => r.source.startsWith("ChatGPT")).slice(-REMOTE_REFUSALS);
    const refused = last.length === REMOTE_REFUSALS && last.every((r) => r.state === "refused" && ["declined", "expired", "cancelled"].includes(r.reason ?? ""));
    if (refused && this.deps.now() - Date.parse(last[2].at) < REMOTE_PAUSE_MS) {
      throw new Stop("paused", "The owner did not approve the last three requests. Wait 15 minutes before asking again.");
    }
  }

  /** One request, or the latest. Settles one whose program ended before it could. */
  async find(id?: string): Promise<RequestRecord | undefined> {
    const journal = new Journal(this.deps.dir);
    const read = () => (id ? journal.records().find((r) => r.id === id) : journal.records().at(-1));
    const record = read();
    if (!record || !ACTIVE.has(record.state) || [...this.active].some((a) => a.id === record.id)) return record;
    // The lock is free only when no program is working on it.
    const release = await acquireLock(this.deps.dir);
    if (!release) return record;
    try {
      journal.closeInterrupted();
      return read();
    } finally {
      await release();
    }
  }

  /** Waits until the request is no longer active, or the time is up. */
  async wait(id: string, ms: number): Promise<RequestRecord> {
    const until = this.deps.now() + ms;
    for (;;) {
      const record = await this.find(id);
      if (!record) throw new Stop("not_found", "No request has that ID.");
      if (!ACTIVE.has(record.state)) {
        // The result is written before the lock is given back. A caller that hears it may send the next request at once.
        await [...this.active].find((a) => a.id === id)?.done;
        return record;
      }
      if (this.deps.now() >= until) return record;
      await this.deps.sleep(POLL_MS);
    }
  }

  /** Stops a request before its next change. Only works for one that this server runs. */
  cancel(id: string): boolean {
    const found = [...this.active].find((a) => a.id === id);
    found?.controller.abort();
    return Boolean(found);
  }

  /** Waits until no request is being worked on. */
  async idle(): Promise<void> {
    await Promise.all([...this.active].map((r) => r.done));
  }
}
