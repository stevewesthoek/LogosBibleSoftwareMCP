import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { Approval, ApprovalRequest } from "../../src/writer/approval.js";
import type { WriterDeps } from "../../src/writer/create-note.js";
import type { AppStatus, PanelState, PressReply, TypeReply, UiHelper, WriterSettings } from "../../src/writer/types.js";

export const NOTEBOOK = "Test Notebook";
export const REQUEST = { notebook: NOTEBOOK, reference: "Romans 8:28", body: "All things work together: a well-known verse, no. 28!" };
export const ROMANS = '[{"reference":{"raw":"bible+nkjv.66.8.28"}}]';

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const richText = (s: string) => `<Paragraph><Run FontSize="12" Text="${escape(s)}"/></Paragraph>`;

/**
 * Stands in for Logos: a throwaway notes database plus a scripted interface.
 * Nothing here reaches the real app. Tests replace single methods or fields
 * to produce one fault at a time.
 */
export class FakeLogos implements UiHelper {
  readonly root = mkdtempSync(join(tmpdir(), "logos-writer-"));
  readonly dir = join(this.root, "writer");
  readonly dbPath = join(this.root, "notestool.db");
  readonly db = new Database(this.dbPath);
  readonly calls: string[] = [];
  presses = 0;
  clock = Date.parse("2026-12-26T12:00:00Z");
  app: AppStatus = { running: true, pid: 4242, version: "56.0.0.0242", trusted: true, frontApp: "com.example.editor" };
  settings: WriterSettings = { enabled: true, notebooks: [NOTEBOOK], logosVersions: ["56.0.0.0242"] };
  answer: Approval = "approved";
  approvals: ApprovalRequest[] = [];
  open = true;
  databases = [this.dbPath];
  panel: Partial<PanelState> = {};
  help = "";
  anchor: string | null = ROMANS;
  target = "nb-test";
  /** Runs after the press, once the blank note exists. */
  afterPress = () => {};
  /** Runs when typing has finished. */
  afterTyping = () => {};
  store = richText;
  onSleep = () => {};
  /** Runs while the approval dialog is open. */
  whileAsking = () => {};
  settingsFault: Error | null = null;
  cancel = new AbortController();
  private statusReads = 0;
  private statusHook = { at: 0, run: () => {} };
  /** Runs something at the nth look at the app. The second comes just before the press. */
  onStatus(at: number, run: () => void): void { this.statusHook = { at, run }; }

  constructor() {
    this.db.exec(`
      CREATE TABLE Notes (NoteId integer primary key autoincrement, ExternalId text not null, RevisionToken text,
        CreatedDate text not null, ModifiedDate text, IsDeleted bool not null default 0, IsTrashed bool not null default 0,
        IsSyncing bool not null default 0, Kind int not null, ContentRichText text, AnchorsJson text, NotebookExternalId text not null);
      CREATE TABLE Notebooks (NotebookId integer primary key autoincrement, ExternalId text not null, ModifiedDate text,
        IsDeleted bool not null default 0, IsTrashed bool not null default 0, Title text);
      CREATE TABLE NoteAnchorTextRanges (NoteId integer not null);
      CREATE TABLE SyncUploads (UploadId text not null);
      CREATE TABLE SyncingNotes (NoteId integer not null);
      INSERT INTO Notebooks (ExternalId, Title) VALUES ('nb-test', '${NOTEBOOK}'), ('nb-other', 'Sermons');
    `);
    this.addNote({ id: "old-1", notebook: "nb-other", content: richText("Earlier note") });
    this.addNote({ id: "old-2", notebook: "nb-test", content: null });
  }

  addNote(n: { id: string; notebook: string; content: string | null; anchor?: string | null; kind?: number }): number {
    return Number(
      this.db
        .prepare("INSERT INTO Notes (ExternalId, CreatedDate, Kind, ContentRichText, AnchorsJson, NotebookExternalId) VALUES (?, '2026-12-26T00:00:00Z', ?, ?, ?, ?)")
        .run(n.id, n.kind ?? 0, n.content, n.anchor ?? null, n.notebook).lastInsertRowid,
    );
  }
  count(): number {
    return (this.db.prepare("SELECT count(*) AS n FROM Notes").get() as { n: number }).n;
  }

  prepare = async () => {};
  status = async () => {
    if (++this.statusReads === this.statusHook.at) this.statusHook.run();
    return this.app;
  };
  activate = async () => { this.calls.push("activate"); };
  openVerse = async (url: string) => {
    this.calls.push(url);
    this.help ||= "New note on Romans 8:28";
  };
  freshPanel = async () => { this.calls.push("freshPanel"); };
  selectNotebook = async (title: string) => { this.calls.push(`select ${title}`); };
  readPanel = async (title: string): Promise<PanelState> => {
    const { n } = this.db
      .prepare("SELECT count(*) AS n FROM Notes n JOIN Notebooks b ON b.ExternalId = n.NotebookExternalId WHERE b.Title = ? AND n.IsDeleted = 0")
      .get(title) as { n: number };
    return {
      frontmost: true, newNoteButtons: 1, help: this.help, dropdownOpen: false,
      notebookFilters: [title], sidebarCounts: [n], resultCounts: [n], ...this.panel,
    };
  };
  pressNewNote = async (_expect: { help: string; notebook: string }): Promise<PressReply> => {
    // A crash from here on must find a blocking entry already on disk.
    if (!/"state":"(armed|pressed)"\}\n$/.test(readFileSync(join(this.dir, "journal.jsonl"), "utf8"))) throw new Error("pressed before the journal said so");
    this.presses++;
    this.addNote({ id: "new-note", notebook: this.target, content: null, anchor: this.anchor });
    const at = new Date(this.clock).toISOString();
    this.db.prepare("UPDATE Notebooks SET ModifiedDate = ? WHERE ExternalId = 'nb-test'").run(at);
    this.db.prepare("UPDATE Notes SET ModifiedDate = ? WHERE ExternalId = 'new-note'").run(at);
    this.afterPress();
    return { outcome: "pressed", detail: "status 0" };
  };
  typeBody = async ({ body }: { body: string }): Promise<TypeReply> => {
    this.calls.push("typeBody");
    this.db.prepare("UPDATE Notes SET ContentRichText = ? WHERE ExternalId = 'new-note'").run(this.store(body));
    this.afterTyping();
    return { typed: body.length, complete: true, detail: "" };
  };
  restoreFront = async (id: string) => { this.calls.push(`restore ${id}`); };

  deps(): WriterDeps {
    return {
      dir: this.dir,
      ui: this,
      settings: () => {
        if (this.settingsFault) throw this.settingsFault;
        return this.settings;
      },
      signal: this.cancel.signal,
      databases: () => this.databases,
      hasOpen: async () => this.open,
      approve: async (request) => { this.approvals.push(request); this.whileAsking(); return this.answer; },
      sleep: async (ms) => { this.clock += ms; this.onSleep(); },
      now: () => this.clock,
    };
  }
  dispose(): void {
    this.db.close();
    rmSync(this.root, { recursive: true, force: true });
  }
}
