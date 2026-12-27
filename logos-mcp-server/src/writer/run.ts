import { randomUUID } from "crypto";
import type { Approval, ApprovalRequest } from "./approval.js";
import { describePlan } from "./describe.js";
import { acquireForChange, Journal, onlyReading, requireOldJournalSettled, type ChangeSummary, type StepResult } from "./journal.js";
import { compareAll, hasAnchor, NotesDatabase, type Fingerprints, type NoteRow } from "./notes-snapshot.js";
import { hashText, permissionFor, type Operation } from "./operations.js";
import { planChanges, type PlannedChange, type PlannedNotebook } from "./plan.js";
import { LOGOS_APP, Stop, type AppStatus, type Mode, type NotebookTarget, type NotesUi, type StepReply, type WriterSettings } from "./types.js";

export interface RunDeps {
  /** How long a change waits for a book that is being read, when not the usual. */
  readingWaitSeconds?: number;
  dir: string;
  ui: NotesUi;
  /** Throws a Stop when changes are off. */
  settings: () => WriterSettings;
  databases: () => string[];
  /** Whether that process has the file open. */
  hasOpen: (pid: number, path: string) => Promise<boolean>;
  /** Asks the owner. When the signal fires, the window must close and count as a refusal. */
  approve: (request: ApprovalRequest, signal: AbortSignal) => Promise<Approval>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export interface ChangeRequest {
  operations: Operation[];
  /** Who asked, as shown to the owner. */
  source: string;
  remote: boolean;
}

const RECEIVING_WAIT_MS = 60_000;
const SAVE_WAIT_MS = 15_000;
const POLL_MS = 250;
/** How long a request waits while the owner is using Logos. */
const IN_USE_WAIT_MS = 10 * 60_000;
/** How often one request goes back to waiting after the owner stepped in. */
const MAX_INTERRUPTIONS = 20;
/** A late autosave or autocorrection would show up within this time. */
const SETTLE_MS = 1_000;

const summary = (c: PlannedChange): ChangeSummary => ({
  change: c.change, notebook: c.notebook.title,
  ...(c.notebook.id ? { notebookId: c.notebook.id } : {}),
  ...(c.title !== undefined ? { title: c.title } : {}),
  ...(c.to ? { to: c.to.title } : {}),
  ...(c.anchor ? { anchor: c.anchor } : {}),
  ...(c.note ? { noteId: c.note.id } : {}),
  ...(c.text !== undefined ? { textHash: hashText(c.text) } : {}),
});

/** Checks which Logos and which account would be changed. */
async function requireLogos(settings: WriterSettings, deps: RunDeps): Promise<{ app: AppStatus; path: string }> {
  const app = await deps.ui.status();
  if (!app.running) throw new Stop("logos_not_running", "Logos is not running. Open it and try again.");
  if (!settings.logosVersions.includes(app.version)) {
    throw new Stop("version_not_checked", `Logos ${app.version} has not been checked with this tool. See "After a Logos update" in the guide.`);
  }
  if (!app.trusted) throw new Stop("no_accessibility", "The app that started this tool does not have Accessibility access.");
  const databases = deps.databases();
  if (databases.length !== 1) throw new Stop("account_unclear", `${databases.length} Logos accounts were found instead of one.`);
  if (!(await deps.hasOpen(app.pid, databases[0]))) throw new Stop("account_unclear", "Logos is not using the expected notes database.");
  return { app, path: databases[0] };
}

function loadAllowed(request: ChangeRequest, deps: RunDeps): WriterSettings {
  const settings = deps.settings();
  if (request.remote && !settings.remote) throw new Stop("remote_disabled", "The owner has not allowed change requests from ChatGPT.");
  return settings;
}

/** Plans a request without asking, recording or changing anything. */
export function previewChanges(request: ChangeRequest, deps: RunDeps): PlannedChange[] {
  const settings = loadAllowed(request, deps);
  const databases = deps.databases();
  if (databases.length !== 1) throw new Stop("account_unclear", `${databases.length} Logos accounts were found instead of one.`);
  const journal = new Journal(deps.dir);
  return planChanges(request.operations, { db: new NotesDatabase(databases[0]), settings, ownNotebooks: journal.ownNotebooks(), earlier: journal.earlier(requestHash(request)) });
}

const requestHash = (request: ChangeRequest) => hashText(JSON.stringify(request.operations));

/** Whether an approved change can still be made to exactly what the owner saw. */
function requireUnchanged(before: PlannedChange[], after: PlannedChange[]): void {
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    throw new Stop("changed_since_approval", "A note or notebook in this request changed while waiting for approval. Submit it again.");
  }
}

