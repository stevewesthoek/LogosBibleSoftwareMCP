import { Journal, type RequestRecord } from "./journal.js";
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
  private readonly running = new Map<string, { controller: AbortController; done: Promise<void> }>();

  /** @param stop - Fires when this server is about to end. Its requests stop before their next change. */
  constructor(private readonly deps: RunDeps, private readonly stop?: AbortSignal) {}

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
      let id = "";
      const done = runChanges(request, this.deps, (recorded) => {
        id = recorded;
        this.running.set(id, { controller, done: Promise.resolve() });
        resolve(id);
      }, signal);
      const settled = done.then(() => {}, reject).finally(() => this.running.delete(id));
      if (id) this.running.set(id, { controller, done: settled });
    });
  }

  private requireRemoteCalm(): void {
    const last = new Journal(this.deps.dir).records().filter((r) => r.source.startsWith("ChatGPT")).slice(-REMOTE_REFUSALS);
    const refused = last.length === REMOTE_REFUSALS && last.every((r) => r.state === "refused" && (r.reason === "declined" || r.reason === "expired"));
    if (refused && this.deps.now() - Date.parse(last[2].at) < REMOTE_PAUSE_MS) {
      throw new Stop("paused", "The owner did not approve the last three requests. Wait 15 minutes before asking again.");
    }
  }

  /** One request, or the latest. */
  find(id?: string): RequestRecord | undefined {
    const records = new Journal(this.deps.dir).records();
    return id ? records.find((r) => r.id === id) : records.at(-1);
  }

  /** Waits until the request is no longer active, or the time is up. */
  async wait(id: string, ms: number): Promise<RequestRecord> {
    const until = this.deps.now() + ms;
    for (;;) {
      const record = this.find(id);
      if (!record) throw new Stop("not_found", "No request has that ID.");
      if (!ACTIVE.has(record.state) || this.deps.now() >= until) return record;
      await this.deps.sleep(POLL_MS);
    }
  }

  /** Stops a request before its next change. Only works for one that this server runs. */
  cancel(id: string): boolean {
    const found = this.running.get(id);
    found?.controller.abort();
    return Boolean(found);
  }

  async idle(): Promise<void> {
    await Promise.all([...this.running.values()].map((r) => r.done));
  }
}
