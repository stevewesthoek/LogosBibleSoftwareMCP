import { DB_PATHS } from "../config.js";
import { findPassageResources, searchCatalog, typeLabel } from "../services/catalog-reader.js";
import { openDb } from "../services/db.js";
import type { CatalogResource } from "../types.js";

/** A book the owner has, with what the catalog says about it. None of it is text from the book. */
export interface FoundBook {
  kind: "metadata";
  resourceId: string;
  title: string;
  /** As Logos shortens it, such as ESV. Many books have none. */
  abbreviation: string;
  authors: string;
  type: string;
  languages: string;
  /** The places that a link can go to. Without any, its text can still be reached through a search. */
  opensAt: { passage: boolean; page: boolean; headword: string[] };
}

export interface BookQuery {
  /** Words from the title, the subjects or the description. */
  about?: string;
  author?: string;
  type?: string;
  language?: string;
  /** Only books that treat this passage. */
  passage?: string;
  limit?: number;
}

const EVERYTHING = 100_000;

/** The owner's books that fit, those they use most first. It only looks in the catalog of Logos, and opens nothing. */
export function findBooks({ about, author, type, language, passage, limit = 20 }: BookQuery): FoundBook[] {
  const look = (query?: string) => searchCatalog({ query, author, type, language, licensedOnly: true, limit: EVERYTHING });
  let found = look(about);
  if (!found.length && about) {
    // The words need not stand next to each other.
    const [first, ...rest] = about.trim().split(/\s+/).map((word) => look(word));
    found = first.filter((book) => rest.every((others) => others.some((other) => other.resourceId === book.resourceId)));
  }
  if (passage) {
    const order = findPassageResources({ passage, limit: EVERYTHING }).map((book) => book.resourceId), rank = new Map(order.map((id, i) => [id, i]));
    found = found.filter((book) => rank.has(book.resourceId)).sort((a, b) => rank.get(a.resourceId)! - rank.get(b.resourceId)!);
  }
  return describe(found.slice(0, limit));
}

function describe(books: CatalogResource[]): FoundBook[] {
  if (!books.length) return [];
  const db = openDb(DB_PATHS.catalog);
  try {
    const row = db.prepare("SELECT MilestoneIndexes AS indexes, AbbreviatedTitle AS abbreviation FROM Records WHERE ResourceId = ?");
    return books.map((book) => {
      // One index on each line: what it is, its kind, and how fine it is.
      const { indexes: listed, abbreviation } = (row.get(book.resourceId) ?? {}) as { indexes?: string | null; abbreviation?: string | null };
      const indexes = String(listed ?? "").split(/[\t\n]/).map((index) => index.split(";"));
      const has = (kind: RegExp) => indexes.some(([what, which]) => what === "Reference" && kind.test(which ?? ""));
      return {
        kind: "metadata", resourceId: book.resourceId, title: book.title, abbreviation: abbreviation ?? "", authors: (book.authors ?? "").split("\t").filter(Boolean).join("; "), type: typeLabel(book.type), languages: book.languages ?? "",
        opensAt: { passage: has(/^bible/), page: has(/^page$/), headword: indexes.filter(([what]) => what === "Headword").map(([, language]) => language) },
      };
    });
  } finally {
    db.close();
  }
}