/**
 * Runs one request: plan, ask, then make the changes one at a time. Each is
 * made at most once and checked in the database before the next starts. The
 * first doubt stops everything. Nothing is retried, corrected or removed.
 *
 * @param onRecorded - Receives the request's ID once it is in the journal, before the owner is asked.
 * @param signal - Stops the request before its next change.
 * @throws Stop when the request was refused before it was recorded.
 */
export async function runChanges(request: ChangeRequest, deps: RunDeps, onRecorded: (id: string) => void, signal: AbortSignal): Promise<void> {
  const { ui } = deps;
  loadAllowed(request, deps);
  const release = await acquireForChange(deps.dir, deps.readingWaitSeconds);
  if (!release && await onlyReading(deps.dir)) throw new Stop("busy", "A book is being read in Logos right now, so the owner was not asked. Try again in a moment.");
  if (!release) throw new Stop("busy", "Another request is waiting or running. Look it up with get_change_request, and submit this one when it has finished.");
  let previousApp = "";
  try {
    requireOldJournalSettled(deps.dir);
    const journal = new Journal(deps.dir);
    journal.closeInterrupted();
    const open = journal.unresolved();
    if (open) throw new Stop("review_required", `Request ${open.id} has an unclear result. The owner must review it before any new change.`);

    const context = (): Parameters<typeof planChanges>[1] => ({ db, settings: loadAllowed(request, deps), ownNotebooks: journal.ownNotebooks(), earlier: journal.earlier(requestHash(request)) });
    const mode: Mode = loadAllowed(request, deps).foreground ? "foreground" : "background";
    await ui.prepare(mode);
    const { app, path } = await requireLogos(loadAllowed(request, deps), deps);
    const db = new NotesDatabase(path);
    const plan = planChanges(request.operations, context());

    const id = randomUUID();
    journal.append({ id, state: "waiting", source: request.source, request: requestHash(request), changes: plan.map(summary) });
    const step = (index: number, result: StepResult, more: { noteId?: string; notebookId?: string; reason?: string } = {}) =>
      journal.append({ id, step: index, result, ...more });
    onRecorded(id);

    let made = 0;
    try {
      const requireWanted = () => {
        if (signal.aborted) throw new Stop("cancelled", "The request was cancelled or its client disconnected.");
        return loadAllowed(request, deps);
      };
      if (plan.some((c) => !c.alreadyDone)) {
        const answer = await deps.approve(describePlan(plan, request.source, mode), signal);
        requireWanted();
        if (answer !== "approved") throw new Stop(answer, answer === "expired" ? "The owner did not answer in time." : "The owner did not approve the request.");
        const receivedBy = deps.now() + RECEIVING_WAIT_MS;
        while (db.receiving()) {
          requireWanted();
          if (deps.now() >= receivedBy) throw new Stop("sync_pending", "Logos is still receiving notes from another device. Try again later.");
          await deps.sleep(POLL_MS * 4);
        }
        requireUnchanged(plan, planChanges(request.operations, context()));
        // Named before the changes, so the owner gets their app back afterwards.
        if (mode === "foreground") previousApp = (await ui.status()).frontApp || app.frontApp;
      }
      journal.append({ id, state: "running" });

      let interruptions = 0;
      /** Waits while the owner is using Logos, so neither gets in the other's way. */
      const ownerAway = async (interrupted = false) => {
        if (interrupted && ++interruptions > MAX_INTERRUPTIONS) throw new Stop("logos_in_use", "Logos was used too often during the changes. Submit the request again when Logos is not needed.");
        const until = deps.now() + IN_USE_WAIT_MS;
        let waited = false;
        while ((await ui.status()).frontApp === LOGOS_APP) {
          requireWanted();
          if (deps.now() >= until) throw new Stop("logos_in_use", "Logos stayed in front, so the changes could not be made in the background. Switch to another app and submit the request again.");
          if (!waited) journal.append({ id, state: "running", message: "Waiting, because Logos is in front. The changes go on when the owner switches to another app." });
          waited = true;
          await deps.sleep(POLL_MS * 4);
        }
        if (waited) journal.append({ id, state: "running", message: "The changes are being made." });
      };
      const created = new Map<string, NotebookTarget>();
      const target = (n: PlannedNotebook): NotebookTarget => {
        const found = n.id ? { id: n.id, title: n.title } : created.get(n.title);
        if (!found) throw new Stop("internal_error", "The notebook this change needs was not created.");
        return found;
      };
      const queue = [...plan.entries()];
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [index, change] = next;
        if (change.alreadyDone) {
          step(index, "already_done", change.alreadyDone);
          continue;
        }
        if (!requireWanted().changes.includes(permissionFor(change.change))) throw new Stop("change_not_allowed", "The owner no longer allows this kind of change.");
        const now = await requireLogos(requireWanted(), deps);
        if (now.app.pid !== app.pid || now.path !== path) throw new Stop("logos_restarted", "Logos was restarted or changed account during the request.");
        if (mode === "foreground") await ui.activate();
        else await ownerAway();
        const before = db.fingerprints();
        requireTargetAsPlanned(change, target, db);
        journal.saveBaseline(id, before);
        requireWanted();
        step(index, "started");
        const made_ = new OneChange(change, target, before, db, deps, ownerAway);
        try {
          const result = await made_.run();
          if (change.change === "create_notebook") created.set(change.title!, { id: result.notebookId!, title: change.title! });
          step(index, "done", result);
          made++;
        } catch (error) {
          const code = error instanceof Stop ? error.code : "internal_error";
          if (error instanceof InUse) {
            // Nothing was changed yet. It starts over, with every check, once the owner has left Logos.
            step(index, "not_done", { reason: code });
            await ownerAway(true);
            queue.unshift(next);
            continue;
          }
          step(index, made_.mayHaveChanged ? "unclear" : "not_done", { reason: code, ...(made_.noteId ? { noteId: made_.noteId } : {}) });
          if (made_.mayHaveChanged) throw new Unclear(code, error instanceof Error ? error.message : String(error));
          throw error;
        }
      }
      journal.append({ id, state: "finished", message: "Every change is saved in Logos and was checked. Syncing to other devices is not confirmed." });
      dropBaseline(journal, id);
    } catch (error) {
      const code = error instanceof Stop ? error.code : "internal_error";
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof Unclear) {
        journal.append({
          id, state: "needs_review", reason: code,
          message: `${message} This change may be incomplete. Nothing was repeated or removed, and new requests wait until the owner has reviewed it.`,
        });
      } else {
        const rest = "The remaining changes were not started. Submitting the same request again continues after the finished ones.";
        journal.append({ id, state: made ? "stopped" : "refused", reason: code, message: made ? `${message} ${rest}` : `${message} Nothing was changed.` });
        dropBaseline(journal, id);
      }
    }
  } finally {
    if (previousApp) await ui.restoreFront(previousApp).catch(() => {});
    await release();
  }
}

