import { randomUUID } from "crypto";
import { formatCanonicalReference, parseLogosRawReference } from "../domain/logos-reference.js";
import { parseReference, resolveBookName, toLogosUrlRef } from "../services/reference-parser.js";
import type { Approval, ApprovalRequest } from "./approval.js";
import { acquireLock, Journal, type RequestState } from "./journal.js";
import { compare, hashBody, plainBody, soleReferenceAnchor, NotesDatabase, type Fingerprints, type NoteRow } from "./notes-snapshot.js";
import { Stop, type AppStatus, type PanelState, type NavigationHelper, type UiHelper, type WriterSettings } from "./types.js";

export const MAX_BODY = 500;

export interface CreateRequest {
  notebook: string;
  reference: string;
  body: string;
}

export interface CreateResult {
  /** `refused` means no note was created. `needs_review` means one may exist. */
  result: "created" | "refused" | "needs_review";
  /** Null when the request was refused before it was recorded. */
  requestId: string | null;
  code: string;
  message: string;
  noteId?: string;
}

export interface ApproachDeps {
  dir: string;
  ui: NavigationHelper;
  settings: () => WriterSettings;
  databases: () => string[];
  /** Whether that process has the file open. */
  hasOpen: (pid: number, path: string) => Promise<boolean>;
  /** Asks the owner. When the signal fires, the dialog must close and count as a refusal. */
  approve: (request: ApprovalRequest, signal?: AbortSignal) => Promise<Approval>;
  /** Fires when nobody is waiting for the result any more. Ignored once New note may have been pressed. */
  signal?: AbortSignal;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}
export interface WriterDeps extends ApproachDeps {
  ui: UiHelper;
}

/** What the button says when it would make a Reference note on this verse. */
export const buttonHelp = (reference: string) => `New note on ${reference}`;

// From approval to the press. Later steps have their own limits, because
// stopping after the press would leave an unfinished note.
const APPROACH_LIMIT_MS = 60_000;
// Logos queues an upload some seconds after a save, so an empty queue proves
// nothing until its notes have also been left alone for a while. Uploads were
// seen to finish within a minute of the save.
const QUIET_MS = 90_000;
const QUIET_WAIT_MS = 120_000;
const PANEL_WAIT_MS = 5_000;
const BLANK_WAIT_MS = 10_000;
const SAVE_WAIT_MS = 10_000;
const POLL_MS = 250;
const SETTLE_MS = 1_000;

// Text that Logos is expected to store exactly as typed. It turned a straight
// quote into a curly one, and it links Bible references. Symbols that can start
// a list, a link or an autocorrection are left out. A wrong guess here cannot
// pass: typing stops at the first difference, and the saved text must be exact.
const LETTER = "A-Za-z\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u017e";
const ALLOWED_TEXT = new RegExp(
  `^(?=[\\u201c\\u2018]{0,2}[${LETTER}])(?:[${LETTER}0-9 ]` +
    `|[.,:!?](?=[\\u201d\\u2019]{0,2}(?: |$))` +
    `|(?<=[${LETTER}0-9])-(?=[${LETTER}0-9])` +
    `|(?<=^|[ \\u201c\\u2018])[\\u201c\\u2018](?=[${LETTER}0-9\\u201c\\u2018])` +
    `|(?<=[${LETTER}0-9.,:!?\\u201d\\u2019])[\\u201d\\u2019])+$`,
);
export const TEXT_RULE =
  "start with a letter or an opening quote, and use only letters (accented Latin ones too), digits, single spaces, hyphens inside words, " +
  "the curly quotes \u201c \u201d \u2018 and apostrophe \u2019, and . , : ! ? at the end of a word";
export const TEXT_EXCLUSIONS =
  "Straight quotes and apostrophes are refused, because Logos changes them. So are Bible references such as John 3:16 or Romans 8, because Logos turns them into links";

