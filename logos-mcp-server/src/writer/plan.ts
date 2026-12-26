import { checkAnchor, checkText, checkTitle, hashText, isDeletion, MAX_BATCH_TEXT, MAX_OPERATIONS, permissionFor, type Change, type Operation } from "./operations.js";
import type { NotebookRow, NoteRow, NotesDatabase } from "./notes-snapshot.js";
import { Stop, type WriterSettings } from "./types.js";

/** A notebook named in a plan. It has no ID yet when the plan creates it. */
export interface PlannedNotebook {
  id: string | null;
  title: string;
}

/** One change with its target found and its content fixed. This is what the owner approves. */
export interface PlannedChange {
  change: Change;
  /** The notebook changed, or the one the note is or will be in. */
  notebook: PlannedNotebook;
  /** The new title, or the title of the notebook created. */
  title?: string;
  /** Where a note moves to. */
  to?: PlannedNotebook;
  note?: { id: string; text: string; formatting: string[]; anchorsJson: string | null };
  anchor?: string | null;
  text?: string;
  /** Row IDs in a notebook to be deleted, so one that arrives later stops the deletion. */
  contents?: { rows: string[]; notes: string[]; highlights: number };
  /** The result already exists, so nothing will be done. */
  alreadyDone?: { noteId?: string; notebookId?: string };
}

export interface PlanContext {
  db: NotesDatabase;
  settings: WriterSettings;
  /** IDs of notebooks created through this tool, which the owner approved then. */
  ownNotebooks: ReadonlySet<string>;
}