function dropBaseline(journal: Journal, id: string): void {
  try {
    journal.dropBaseline(id);
  } catch {
    // Only a leftover file. It must not change what is reported.
  }
}

class Unclear extends Stop {}
/** The owner went to Logos before a change began. */
class InUse extends Stop {}

/** Compares a target with the approved plan right before its change. */
function requireTargetAsPlanned(change: PlannedChange, target: (n: PlannedNotebook) => NotebookTarget, db: NotesDatabase): void {
  const changed = (what: string) => new Stop("changed_since_approval", `${what} changed after the owner approved this request.`);
  if (change.change !== "create_notebook") {
    const wanted = target(change.notebook);
    const row = db.notebook(wanted.id);
    if (!row?.live || row.title !== wanted.title) throw changed(`The notebook "${wanted.title}"`);
    if (change.contents && row.noteRows.join() !== change.contents.rows.join()) throw changed(`The contents of "${wanted.title}"`);
  }
  // The interface finds a notebook by its title, so another with the same one must not exist.
  for (const title of new Set([change.notebook.title, change.to?.title, permissionFor(change.change) === "rename" ? change.title : undefined])) {
    if (title === undefined) continue;
    const expected = title === change.title ? 0 : 1;
    if (db.notebooks().filter((b) => b.title === title).length !== expected) throw new Stop("notebook_ambiguous", `The title "${title}" does not name exactly one notebook.`);
  }
  if (change.to) {
    const row = db.notebook(target(change.to).id);
    if (!row?.live || row.title !== change.to.title) throw changed(`The notebook "${change.to.title}"`);
  }
  if (change.note) {
    const row = db.note({ id: change.note.id });
    if (!row?.live || row.text !== change.note.text || row.anchorsJson !== change.note.anchorsJson || row.notebookId !== change.notebook.id ||
      JSON.stringify(row.formatting) !== JSON.stringify(change.note.formatting) || row.readable !== change.note.readable) throw changed("The note");
  }
}

