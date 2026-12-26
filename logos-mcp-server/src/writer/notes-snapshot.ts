import { createHash } from "crypto";
import { existsSync, readdirSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { formatCanonicalReference, parseLogosRawReference } from "../domain/logos-reference.js";
import { openDb } from "../services/db.js";
import { readRichText } from "../services/rich-text.js";
import type { SqliteDb } from "../services/sqlite.js";
import { Stop } from "./types.js";

/**
 * A hash of every note and notebook, by row ID. It covers what the owner sees
 * and leaves out what Logos updates on its own while syncing. Holds no content.
 */
export interface Fingerprints {
  notes: Record<string, string>;
  notebooks: Record<string, string>;
}

export interface Changes {
  added: string[];
  missing: string[];
  changed: string[];
}

export interface NoteRow {
  rowId: string;
  id: string;
  kind: number;
  /** Neither deleted nor in the trash. */
  live: boolean;
  deleted: boolean;
  text: string;
  /** Formatting that replacing the text would remove. */
  formatting: string[];
  /** False when the stored content holds something that is not understood. */
  readable: boolean;
  blank: boolean;
  notebookId: string;
  anchorsJson: string | null;
}

export interface NotebookRow {
  rowId: string;
  id: string;
  title: string;
  live: boolean;
  /** Row IDs of its notes and highlights outside the trash. */
  noteRows: string[];
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const BOOKKEEPING = new Set(["RevisionToken", "ModifiedDate", "ModifiedBy", "IsSyncing", "FoldedContent", "Rank", "Indent"]);

/** Notes databases of every Logos account on this Mac. */
export function findNotesDatabases(): string[] {
  const root = join(homedir(), "Library", "Application Support", "Logos4", "Documents");
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, entry.name, "NotesToolManager", "notestool.db"))
    .filter((path) => existsSync(path));
}

function compare(before: Record<string, string>, after: Record<string, string>): Changes {
  return {
    added: Object.keys(after).filter((id) => !(id in before)),
    missing: Object.keys(before).filter((id) => !(id in after)),
    changed: Object.keys(before).filter((id) => id in after && before[id] !== after[id]),
  };
}
export const compareAll = (before: Fingerprints, after: Fingerprints) => ({
  notes: compare(before.notes, after.notes),
  notebooks: compare(before.notebooks, after.notebooks),
});

/** The passage of a note anchored to exactly one Bible reference and nothing else. */
export function soleReferenceAnchor(anchorsJson: string | null): string | null {
  try {
    const anchors: unknown = JSON.parse(anchorsJson ?? "null");
    if (!Array.isArray(anchors) || anchors.length !== 1) return null;
    const anchor = anchors[0] as Record<string, unknown>;
    if (Object.keys(anchor).join() !== "reference") return null;
    const parsed = parseLogosRawReference(String((anchor.reference as Record<string, unknown>).raw));
    return parsed ? formatCanonicalReference(parsed) : null;
  } catch {
    return null;
  }
}

/** Whether a note is attached to exactly the passage, or to nothing when it is null. */
export function hasAnchor(anchorsJson: string | null, anchor: string | null): boolean {
  if (anchor !== null) return soleReferenceAnchor(anchorsJson) === anchor;
  return anchorsJson === null || anchorsJson === "" || anchorsJson.trim() === "[]" || anchorsJson.trim() === "null";
}

/** Read-only view of one notes database. Each call opens and closes it. */
export class NotesDatabase {
  constructor(readonly path: string) {}

  private read<T>(query: (db: SqliteDb) => T): T {
    const db = openDb(this.path);
    try {
      return query(db);
    } finally {
      db.close();
    }
  }

  /** Every notebook outside the trash. */
  notebooks(): NotebookRow[] {
    return this.read((db) => this.notebookRows(db)).filter((b) => b.live);
  }

  /**
   * One notebook by its ID, also when it is in the trash.
   *
   * @throws Stop when two share the ID: notes name their notebook by it, so
   * neither could be changed safely.
   */
  notebook(id: string): NotebookRow | null {
    const found = this.read((db) => this.notebookRows(db)).filter((b) => b.id === id);
    if (found.length > 1) throw new Stop("notebook_ambiguous", "Two notebooks have the same internal ID.");
    return found[0] ?? null;
  }

