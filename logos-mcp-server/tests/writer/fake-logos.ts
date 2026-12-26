import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { Approval, ApprovalRequest } from "../../src/writer/approval.js";
import { Journal } from "../../src/writer/journal.js";
import type { Operation } from "../../src/writer/operations.js";
import { runChanges, type RunDeps } from "../../src/writer/run.js";
import type { AppStatus, NotebookTarget, NotesUi, StepReply, WriterSettings } from "../../src/writer/types.js";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const richText = (s: string) => s.split("\n").map((p) => `<Paragraph><Run FontSize="12" Text="${escape(p)}"/></Paragraph>`).join("");
const RAW: Record<string, string> = { "Romans 8:28": "bible+nkjv.66.8.28", "John 3:16-18": "bible+nkjv.64.3.16-64.3.18", "John 3:16": "bible.64.3.16" };
export const anchorJson = (reference: string | null) => (reference ? JSON.stringify([{ reference: { raw: RAW[reference] } }]) : null);
export const id = (n: number) => n.toString(16).padStart(32, "0");
export const STUDY = id(1), SERMONS = id(2), OLD_NOTE = id(101), SERMON_NOTE = id(102), HIGHLIGHT = id(103);
const DONE: StepReply = { outcome: "done", detail: "" };

/**
 * Stands in for Logos: a throwaway notes database plus an interface that
 * changes it. Nothing here reaches the real app. Tests replace single methods
 * or fields to produce one fault at a time.
 */
export class FakeLogos implements NotesUi {
  readonly root = mkdtempSync(join(tmpdir(), "logos-notes-"));
  readonly dir = join(this.root, "writer");
  readonly dbPath = join(this.root, "notestool.db");
  readonly db = new Database(this.dbPath);
  readonly calls: string[] = [];
  readonly approvals: ApprovalRequest[] = [];
  clock = Date.parse("2026-12-26T12:00:00Z");
  app: AppStatus = { running: true, pid: 4242, version: "56.0.0.0242", trusted: true, frontApp: "com.example.editor" };
  settings: WriterSettings = { enabled: true, notebooks: "all", changes: ["create", "update", "move", "rename", "delete"], logosVersions: ["56.0.0.0242"], remote: true };
  answer: Approval = "approved";
  whileAsking = () => {};
  onSleep = () => {};
  open = true;
  mode = "";
  /** How often the next steps find the owner in Logos. */
  interruptions = 0;
  databases = [this.dbPath];
  cancel = new AbortController();
  /** Runs before the named step changes anything. */
  before: Partial<Record<keyof NotesUi, () => void>> = {};
  /** Runs after the named step's change. */
  after: Partial<Record<keyof NotesUi, () => void>> = {};
  /** Replaces the named step's reply. The change is still made unless it is not_done. */
  replies: Partial<Record<keyof NotesUi, StepReply>> = {};
  store = richText;
  private next = 200;

  constructor() {
    this.db.exec(`
      CREATE TABLE Notes (NoteId integer primary key autoincrement, ExternalId text not null, RevisionToken text,
        CreatedDate text not null, ModifiedDate text, IsDeleted bool not null default 0, IsTrashed bool not null default 0,
        IsSyncing bool not null default 0, Kind int not null, ContentRichText text, AnchorsJson text, TagsJson text, Rank int, NotebookExternalId text not null);
      CREATE TABLE Notebooks (NotebookId integer primary key autoincrement, ExternalId text not null, RevisionToken text, CreatedDate text not null default '2026-01-01T00:00:00Z', ModifiedDate text,
        IsDeleted bool not null default 0, IsTrashed bool not null default 0, Title text);
      CREATE TABLE SyncingNotes (NoteId integer not null);
      INSERT INTO Notebooks (ExternalId, Title) VALUES ('${STUDY}', 'Study'), ('${SERMONS}', 'Sermons');
    `);
    this.addNote(OLD_NOTE, STUDY, "Old note", "Romans 8:28");
    this.addNote(SERMON_NOTE, SERMONS, "Sermon idea", null);
    this.addNote(HIGHLIGHT, SERMONS, null, null, 1);
  }
  close(): void {
    this.db.close();
    rmSync(this.root, { recursive: true, force: true });
  }

