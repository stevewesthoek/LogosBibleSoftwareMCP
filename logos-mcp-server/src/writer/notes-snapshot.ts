import { createHash } from "crypto";
import { existsSync, readdirSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { parseLogosRawReference, formatCanonicalReference } from "../domain/logos-reference.js";
import { openDb } from "../services/db.js";
import type { SqliteDb } from "../services/sqlite.js";
import { Stop } from "./types.js";

/** A hash of every note and notebook record, by its ID. Holds no content. */
export interface Fingerprints {
  notes: Record<string, string>;
  notebooks: Record<string, string>;
  /** Uploads and incoming notes Logos has not finished syncing. */
  pendingSync: number;
}

export interface Changes {
  added: string[];
  missing: string[];
  changed: string[];
  /** Notebooks added, missing or changed, by row ID. */
  notebooks: string[];
}

export interface NoteRow {
  noteId: string;
  externalId: string;
  kind: number;
  live: boolean;
  content: string | null;
  notebookId: string;
  notebookTitle: string | null;
  createdDate: string;
  anchorsJson: string | null;
  textRanges: number;
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const hashBody = hash;

/** Notes databases of every Logos account on this Mac. */
export function findNotesDatabases(): string[] {
  const root = join(homedir(), "Library", "Application Support", "Logos4", "Documents");
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, entry.name, "NotesToolManager", "notestool.db"))
    .filter((path) => existsSync(path));
}

export function compare(before: Fingerprints, after: Fingerprints): Changes {
  const ids = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).filter((id) => !(id in b));
  const differing = (a: Record<string, string>, b: Record<string, string>) =>
    Object.keys(a).filter((id) => id in b && a[id] !== b[id]);
  return {
    added: ids(after.notes, before.notes),
    missing: ids(before.notes, after.notes),
    changed: differing(before.notes, after.notes),
    notebooks: [
      ...ids(after.notebooks, before.notebooks),
      ...ids(before.notebooks, after.notebooks),
      ...differing(before.notebooks, after.notebooks),
    ],
  };
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };

/**
 * The text of a stored note, only when it is the plain single paragraph the
 * writer types. Links, styles and extra paragraphs give null, so they never
 * count as a match.
 */
export function plainBody(content: string | null): string | null {
  const paragraph = content?.match(/^<Paragraph>((?:<Run(?: (?:FontSize|Text)="[^"<]*")+ ?\/>)+)<\/Paragraph>$/);
  if (!paragraph) return null;
  let known = true;
  const text = [...paragraph[1].matchAll(/ Text="([^"<]*)"/g)]
    .map((run) => run[1].replace(/&[^;]*;?/g, (entity) => {
      const numeric = entity.match(/^&#(?:x([0-9a-f]{1,4})|(\d{1,5}));$/i);
      if (numeric) return String.fromCharCode(numeric[1] ? parseInt(numeric[1], 16) : Number(numeric[2]));
      if (!(entity in ENTITIES)) known = false;
      return ENTITIES[entity] ?? "";
    }))
    .join("");
  return known ? text : null;
}

/** The verse of a note anchored to exactly one Bible reference and nothing else. */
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

  /**
   * Finds the one active notebook with this exact title. Notes name their
   * notebook by external ID, which the database does not keep unique.
   *
   * @throws Stop when there is none, more than one, or another shares its ID.
   */
  notebook(title: string): { rowId: string; externalId: string; notes: number } {
    return this.read((db) => {
      const found = db
        .prepare("SELECT NotebookId AS rowId, ExternalId AS id FROM Notebooks WHERE Title = ? AND IsDeleted = 0 AND IsTrashed = 0")
        .all(title) as { rowId: number; id: string }[];
      if (found.length === 0) throw new Stop("notebook_missing", "No active notebook has exactly that title.");
      if (found.length > 1) throw new Stop("notebook_ambiguous", "More than one active notebook has that title.");
      const sharing = db
        .prepare("SELECT count(*) AS n FROM Notebooks WHERE ExternalId = ? AND IsDeleted = 0")
        .get(found[0].id) as { n: number };
      if (sharing.n !== 1) throw new Stop("notebook_ambiguous", "Another notebook has the same internal ID.");
      const row = db
        .prepare("SELECT count(*) AS n FROM Notes WHERE NotebookExternalId = ? AND IsDeleted = 0 AND IsTrashed = 0")
        .get(found[0].id) as { n: number };
      return { rowId: String(found[0].rowId), externalId: found[0].id, notes: row.n };
    });
  }

  /** Whether the notebook already holds this text on this verse. */
  hasNote(notebookId: string, reference: string, body: string): boolean {
    return this.read((db) => {
      const rows = db
        .prepare(
          "SELECT ContentRichText AS content, AnchorsJson AS anchors FROM Notes " +
            "WHERE NotebookExternalId = ? AND IsDeleted = 0 AND IsTrashed = 0 AND ContentRichText IS NOT NULL",
        )
        .all(notebookId) as { content: string; anchors: string | null }[];
      return rows.some((r) => plainBody(r.content) === body && soleReferenceAnchor(r.anchors) === reference);
    });
  }

  note(noteId: string): NoteRow | null {
    return this.read((db) => {
      const row = db
        .prepare(
          "SELECT n.*, b.Title AS notebookTitle, " +
            "(SELECT count(*) FROM NoteAnchorTextRanges t WHERE t.NoteId = n.NoteId) AS textRanges " +
            "FROM Notes n LEFT JOIN Notebooks b ON b.ExternalId = n.NotebookExternalId WHERE n.NoteId = ?",
        )
        .get(Number(noteId)) as Record<string, unknown> | undefined;
      if (!row) return null;
      return {
        noteId,
        externalId: String(row.ExternalId),
        kind: Number(row.Kind),
        live: !row.IsDeleted && !row.IsTrashed,
        content: row.ContentRichText as string | null,
        notebookId: String(row.NotebookExternalId),
        notebookTitle: row.notebookTitle as string | null,
        createdDate: String(row.CreatedDate),
        anchorsJson: row.AnchorsJson as string | null,
        textRanges: Number(row.textRanges),
      };
    });
  }

  /**
   * When a note or notebook last changed, in milliseconds, and whether Logos
   * has syncing under way right now.
   */
  activity(): { lastChange: number; syncing: boolean } {
    return this.read((db) => {
      const last = db
        .prepare(
          "SELECT max(at) AS at FROM (SELECT coalesce(ModifiedDate, CreatedDate) AS at FROM Notes " +
            "UNION ALL SELECT ModifiedDate FROM Notebooks)",
        )
        .get() as { at: string | null };
      const pending = db
        .prepare("SELECT (SELECT count(*) FROM SyncUploads) + (SELECT count(*) FROM SyncingNotes) AS n")
        .get() as { n: number };
      return { lastChange: last.at ? Date.parse(last.at) : 0, syncing: pending.n > 0 };
    });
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
          (db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[]).map((row) => [
            String(row[key]),
            hash(JSON.stringify(row)),
          ]),
        );
      for (let attempt = 0; attempt < 5; attempt++) {
        const before = version();
        const notes = rows("Notes", "NoteId");
        const notebooks = rows("Notebooks", "NotebookId");
        const pending = db
          .prepare("SELECT (SELECT count(*) FROM SyncUploads) + (SELECT count(*) FROM SyncingNotes) AS n")
          .get() as { n: number };
        if (version() === before) return { notes, notebooks, pendingSync: pending.n };
      }
      throw new Stop("database_busy", "Logos kept changing its notes database.");
    });
  }
}