/** A book name followed by a number, which Logos would link. */
function findBibleReference(body: string): string | null {
  for (const [found, word] of body.matchAll(new RegExp(`([${LETTER}]+)[.]? ?[0-9]+`, "g"))) {
    // In lower case, "is 1", "so 5" and "am 3" are ordinary words.
    if (word.length < 3 && word === word.toLowerCase()) continue;
    // The last word is enough: "1 Cor 13", "First Corinthians 13", "Song of Solomon 2".
    if (resolveBookName(word) || (word.length > 2 && (resolveBookName(`1 ${word}`) || resolveBookName(`Song of ${word}`)))) return found;
  }
  return null;
}

/** Checks the request without touching anything, and names the verse as Logos does. */
export function validate(request: CreateRequest): CreateRequest {
  const { notebook, body } = request;
  if (!body || body.length > MAX_BODY) throw new Stop("invalid_body", `The text must be 1 to ${MAX_BODY} characters.`);
  if (!ALLOWED_TEXT.test(body) || body !== body.normalize("NFC")) {
    throw new Stop("invalid_body", `The text must be one paragraph. It must ${TEXT_RULE}. ${TEXT_EXCLUSIONS}.`);
  }
  const linked = findBibleReference(body);
  if (linked) throw new Stop("invalid_body", `The text must not contain a Bible reference, such as "${linked}". Logos would turn it into a link.`);
  // Runs of spaces are easy to miss in the approval dialog.
  if (body.includes("  ")) throw new Stop("invalid_body", "The text must not contain two spaces in a row.");
  if (body !== body.trim()) throw new Stop("invalid_body", "The text must not start or end with a space.");
  let reference: string;
  try {
    const parsed = parseReference(request.reference);
    if (!parsed.verse || parsed.chapter < 1 || parsed.endChapter !== undefined || parsed.endVerse !== undefined) throw new Error();
    reference = formatCanonicalReference(parsed);
  } catch {
    throw new Stop("invalid_reference", "The reference must be one Bible verse, such as Romans 8:28.");
  }
  if (!isMappedBook(reference)) throw new Stop("invalid_reference", "That book is not supported yet.");
  return { notebook, reference, body };
}

// A saved anchor can only be checked for books whose Logos number is known.
function isMappedBook(reference: string): boolean {
  const book = reference.replace(/ \d+:\d+$/, "");
  for (let number = 1; number <= 87; number++) {
    if (parseLogosRawReference(`bible.${number}.1.1`)?.book === book) return true;
  }
  return false;
}

function requirePanel(panel: PanelState, notebook: string, notes: number, help: string): void {
  const problem = !panel.frontmost ? "Logos is not in front"
    : panel.newNoteButtons !== 1 ? `${panel.newNoteButtons} New note buttons are visible`
    : panel.dropdownOpen ? "the New note menu is open"
    : panel.notebookFilters.join("\n") !== notebook ? "the Notes panel does not show only that notebook"
    : panel.sidebarCounts.join() !== String(notes) || panel.resultCounts.join() !== String(notes)
      ? "the Notes panel's note count does not match the database"
    : panel.help !== help ? `the New note button does not say "${help}"`
    : null;
  if (problem) throw new Stop("panel_not_ready", `Nothing was created: ${problem}.`);
}

function requireSoleNewNote(before: Fingerprints, after: Fingerprints, notebookRow: string): string {
  const changes = compare(before, after);
  if (changes.added.length !== 1) throw new Stop("unexpected_notes", `${changes.added.length} new notes appeared instead of one.`);
  if (changes.missing.length || changes.changed.length || changes.notebooks.some((id) => id !== notebookRow)) {
    throw new Stop("other_records_changed", "Another note or notebook changed during the run. This can be a sync from another device.");
  }
  return changes.added[0];
}