const short = (text: string, length = 80) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length - 1)}…` : line;
};

/**
 * Checks a request against the notes as they are now and fixes every target.
 * Changes nothing.
 *
 * @throws Stop naming the first change that cannot be made.
 */
export function planChanges(operations: Operation[], context: PlanContext): PlannedChange[] {
  if (operations.length === 0 || operations.length > MAX_OPERATIONS) {
    throw new Stop("invalid_request", `A request needs 1 to ${MAX_OPERATIONS} changes.`);
  }
  const deletions = operations.filter((o) => isDeletion(o.change)).length;
  if (deletions && deletions !== operations.length) {
    throw new Stop("mixed_deletion", "Deletions need their own request, so the owner can judge them on their own.");
  }
  if (operations.reduce((sum, o) => sum + ("text" in o ? o.text.length : 0), 0) > MAX_BATCH_TEXT) {
    throw new Stop("invalid_request", `One request can hold at most ${MAX_BATCH_TEXT} characters of text.`);
  }
  const planner = new Planner(context);
  return operations.map((operation, index) => {
    try {
      return planner.plan(operation);
    } catch (error) {
      if (error instanceof Stop && operations.length > 1) throw new Stop(error.code, `Change ${index + 1} (${operation.change}): ${error.message}`);
      throw error;
    }
  });
}

class Planner {
  private readonly live: NotebookRow[];
  /** Titles as they will be once the earlier changes are made. */
  private readonly titles: Map<string, PlannedNotebook[]> = new Map();
  /** Notes that an earlier change in the request already uses. */
  private readonly used = new Set<string>();
  private readonly planned = new Set<string>();

  constructor(private readonly context: PlanContext) {
    this.live = context.db.notebooks();
    for (const { id, title } of this.live) this.addTitle({ id, title });
  }

  private addTitle(notebook: PlannedNotebook) {
    this.titles.set(notebook.title, [...(this.titles.get(notebook.title) ?? []), notebook]);
  }

  private notebook(key: string): PlannedNotebook {
    const byId = this.live.find((b) => b.id === key);
    // Two rows can share an ID. The database view refuses that when asked for one.
    if (byId) return { id: this.context.db.notebook(key)!.id, title: byId.title };
    const named = this.titles.get(key) ?? [];
    if (named.length === 1) {
      if (named[0].id) this.context.db.notebook(named[0].id);
      return named[0];
    }
    if (named.length > 1) throw new Stop("notebook_ambiguous", `${named.length} notebooks are called "${key}". Use a notebookId from list_notebooks.`);
    throw new Stop("notebook_missing", `No notebook has exactly the title or ID "${key}".`);
  }

  private allowed(notebook: PlannedNotebook): PlannedNotebook {
    const { settings, ownNotebooks } = this.context;
    const { id, title } = notebook;
    const listed = settings.notebooks === "all" || settings.notebooks.includes(title) || (id !== null && settings.notebooks.includes(id));
    if (id !== null && !listed && !ownNotebooks.has(id)) {
      throw new Stop("notebook_not_allowed", `The owner has not allowed changes in "${title}".`);
    }
    return notebook;
  }

  /** Logos numbers a title that is already used, so it would not be saved as approved. */
  private requireNewTitle(title: string, current?: string): void {
    const same = (other: string) => other.toLowerCase() === title.toLowerCase();
    for (const [other, notebooks] of this.titles) {
      if (notebooks.length && same(other) && !(other === current && other !== title)) throw new Stop("title_in_use", `A notebook called "${other}" already exists. Use it, or choose another title.`);
    }
  }

  private note(id: string): { row: NoteRow; notebook: PlannedNotebook } {
    const row = this.context.db.note({ id: id.toLowerCase() });
    if (!row || row.deleted) throw new Stop("note_missing", `No note has the ID "${id}".`);
    const notebook = this.live.find((b) => b.id === row.notebookId);
    if (!row.live || (row.notebookId && !notebook)) throw new Stop("note_in_trash", "That note is in the Logos trash.");
    if (!notebook) throw new Stop("note_without_notebook", "That note is not in a notebook, which is not supported yet.");
    if (row.kind !== 0) throw new Stop("not_a_note", "That is a highlight or clipping, not a written note.");
    if (this.used.has(row.id)) throw new Stop("note_used_twice", "One request can change a note only once.");
    this.used.add(row.id);
    return { row, notebook: this.allowed({ id: notebook.id, title: notebook.title }) };
  }

  plan(operation: Operation): PlannedChange {
    const permission = permissionFor(operation.change);
    if (!this.context.settings.changes.includes(permission)) {
      throw new Stop("change_not_allowed", `The owner has not allowed the "${permission}" kind of change.`);
    }
    switch (operation.change) {
      case "create_notebook": {
        const title = checkTitle(operation.title);
        const existing = this.titles.get(title) ?? [];
        // A repeated request after an interruption continues in the notebook it made.
        const own = existing.length === 1 && existing[0].id !== null && this.context.ownNotebooks.has(existing[0].id);
        if (!own) this.requireNewTitle(title);
        if (own) return { change: operation.change, notebook: existing[0], title, alreadyDone: { notebookId: existing[0].id! } };
        const notebook = { id: null, title };
        this.addTitle(notebook);
        return { change: operation.change, notebook, title };
      }
      case "rename_notebook": {
        const notebook = this.allowed(this.notebook(operation.notebook));
        const title = checkTitle(operation.title);
        if (notebook.id === null) throw new Stop("invalid_request", "Create the notebook with its final title instead.");
        if (notebook.title === title) return { change: operation.change, notebook, title, alreadyDone: { notebookId: notebook.id } };
        this.requireNewTitle(title, notebook.title);
        this.titles.set(notebook.title, this.titles.get(notebook.title)!.filter((b) => b.id !== notebook.id));
        this.addTitle({ id: notebook.id, title });
        this.live.find((b) => b.id === notebook.id)!.title = title;
        return { change: operation.change, notebook, title };
      }
      case "delete_notebook": {
        const notebook = this.allowed(this.notebook(operation.notebook));
        if (this.used.has(notebook.id!)) throw new Stop("invalid_request", "That notebook is already in this request.");
        this.used.add(notebook.id!);
        const rows = this.context.db.notebook(notebook.id!)!.noteRows;
        const notes = rows.map((rowId) => this.context.db.note({ rowId })!);
        for (const note of notes) this.used.add(note.id);
        return {
          change: operation.change, notebook,
          contents: {
            rows, highlights: notes.filter((n) => n.kind === 1).length,
            notes: notes.filter((n) => n.kind !== 1).map((n) => short(n.text) || "(empty note)"),
          },
        };
      }
      case "create_note": {
        const notebook = this.allowed(this.notebook(operation.notebook));
        const text = checkText(operation.text);
        const anchor = operation.anchor === undefined ? null : checkAnchor(operation.anchor);
        const key = hashText(JSON.stringify([notebook.id ?? notebook.title, anchor, text]));
        if (this.planned.has(key)) throw new Stop("duplicate", "The same note appears twice in this request.");
        this.planned.add(key);
        const same = notebook.id ? this.context.db.notesLike(notebook.id, anchor, text) : [];
        return { change: operation.change, notebook, text, anchor, ...(same.length ? { alreadyDone: { noteId: same[0].id } } : {}) };
      }
      case "update_note": {
        const { row, notebook } = this.note(operation.noteId);
        const text = checkText(operation.text);
        if (!row.readable) throw new Stop("note_not_readable", "That note holds content that would be lost and cannot be shown. Edit it in Logos.");
        const same = row.text === text;
        return { change: operation.change, notebook, note: describe(row), text, ...(same ? { alreadyDone: { noteId: row.id } } : {}) };
      }
      case "move_note": {
        const { row, notebook } = this.note(operation.noteId);
        const to = this.allowed(this.notebook(operation.notebook));
        const same = to.id === notebook.id;
        return { change: operation.change, notebook, note: describe(row), to, ...(same ? { alreadyDone: { noteId: row.id } } : {}) };
      }
      case "delete_note": {
        const { row, notebook } = this.note(operation.noteId);
        return { change: operation.change, notebook, note: describe(row) };
      }
    }
  }
}

const describe = (row: NoteRow) => ({ id: row.id, text: row.text, formatting: row.formatting, anchorsJson: row.anchorsJson });
