import { parseReference, toLogosUrlRef } from "../services/reference-parser.js";

/** A place in a book, in the way the book is indexed. */
export type BookPlace =
  | { kind: "bible"; reference: string }
  | { kind: "page"; page: string }
  | { kind: "headword"; headword: string };

/**
 * The link that opens a book at a place.
 *
 * @throws When the Bible reference cannot be parsed.
 */
export function bookLink(resourceId: string, place: BookPlace): string {
  const book = `logosres:${encodeURIComponent(resourceId)}`;
  switch (place.kind) {
    case "bible": return `${book};ref=bible.${toLogosUrlRef(place.reference)}`;
    case "page": return `${book};ref=page.p_${encodeURIComponent(place.page)}`;
    case "headword": return `${book};hw=${encodeURIComponent(place.headword)}`;
  }
}

const plain = (text: string) => text.normalize("NFC").trim().toLowerCase();

/** Whether the place Logos names is the one that was asked for. Logos goes to a place nearby when a book lacks it. */
export function isPlace(shown: string, wanted: BookPlace): boolean {
  if (wanted.kind === "page") return plain(shown) === plain(`Page ${wanted.page}`);
  if (wanted.kind === "headword") return plain(shown) === plain(wanted.headword);
  try {
    const a = parseReference(shown), b = parseReference(wanted.reference);
    return a.book === b.book && a.chapter === b.chapter && (a.verse ?? 1) === (b.verse ?? 1);
  } catch {
    return false;
  }
}

/** Words that Logos adds to a title, or leaves out, without meaning another book. */
const LOOSE = new Set(["the", "a", "an", "and", "of", "on", "to", "in", "holy", "bible"]);
const words = (text: string) => text.normalize("NFKC").toLowerCase().replace(/['’]/g, "").match(/\p{L}+|\p{N}+/gu) ?? [];
const titleWords = (title: string) => {
  const all = words(title.replace(/\([^)]*\)/g, " "));
  const telling = all.filter((word) => !LOOSE.has(word));
  return new Set(telling.length ? telling : all);
};
/** Numbers tell volumes apart, so they must all be there. Other words may be spelled differently now and then. */
const names = (citation: Set<string>, title: Set<string>) => {
  const missing = [...title].filter((word) => !citation.has(word));
  return title.size > 0 && missing.length <= title.size * 0.2 && !missing.some((word) => /\p{N}/u.test(word));
};

/** The citation that Logos puts under every text it exports, or nothing when there is none. */
export function citationOf(lines: string[]): string {
  return [...lines].reverse().find((line) => line.includes("Exported from Logos")) ?? "";
}

/**
 * Whether a citation is of this book, and not of another one in the library
 * that it fits better, such as the New King James Version for the King James Version.
 */
export function citesBook(citation: string, title: string, library: Iterable<string>): boolean {
  const cited = new Set(words(citation)), wanted = titleWords(title);
  if (!names(cited, wanted)) return false;
  const exact = [...wanted].every((word) => cited.has(word));
  for (const other of library) {
    const rival = titleWords(other);
    if (![...rival].every((word) => cited.has(word))) continue;
    const longer = rival.size > wanted.size && [...wanted].every((word) => rival.has(word));
    if (longer || (!exact && rival.size >= wanted.size * 0.8)) return false;
  }
  return true;
}