/** Makes and checks one change. */
class OneChange {
  /** Set before Logos is asked to change anything, so any doubt counts. */
  mayHaveChanged = false;
  noteId: string | undefined;

  constructor(
    private readonly change: PlannedChange,
    private readonly target: (n: PlannedNotebook) => NotebookTarget,
    private readonly before: Fingerprints,
    private readonly db: NotesDatabase,
    private readonly deps: RunDeps,
    private readonly ownerAway: (interrupted?: boolean) => Promise<void>,
  ) {}

  private async act(step: () => Promise<StepReply>): Promise<void> {
    const earlier = this.mayHaveChanged;
    this.mayHaveChanged = true;
    const reply = await step();
    if (reply.outcome === "done") return;
    if (reply.outcome === "in_use") {
      this.mayHaveChanged = earlier;
      if (!earlier) throw new InUse("logos_in_use", "Logos was being used.");
      // The note exists by now, so this change is finished rather than started over.
      await this.ownerAway(true);
      return this.act(step);
    }
    if (reply.outcome === "not_done") {
      this.mayHaveChanged = earlier;
      throw new Stop("not_done", `Logos was not ready, so this change was not made: ${reply.detail}.`);
    }
    throw new Stop("unclear", `It is unclear whether this change was made: ${reply.detail}.`);
  }

  /** Waits until the database shows the change, then checks that it stays exactly so. */
  private async confirm(check: () => string | null, tidy = true): Promise<void> {
    const until = this.deps.now() + SAVE_WAIT_MS;
    while (check() !== null && this.deps.now() < until) await this.deps.sleep(POLL_MS);
    await this.deps.sleep(SETTLE_MS);
    const problem = check();
    if (problem) throw new Stop("check_failed", problem);
    if (tidy) await this.deps.ui.tidy();
  }

  /** Why the notes differ in any way other than the one intended, or null. */
  private difference(expected: { added?: number; changed?: (rowId: string) => boolean; notebooksAdded?: number; notebook?: string }): string | null {
    const { notes, notebooks } = compareAll(this.before, this.db.fingerprints());
    if (notes.missing.length || notebooks.missing.length) return "Another note or notebook disappeared.";
    if (notes.added.length !== (expected.added ?? 0)) return `${notes.added.length} new notes appeared instead of ${expected.added ?? 0}.`;
    if (notebooks.added.length !== (expected.notebooksAdded ?? 0)) return `${notebooks.added.length} new notebooks appeared instead of ${expected.notebooksAdded ?? 0}.`;
    if (notes.changed.some((row) => !expected.changed?.(row))) return "Another note changed at the same time. This can be a sync from another device.";
    if (notebooks.changed.some((row) => row !== expected.notebook)) return "Another notebook changed at the same time.";
    return null;
  }