function requirePlacement(note: NoteRow | null, notebookId: string, reference: string): asserts note is NoteRow {
  if (!note || !note.live || note.kind !== 0) throw new Stop("unexpected_note", "The new record is not an ordinary active note.");
  if (note.notebookId !== notebookId) throw new Stop("wrong_notebook", "The new note is in another notebook.");
  if (note.textRanges !== 0 || soleReferenceAnchor(note.anchorsJson) !== reference) {
    throw new Stop("wrong_anchor", "The new note is not anchored to exactly that verse.");
  }
}

type AllowedDeps = Pick<ApproachDeps, "settings" | "signal">;

/** What can be withdrawn at any moment: the owner's settings, and the request itself. */
export function requireStillWanted(request: CreateRequest, deps: AllowedDeps): WriterSettings {
  if (deps.signal?.aborted) throw new Stop("cancelled", "The request was cancelled or its client disconnected. No note was created.");
  const settings = deps.settings();
  requireAllowed(request, settings);
  return settings;
}

/** Checks which Logos and which account the note would go to. */
async function requireLogos(settings: WriterSettings, deps: ApproachDeps): Promise<{ app: AppStatus; path: string }> {
  const app = await deps.ui.status();
  if (!app.running) throw new Stop("logos_not_running", "Logos is not running.");
  if (!settings.logosVersions.includes(app.version)) throw new Stop("version_not_qualified", `Logos ${app.version} has not been checked with this tool.`);
  if (!app.trusted) throw new Stop("no_accessibility", "The app that started this tool does not have Accessibility access.");
  const databases = deps.databases();
  if (databases.length !== 1) throw new Stop("account_unclear", `${databases.length} Logos accounts were found instead of one.`);
  if (!(await deps.hasOpen(app.pid, databases[0]))) throw new Stop("account_unclear", "Logos is not using the expected notes database.");
  return { app, path: databases[0] };
}

/** What the approach leaves for the caller's cleanup, also when it stops early. */
export interface Session {
  previousApp: string;
}

export interface Boundary {
  db: NotesDatabase;
  /** Every record's fingerprint, taken just before the final panel checks. */
  before: Fingerprints;
  target: { rowId: string; externalId: string; notes: number };
  inTime: () => void;
  /**
   * The last check of everything that can change without Logos's window
   * showing it. Call it after all other preparation, right before the press.
   */
  lastLook: () => void;
}

/**
 * Everything from the first check to the moment New note could be pressed.
 * Creation and rehearsal both run exactly this. It cannot press: its helper
 * type has no such command. The caller holds the lock.
 *
 * @throws Stop on the first check that fails.
 */