  private notebookRows(db: SqliteDb): NotebookRow[] {
    const rows = db
      .prepare("SELECT NotebookId AS rowId, ExternalId AS id, Title AS title, IsTrashed AS trashed FROM Notebooks WHERE IsDeleted = 0")
      .all() as { rowId: number; id: string; title: string | null; trashed: number }[];
    const notes = db
      .prepare("SELECT NoteId AS rowId, NotebookExternalId AS id FROM Notes WHERE IsDeleted = 0 AND IsTrashed = 0 ORDER BY NoteId")
      .all() as { rowId: number; id: string }[];
    const byNotebook = new Map<string, string[]>();
    for (const note of notes) byNotebook.set(note.id, [...(byNotebook.get(note.id) ?? []), String(note.rowId)]);
    return rows.map((row) => ({
      rowId: String(row.rowId), id: row.id, title: row.title ?? "", live: !row.trashed, noteRows: byNotebook.get(row.id) ?? [],
    }));
  }

  /** One note by its ID or, for a note that has just appeared, its row ID. */
  note(key: { id: string } | { rowId: string }): NoteRow | null {
    const [column, value] = "id" in key ? ["ExternalId", key.id] : ["NoteId", Number(key.rowId)];
    return this.read((db) => {
      const rows = db.prepare(`SELECT * FROM Notes WHERE ${column} = ?`).all(value) as Record<string, unknown>[];
      if (rows.length > 1) throw new Stop("note_ambiguous", "Two notes have the same internal ID.");
      return rows.length ? toNote(rows[0]) : null;
    });
  }

  /** Live notes in a notebook that hold exactly this text on this passage. */
  notesLike(notebookId: string, anchor: string | null, text: string): NoteRow[] {
    return this.read((db) =>
      (db.prepare("SELECT * FROM Notes WHERE NotebookExternalId = ? AND IsDeleted = 0 AND IsTrashed = 0 AND Kind = 0 AND ContentRichText IS NOT NULL")
        .all(notebookId) as Record<string, unknown>[])
        .map(toNote))
      .filter((note) => note.text === text && hasAnchor(note.anchorsJson, anchor));
  }

  /** Whether Logos is receiving notes from another device right now. */
  receiving(): boolean {
    return this.read((db) => (db.prepare("SELECT count(*) AS n FROM SyncingNotes").get() as { n: number }).n > 0);
  }

  /**
   * Fingerprints every record at one moment: the read is repeated if Logos
   * wrote during it.
   *
   * @throws Stop when Logos keeps writing.
   */
  fingerprints(): Fingerprints {
    return this.read((db) => {
      const version = () => JSON.stringify(db.prepare("PRAGMA data_version").get());
      const rows = (table: string, key: string) =>
        Object.fromEntries(
          (db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[]).map((row) => [String(row[key]), fingerprint(row)]),
        );
      for (let attempt = 0; attempt < 5; attempt++) {
        const before = version();
        const found = { notes: rows("Notes", "NoteId"), notebooks: rows("Notebooks", "NotebookId") };
        if (version() === before) return found;
      }
      throw new Stop("database_busy", "Logos kept changing its notes database.");
    });
  }
}

export const fingerprint = (row: Record<string, unknown>) =>
  hash(JSON.stringify(Object.entries(row).filter(([column]) => !BOOKKEEPING.has(column))));

function toNote(row: Record<string, unknown>): NoteRow {
  const content = row.ContentRichText as string | null;
  const read = readRichText(content);
  const text = read.paragraphs.join("\n");
  return {
    rowId: String(row.NoteId), id: String(row.ExternalId), kind: Number(row.Kind),
    live: !row.IsDeleted && !row.IsTrashed, deleted: Boolean(row.IsDeleted),
    text, formatting: read.formatting, readable: read.complete, blank: text === "",
    notebookId: String(row.NotebookExternalId), anchorsJson: row.AnchorsJson as string | null,
  };
}