  async run(): Promise<{ noteId?: string; notebookId?: string }> {
    const { change, db, deps: { ui } } = this;
    const { note } = change;
    if (change.change === "create_notebook") {
      const title = change.title!;
      // A small notebook opens fastest, and only a title that is used once can be recognised.
      const all = db.notebooks();
      const beside = all.filter((b) => b.title.trim() && all.filter((o) => o.title === b.title).length === 1).sort((a, b) => a.noteRows.length - b.noteRows.length)[0];
      if (!beside) throw new Stop("no_notebook", "Create a first notebook in Logos by hand. New ones can then be created next to it.");
      await this.act(() => ui.createNotebook({ title, beside: { id: beside.id, title: beside.title } }));
      await this.confirm(() => this.difference({ notebooksAdded: 1 }) ??
        (db.notebooks().filter((b) => b.title === title && !(b.rowId in this.before.notebooks)).length === 1 ? null : "The new notebook does not have exactly the approved title."));
      return { notebookId: db.notebooks().find((b) => b.title === title)!.id };
    }

    const notebook = this.target(change.notebook);
    const notebookRow = db.notebook(notebook.id)!.rowId;
    switch (change.change) {
      case "rename_notebook": {
        await this.act(() => ui.renameNotebook({ notebook, title: change.title! }));
        await this.confirm(() => this.difference({ notebook: notebookRow }) ??
          (db.notebook(notebook.id)?.title === change.title && db.notebook(notebook.id)?.live ? null : "The notebook does not have exactly the approved title."));
        return { notebookId: notebook.id };
      }
      case "delete_notebook": {
        const rows = new Set(change.contents!.rows);
        await this.act(() => ui.trashNotebook({ notebook }));
        await this.confirm(() => this.difference({ notebook: notebookRow, changed: (row) => rows.has(row) }) ??
          (db.notebook(notebook.id)?.live === false ? null : "The notebook is not in the Logos trash."));
        return { notebookId: notebook.id };
      }
      case "create_note": {
        await this.act(() => ui.startNote({ notebook, anchor: change.anchor! }));
        let row: NoteRow | null = null;
        await this.confirm(() => {
          const added = compareAll(this.before, db.fingerprints()).notes.added;
          row = added.length === 1 ? db.note({ rowId: added[0] }) : null;
          return this.difference({ added: 1 }) ?? this.placement(row!, notebook.id, change.anchor!) ?? (row!.blank ? null : "The new note already has text.");
          // Logos discards a blank note without an anchor when its panel closes.
        }, change.anchor !== null);
        const { rowId, id } = row!;
        this.noteId = id;
        await this.act(() => ui.enterText({ note: { id, notebook, text: "" }, text: change.text! }));
        await this.confirm(() => this.difference({ added: 1 }) ?? this.exactText(rowId, change.text!, notebook.id, change.anchor!));
        return { noteId: id };
      }
      case "update_note": {
        const { rowId } = db.note({ id: note!.id })!;
        await this.act(() => ui.enterText({ note: { id: note!.id, notebook, text: note!.text }, text: change.text! }));
        await this.confirm(() => {
          const now = db.note({ rowId });
          return this.difference({ changed: (row) => row === rowId }) ??
            (now?.live && now.notebookId === notebook.id && now.anchorsJson === note!.anchorsJson ? null : "The note's place or anchor changed.") ??
            (now!.text === change.text ? null : "The saved text is not exactly the approved text.");
        });
        return { noteId: note!.id };
      }
      case "move_note":
      case "delete_note": {
        const { rowId } = db.note({ id: note!.id })!;
        const moving = change.change === "move_note";
        const to = moving ? this.target(change.to!) : notebook;
        await this.act(() => moving ? ui.moveNote({ note: { id: note!.id, notebook, text: note!.text }, to }) : ui.trashNote({ note: { id: note!.id, notebook, text: note!.text } }));
        await this.confirm(() => {
          const now = db.note({ rowId });
          return this.difference({ changed: (row) => row === rowId }) ??
            (now && now.live === moving && now.notebookId === to.id ? null : moving ? "The note is not in the intended notebook." : "The note is not in the Logos trash.") ??
            (now!.text === note!.text && now!.anchorsJson === note!.anchorsJson ? null : "The note's text or anchor changed.");
        });
        return { noteId: note!.id };
      }
    }
  }

  private placement(row: NoteRow, notebookId: string, anchor: string | null): string | null {
    if (!row.live || row.kind !== 0) return "The new record is not an ordinary note.";
    if (row.notebookId !== notebookId) return "The new note is in another notebook.";
    if (!hasAnchor(row.anchorsJson, anchor)) return anchor ? "The new note is not anchored to exactly that passage." : "The new note has an anchor it should not have.";
    return null;
  }

  private exactText(rowId: string, text: string, notebookId: string, anchor: string | null): string | null {
    const now = this.db.note({ rowId });
    if (!now) return "The new note disappeared.";
    return this.placement(now, notebookId, anchor) ?? (now.readable && now.text === text ? null : "The saved text is not exactly the approved text.");
  }
}