export async function approach(
  request: CreateRequest,
  settings: WriterSettings,
  journal: Pick<Journal, "records">,
  deps: ApproachDeps,
  session: Session,
  onApproved: (notebookId: string) => void,
): Promise<Boundary> {
  const { ui } = deps;
  const { notebook, reference, body } = request;
  const help = buttonHelp(reference);
  await ui.prepare();
  const { app, path } = await requireLogos(settings, deps);
  const db = new NotesDatabase(path);

  const found = db.notebook(notebook);
  const requireNew = () => {
    const recorded = journal.records().some((r) =>
      r.state === "verified" && r.notebookId === found.externalId && r.reference === reference && r.bodyHash === hashBody(body));
    if (recorded || db.hasNote(found.externalId, reference, body)) {
      throw new Stop("duplicate", "This note was already created in that notebook.");
    }
  };
  requireNew();

  // Waited for before the dialog, so an approval is not wasted on a refusal.
  const quietBy = deps.now() + QUIET_WAIT_MS;
  for (;;) {
    const { lastChange, syncing } = db.activity();
    if (!syncing && deps.now() - lastChange >= QUIET_MS) break;
    requireStillWanted(request, deps);
    if (deps.now() >= quietBy) throw new Stop("sync_pending", "Logos is still changing or syncing notes. Try again later.");
    await deps.sleep(SETTLE_MS);
  }

  requireStillWanted(request, deps);
  const answer = await deps.approve({ notebook, reference, body }, deps.signal);
  // Either can have changed while the dialog was open.
  requireStillWanted(request, deps);
  if (answer !== "approved") throw new Stop(answer, answer === "expired" ? "The approval dialog expired." : "The owner did not approve the note.");
  onApproved(found.externalId);

  const deadline = deps.now() + APPROACH_LIMIT_MS;
  const inTime = () => {
    if (deps.now() > deadline) throw new Stop("timeout", "The run took too long.");
  };

  // Named before the dialog, which would otherwise count as the app in front.
  session.previousApp = app.frontApp;
  await ui.activate();
  await ui.openVerse(`logosref:Bible.${toLogosUrlRef(reference)}`);
  inTime();
  await ui.freshPanel();
  inTime();
  await ui.selectNotebook(notebook);
  inTime();

  const before = db.fingerprints();
  if (before.pendingSync > 0) throw new Stop("sync_pending", "Logos is still syncing earlier changes. Try again when it has finished.");
  const target = db.notebook(notebook);
  if (target.rowId !== found.rowId || target.externalId !== found.externalId) throw new Stop("notebook_changed", "The notebook changed while waiting for approval.");
  // The button's help follows the open verse a moment late, so the first
  // reading may wait for it. The second must simply agree.
  const readyBy = deps.now() + PANEL_WAIT_MS;
  for (;;) {
    try {
      requirePanel(await ui.readPanel(notebook), notebook, target.notes, help);
      break;
    } catch (error) {
      if (deps.now() >= readyBy) throw error;
      await deps.sleep(POLL_MS);
    }
  }
  await deps.sleep(SETTLE_MS);
  const now = await requireLogos(requireStillWanted(request, deps), deps);
  if (now.app.pid !== app.pid || now.path !== path) throw new Stop("logos_restarted", "Logos was restarted or changed account during the run.");
  requirePanel(await ui.readPanel(notebook), notebook, target.notes, help);
  const lastLook = () => {
    requireStillWanted(request, deps);
    // The same note may have synced in while the dialog was open.
    requireNew();
    // A note synced in since the first reading could be mistaken for the new
    // one. This also covers the notebook's ID, title and state.
    const changes = compare(before, db.fingerprints());
    if (Object.values(changes).some((ids) => ids.length > 0)) throw new Stop("notes_changed", "Notes or notebooks changed just before New note would be pressed.");
    inTime();
  };
  return { db, before, target, inTime, lastLook };
}

/** The checks a request must pass once it holds the lock. */
export function requireAllowed(request: CreateRequest, settings: WriterSettings): void {
  if (!settings.notebooks.includes(request.notebook)) throw new Stop("notebook_not_allowed", "That notebook is not on the owner's list.");
}
export function requireNothingUnresolved(journal: Pick<Journal, "unresolved">): void {
  const open = journal.unresolved();
  if (open) {
    throw new Stop("review_required", `Request ${open.requestId} has an unclear result. The owner must review it before any new note.`);
  }
}

/**
 * Creates one verse-anchored note through the Logos interface. New note is
 * pressed at most once per call. Nothing is ever retried, corrected or
 * deleted.
 */
