import { DB_PATHS } from "../config.js";
import { formatCanonicalReference, parseLogosRawReference, referencesOverlap } from "../domain/logos-reference.js";
import { hasTable, openDb } from "./db.js";
import { readRichText, type NoteText } from "./rich-text.js";
import type { SqliteDb } from "./sqlite.js";

/** A lookup that could not name exactly one record. */
export class LookupError extends Error {
  constructor(readonly code: "not_found" | "ambiguous" | "invalid", message: string, readonly candidates: NotebookInfo[] = []) {
    super(message);
    this.name = "LookupError";
  }
}

export type NoteKind = "note" | "highlight" | "clipping" | "other";
const KINDS: Record<number, NoteKind> = { 0: "note", 1: "highlight", 3: "clipping" };

export interface NotebookInfo {
  notebookId: string;
  title: string;
  /** Written notes. Highlights saved in the notebook are counted apart. */
  notes: number;
  highlights: number;
  createdDate: string;
  modifiedDate: string | null;
  inTrash: boolean;
  /** True when another notebook outside the trash has the same title, so only the ID names this one. */
  titleIsShared: boolean;
}

export interface NoteAnchor {
  /** A readable Bible reference, when Logos stored one that is understood. */
  reference: string | null;
  /** The book or resource the note is attached to, when it is attached to one. */
  resourceId: string | null;
  headword: string | null;
}

export interface NoteSummary {
  noteId: string;
  notebookId: string | null;
  notebookTitle: string | null;
  kind: NoteKind;
  anchors: NoteAnchor[];
  tags: string[];
  /** The first characters of the text. */
  excerpt: string;
  length: number;
  createdDate: string;
  modifiedDate: string | null;
}

export interface NoteDetail extends Omit<NoteSummary, "excerpt"> {
  inTrash: boolean;
  /** Paragraphs joined by one line break. */
  text: string;
  paragraphs: number;
  /** Formatting that plain text leaves out, such as "bold" or "list". */
  formatting: string[];
  textIsComplete: boolean;
}

export interface NotePage {
  notes: NoteSummary[];
  total: number;
  /** Pass as offset for the next page. Null on the last page. */
  nextOffset: number | null;
  /** Notes with an anchor that could not be compared with the passage. They are left out. */
  uncheckedAnchors: number;
}

interface NoteRow {
  NoteId: number;
  id: string;
  kind: number;
  content: string | null;
  anchors: string | null;
  tags: string | null;
  created: string;
  modified: string | null;
  notebookId: string | null;
  notebookTitle: string | null;
  trashed: number;
}

// A notebook in the trash takes its notes with it, even those Logos has not
// marked one by one.
const NOTE_ROWS = `
  SELECT n.NoteId, n.ExternalId AS id, n.Kind AS kind, n.ContentRichText AS content, n.AnchorsJson AS anchors,
         n.TagsJson AS tags, n.CreatedDate AS created, n.ModifiedDate AS modified,
         b.ExternalId AS notebookId, b.Title AS notebookTitle,
         (n.IsTrashed OR coalesce(b.IsTrashed, 0)) AS trashed
  FROM Notes n LEFT JOIN Notebooks b ON b.ExternalId = n.NotebookExternalId AND b.IsDeleted = 0
  WHERE n.IsDeleted = 0`;