  addNote(noteId: string, notebook: string, text: string | null, anchor: string | null = null, kind = 0): void {
    this.db.prepare("INSERT INTO Notes (ExternalId, CreatedDate, Kind, ContentRichText, AnchorsJson, NotebookExternalId) VALUES (?, '2026-12-26T00:00:00Z', ?, ?, ?, ?)")
      .run(noteId, kind, text === null ? null : richText(text), anchorJson(anchor), notebook);
  }
  addNotebook(title: string, notebookId = id(this.next++)): string {
    this.db.prepare("INSERT INTO Notebooks (ExternalId, Title) VALUES (?, ?)").run(notebookId, title);
    return notebookId;
  }
  row(noteId: string): Record<string, unknown> { return this.db.prepare("SELECT * FROM Notes WHERE ExternalId = ?").get(noteId) as Record<string, unknown>; }
  count(table: "Notes" | "Notebooks"): number { return (this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n; }
  /** Steps that change Logos, in order. */
  get steps(): string[] { return this.calls.filter((c) => !["prepare", "status", "activate", "restoreFront", "tidy"].includes(c.split(":")[0])); }

  private step(name: keyof NotesUi, detail: string, change: () => void): Promise<StepReply> {
    this.calls.push(`${name}:${detail}`);
    this.before[name]?.();
    if (this.interruptions > 0) {
      this.interruptions--;
      return Promise.resolve({ outcome: "in_use", detail: "Logos is being used" });
    }
    const reply = this.replies[name] ?? DONE;
    if (reply.outcome !== "not_done") change();
    this.after[name]?.();
    return Promise.resolve(reply);
  }
  async prepare(mode: string) { this.mode = mode; this.calls.push("prepare"); }
  async status() { this.calls.push("status"); return this.app; }
  async activate() { this.calls.push("activate"); }
  async restoreFront(bundleId: string) { this.calls.push(`restoreFront:${bundleId}`); }
  async tidy() {
    this.calls.push("tidy");
    // Logos discards a blank note without an anchor when its panel closes.
    this.db.exec("UPDATE Notes SET IsDeleted = 1 WHERE Kind = 0 AND ContentRichText IS NULL AND AnchorsJson IS NULL");
  }
  createNotebook({ title }: { title: string }) { return this.step("createNotebook", title, () => void this.addNotebook(title)); }
  renameNotebook({ notebook, title }: { notebook: NotebookTarget; title: string }) {
    return this.step("renameNotebook", title, () => void this.db.prepare("UPDATE Notebooks SET Title = ? WHERE ExternalId = ?").run(title, notebook.id));
  }
  trashNotebook({ notebook }: { notebook: NotebookTarget }) {
    // Logos marks only the notebook, not the notes in it.
    return this.step("trashNotebook", notebook.title, () => {
      this.db.prepare("UPDATE Notebooks SET IsTrashed = 1 WHERE ExternalId = ?").run(notebook.id);
    });
  }
  startNote({ notebook, anchor }: { notebook: NotebookTarget; anchor: string | null }) {
    return this.step("startNote", `${notebook.title}/${anchor}`, () => this.addNote(id(this.next++), notebook.id, null, anchor));
  }
  enterText({ note, text }: { note: { id: string; text: string }; text: string }) {
    return this.step("enterText", `${note.text}=>${text}`, () => void this.db.prepare("UPDATE Notes SET ContentRichText = ?, ModifiedDate = 'later' WHERE ExternalId = ?").run(this.store(text), note.id));
  }
  moveNote({ note, to }: { note: { id: string }; to: NotebookTarget }) {
    return this.step("moveNote", to.title, () => void this.db.prepare("UPDATE Notes SET NotebookExternalId = ? WHERE ExternalId = ?").run(to.id, note.id));
  }
  trashNote({ note }: { note: { id: string } }) {
    return this.step("trashNote", note.id, () => void this.db.prepare("UPDATE Notes SET IsTrashed = 1 WHERE ExternalId = ?").run(note.id));
  }

  deps(): RunDeps {
    return {
      dir: this.dir, ui: this, settings: () => this.settings, databases: () => this.databases,
      hasOpen: async () => this.open,
      approve: async (request) => { this.approvals.push(request); this.whileAsking(); return this.answer; },
      sleep: async (ms) => { this.clock += ms; this.onSleep(); await new Promise((r) => setImmediate(r)); }, now: () => this.clock,
    };
  }
  get journal(): Journal { return new Journal(this.dir); }
  /** Runs a request to its end and returns its record. */
  async run(operations: Operation[], more: { source?: string; remote?: boolean } = {}) {
    let requestId = "";
    await runChanges({ operations, source: "tests", remote: false, ...more }, this.deps(), (found) => (requestId = found), this.cancel.signal);
    return this.journal.records().find((r) => r.id === requestId)!;
  }
}