export async function createReferenceNote(input: CreateRequest, deps: WriterDeps): Promise<CreateResult> {
  const { ui } = deps;
  let journal: Journal | null = null;
  let release: (() => Promise<void>) | null = null;
  let requestId: string | null = null;
  const session: Session = { previousApp: "" };
  // Set before the press is sent, so any doubt counts as a possible note.
  let mayExist = false;
  let noteId: string | undefined;

  const record = (state: RequestState, more: { reason?: string; noteId?: string } = {}) =>
    journal!.append({ requestId: requestId!, state, ...more });

  try {
    const request = validate(input);
    const { notebook, reference, body } = request;
    const help = buttonHelp(reference);
    const settings = deps.settings();
    requireAllowed(request, settings);

    release = await acquireLock(deps.dir);
    if (!release) throw new Stop("busy", "Another request is running.");
    journal = new Journal(deps.dir);
    requireNothingUnresolved(journal);
    journal.abandonUnfinished();
    requestId = randomUUID();
    journal.append({ requestId, state: "requested", notebook, reference, bodyHash: hashBody(body) });

    const { db, before, target, inTime, lastLook } = await approach(request, settings, journal, deps, session, (notebookId) =>
      journal!.append({ requestId: requestId!, state: "approved", notebookId }));

    journal.saveBaseline(requestId, before);
    lastLook();
    record("armed");
    // Writing that entry can be slow too. Nothing has been pressed yet.
    inTime();
    mayExist = true;
    const press = await ui.pressNewNote({ help, notebook });
    if (press.outcome === "not_pressed") {
      mayExist = false;
      throw new Stop("not_pressed", `The last check failed, so New note was not pressed: ${press.detail}.`);
    }
    if (press.outcome !== "pressed") throw new Stop("press_unclear", `It is unclear whether New note was pressed: ${press.detail}.`);
    record("pressed");

    // Logos saves the blank note at once, so its place is checked before typing.
    const blankBy = deps.now() + BLANK_WAIT_MS;
    let after = db.fingerprints();
    while (compare(before, after).added.length === 0 && deps.now() < blankBy) {
      await deps.sleep(POLL_MS);
      after = db.fingerprints();
    }
    const newId = requireSoleNewNote(before, after, target.rowId);
    const blank = db.note(newId);
    requirePlacement(blank, target.externalId, reference);
    // Named only now: a misplaced one may be another device's note.
    noteId = blank.externalId;
    if (blank.content) throw new Stop("not_blank", "The new note already has content.");
    record("blank_verified", { noteId });

    record("typing");
    const typed = await ui.typeBody({ reference, notebook, body });
    if (!typed.complete || typed.typed !== body.length) {
      throw new Stop("typing_stopped", `Typing stopped after ${typed.typed} of ${body.length} characters: ${typed.detail}.`);
    }

    const savedBy = deps.now() + SAVE_WAIT_MS;
    while (plainBody(db.note(newId)?.content ?? null) !== body && deps.now() < savedBy) await deps.sleep(POLL_MS);
    // A late autosave or autocorrection would show up after a short wait.
    await deps.sleep(SETTLE_MS);
    const final = db.fingerprints();
    if (requireSoleNewNote(before, final, target.rowId) !== newId) throw new Stop("unexpected_notes", "The new note was replaced.");
    const saved = db.note(newId);
    requirePlacement(saved, target.externalId, reference);
    if (plainBody(saved.content) !== body) throw new Stop("text_mismatch", "The saved text is not exactly the approved text.");

    record("verified", { noteId });
    try {
      journal.dropBaseline(requestId);
    } catch {
      // Only a leftover file. The note is complete, so nothing may say otherwise.
    }
    return {
      result: "created", requestId, code: "verified", noteId,
      message: "The note is saved in Logos and every check passed. Syncing is not confirmed.",
    };
  } catch (error) {
    const code = error instanceof Stop ? error.code : "internal_error";
    const message = error instanceof Error ? error.message : String(error);
    const result = mayExist ? "needs_review" as const : "refused" as const;
    if (journal && requestId) {
      try {
        record(result, { reason: code, ...(noteId ? { noteId } : {}) });
        if (!mayExist) journal.dropBaseline(requestId);
      } catch {
        // The last state on disk still holds, and is at least as strict.
      }
    }
    return {
      result, requestId, code, ...(noteId ? { noteId } : {}),
      message: mayExist ? `${message} A note may exist. Nothing was retried or removed, and new requests are blocked until the owner reviews this one.` : message,
    };
  } finally {
    if (session.previousApp) await ui.restoreFront(session.previousApp).catch(() => {});
    if (release) await release();
  }
}