const EXCERPT = 160;
const parse = (json: string | null): unknown[] => {
  try {
    const value: unknown = JSON.parse(json ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
};
const readable = (raw: unknown): string | null => {
  const parsed = typeof raw === "string" ? parseLogosRawReference(raw) : null;
  return parsed ? formatCanonicalReference(parsed) : null;
};
const textOf = (note: NoteText) => note.paragraphs.join("\n");

function anchorsOf(json: string | null, facets: Map<number, string> | undefined): NoteAnchor[] {
  return parse(json).map((entry, index) => {
    const anchor = (entry ?? {}) as Record<string, Record<string, unknown> | undefined>;
    const resource = anchor.textRange?.resourceId;
    const headword = anchor.headword?.text;
    return {
      reference: readable(anchor.reference?.raw) ?? readable(facets?.get(index)),
      resourceId: typeof resource === "string" ? resource : null,
      headword: typeof headword === "string" ? headword : null,
    };
  });
}

function tagsOf(json: string | null): string[] {
  return parse(json).flatMap((entry) => {
    const text = (entry as { plain?: { text?: unknown } } | null)?.plain?.text;
    return typeof text === "string" ? [text] : [];
  });
}

/** Bible references by note and anchor position. Logos keeps them apart for notes on a book's text. */
function facetsOf(db: SqliteDb): Map<number, Map<number, string>> {
  const found = new Map<number, Map<number, string>>();
  if (!hasTable(db, "NoteAnchorFacetReferences")) return found;
  const rows = db
    .prepare("SELECT NoteId, AnchorIndex, Reference FROM NoteAnchorFacetReferences ORDER BY NoteAnchorFacetReferenceId")
    .all() as { NoteId: number; AnchorIndex: number; Reference: string }[];
  for (const row of rows) {
    const anchors = found.get(row.NoteId) ?? new Map<number, string>();
    if (!anchors.has(row.AnchorIndex)) anchors.set(row.AnchorIndex, row.Reference);
    found.set(row.NoteId, anchors);
  }
  return found;
}

/** Read-only access to notebooks and notes. Every call opens and closes the database. */
export class NotebookReader {
  constructor(private readonly path: () => string = () => DB_PATHS.notes) {}

  private read<T>(query: (db: SqliteDb) => T): T {
    const db = openDb(this.path());
    try {
      return query(db);
    } finally {
      db.close();
    }
  }

  /** Every notebook, by title. Those in the trash only when asked for. */
  notebooks(includeTrash = false): NotebookInfo[] {
    return this.read((db) => {
      const rows = db
        .prepare(
          `SELECT b.ExternalId AS id, b.Title AS title, b.CreatedDate AS created, b.ModifiedDate AS modified, b.IsTrashed AS trashed,
             (SELECT count(*) FROM Notes n WHERE n.NotebookExternalId = b.ExternalId AND n.IsDeleted = 0 AND n.IsTrashed = 0 AND n.Kind <> 1) AS notes,
             (SELECT count(*) FROM Notes n WHERE n.NotebookExternalId = b.ExternalId AND n.IsDeleted = 0 AND n.IsTrashed = 0 AND n.Kind = 1) AS highlights
           FROM Notebooks b WHERE b.IsDeleted = 0 ORDER BY b.Title COLLATE NOCASE, b.NotebookId`,
        )
        .all() as { id: string; title: string | null; created: string; modified: string | null; trashed: number; notes: number; highlights: number }[];
      const titles = new Map<string, number>();
      for (const row of rows) if (!row.trashed) titles.set(row.title ?? "", (titles.get(row.title ?? "") ?? 0) + 1);
      return rows
        .filter((row) => includeTrash || !row.trashed)
        .map((row) => ({
          notebookId: row.id, title: row.title ?? "", notes: row.notes, highlights: row.highlights,
          createdDate: row.created, modifiedDate: row.modified, inTrash: Boolean(row.trashed),
          titleIsShared: (titles.get(row.title ?? "") ?? 0) > (row.trashed ? 0 : 1),
        }));
    });
  }

  /**
   * Finds one notebook outside the trash by its ID or exact title. An ID always wins.
   *
   * @throws LookupError when nothing matches, or a title names more than one.
   */
  notebook(idOrTitle: string): NotebookInfo {
    const all = this.notebooks();
    const byId = all.filter((b) => b.notebookId === idOrTitle);
    const found = byId.length ? byId : all.filter((b) => b.title === idOrTitle);
    if (found.length === 1) return found[0];
    if (found.length > 1) {
      throw new LookupError("ambiguous", `${found.length} notebooks are called "${idOrTitle}". Use a notebookId.`, found);
    }
    const wanted = idOrTitle.trim().toLowerCase();
    const near = all.filter((b) => b.title.toLowerCase().includes(wanted));
    throw new LookupError("not_found", `No notebook has exactly the title or ID "${idOrTitle}".`, near.slice(0, 10));
  }

  /**
   * Notes outside the trash, most recently changed first.
   *
   * @param options.notebook - A notebook's ID or exact title.
   * @param options.query - Words that must all occur in the text, notebook title or tags.
   * @param options.passage - Only notes anchored to a verse within this passage.
   * @param options.highlights - Also return highlights, which usually have no text.
   * @throws LookupError when the notebook or passage is not understood.
   */
  notes(options: { notebook?: string; query?: string; passage?: string; highlights?: boolean; limit?: number; offset?: number } = {}): NotePage {
    const { passage } = options;
    if (passage && !referencesOverlap(passage, passage)) {
      throw new LookupError("invalid", `"${passage}" is not a Bible passage that is understood.`);
    }
    const notebook = options.notebook === undefined ? null : this.notebook(options.notebook);
    const words = (options.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 25), 1), 200);
    const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
    return this.read((db) => {
      const rows = db
        .prepare(
          `${NOTE_ROWS} AND n.IsTrashed = 0 AND coalesce(b.IsTrashed, 0) = 0 ${options.highlights ? "" : "AND n.Kind <> 1"} ` +
            `${notebook ? "AND n.NotebookExternalId = ?" : ""} ORDER BY coalesce(n.ModifiedDate, n.CreatedDate) DESC, n.NoteId DESC`,
        )
        .all(...(notebook ? [notebook.notebookId] : [])) as NoteRow[];
      const facets = facetsOf(db);
      let uncheckedAnchors = 0;
      const found = rows
        .map((row) => summarize(row, facets.get(row.NoteId)))
        .filter(({ summary, text }) => {
          if (words.length) {
            const haystack = [text, summary.notebookTitle ?? "", ...summary.tags].join("\n").toLowerCase();
            if (!words.every((word) => haystack.includes(word))) return false;
          }
          if (!passage) return true;
          const references = summary.anchors.flatMap((a) => a.reference ?? []);
          if (references.some((reference) => referencesOverlap(reference, passage))) return true;
          if (summary.anchors.length > 0 && references.length === 0) uncheckedAnchors++;
          return false;
        })
        .map(({ summary }) => summary);
      const page = found.slice(offset, offset + limit);
      return { notes: page, total: found.length, nextOffset: offset + page.length < found.length ? offset + page.length : null, uncheckedAnchors };
    });
  }

  /**
   * One note with its whole text, also when it is in the trash.
   *
   * @throws LookupError when no note has that ID.
   */
  note(noteId: string): NoteDetail {
    return this.read((db) => {
      const row = db.prepare(`${NOTE_ROWS} AND n.ExternalId = ?`).get(noteId) as NoteRow | undefined;
      if (!row) throw new LookupError("not_found", `No note has the ID "${noteId}".`);
      const { summary, note, text } = summarize(row, facetsOf(db).get(row.NoteId));
      const { excerpt: _excerpt, ...shared } = summary;
      return {
        ...shared, inTrash: Boolean(row.trashed), text, paragraphs: note.paragraphs.length,
        formatting: note.formatting, textIsComplete: note.complete,
      };
    });
  }
}

function summarize(row: NoteRow, facets: Map<number, string> | undefined): { summary: NoteSummary; note: NoteText; text: string } {
  const note = readRichText(row.content);
  const text = textOf(note);
  const line = text.replace(/\s+/g, " ").trim();
  return {
    note, text,
    summary: {
      noteId: row.id, notebookId: row.notebookId, notebookTitle: row.notebookTitle, kind: KINDS[row.kind] ?? "other",
      anchors: anchorsOf(row.anchors, facets), tags: tagsOf(row.tags),
      excerpt: line.length > EXCERPT ? `${line.slice(0, EXCERPT - 1).trimEnd()}…` : line,
      length: text.length, createdDate: row.created, modifiedDate: row.modified,
    },
  };
}
