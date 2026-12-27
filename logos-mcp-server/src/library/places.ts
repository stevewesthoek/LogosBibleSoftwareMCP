import { parseReference, toLogosUrlRef } from "../services/reference-parser.js";
import { versesPerChapter } from "../domain/verse-counts.js";

/** In most English Bibles. Some editions count a few verses differently. */
const lastVerse = (book: string, chapter: number): number | null => versesPerChapter(book)?.[chapter - 1] ?? null;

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

/** The place that Logos itself names. Null when it names none. */
export function shownPlace(shown: string): BookPlace | null {
  const page = /^Page (\S+)$/.exec(shown);
  if (page) return { kind: "page", page: page[1] };
  try {
    parseShown(shown);
    return { kind: "bible", reference: numbered(shown) };
  } catch {
    return shown.trim() ? { kind: "headword", headword: shown.trim() } : null;
  }
}

const plain = (text: string) => text.normalize("NFC").trim().toLowerCase();
/** Without vowel points, accents and breathings. */
const bare = (text: string) => plain(text.normalize("NFKD").replace(/[\u0300-\u036f\u0591-\u05c7]/g, "")).replace(/ς/g, "σ");

/** Some commentaries start or stop in the middle of a verse, as in "9:1–6a". */
const HALF_VERSE = /([:–-]\d+)[a-d]\b/g;
/** With numbers alone. A psalm can start at its title, which stands before the first verse. */
const numbered = (shown: string) => shown.replace(/:title\b/, ":1").replace(HALF_VERSE, "$1");

/** A place in the Bible as Logos names it. */
export const parseShown = (shown: string) => parseReference(numbered(shown));

/** Whether the place Logos names is the one that was asked for. Logos goes to a place nearby when a book lacks it. */
export function isPlace(shown: string, wanted: BookPlace): boolean {
  if (wanted.kind === "page") return plain(shown) === plain(`Page ${wanted.page}`);
  // Hebrew and Greek may be asked for without points or accents. With them, they have to be the same.
  if (wanted.kind === "headword") return plain(shown) === plain(wanted.headword) || (/[\u0370-\u05ff\u1f00-\u1fff]/.test(wanted.headword) && plain(wanted.headword).replace(/ς/g, "σ") === bare(wanted.headword) && bare(shown) === bare(wanted.headword));
  // Half a verse is not the verse. It goes on in the text after it, so it counts as a part of something longer.
  if (numbered(shown) !== shown.replace(/:title\b/, ":1")) return false;
  try {
    const a = parseShown(shown), b = parseReference(wanted.reference);
    if (a.book !== b.book || a.chapter !== b.chapter || (a.verse ?? 1) !== (b.verse ?? 1)) return false;
    const last = (r: typeof a) => r.endChapter ?? r.chapter;
    // For whole chapters, Logos adds the number of the last verse.
    return last(a) === last(b) && (b.verse === undefined || (a.endVerse ?? a.verse) === (b.endVerse ?? b.verse));
  } catch {
    return false;
  }
}

/** Whether the place Logos names is a longer passage with all of the wanted one in it. Many commentaries treat a few verses together. */
export function coversPlace(shown: string, wanted: BookPlace): boolean {
  if (wanted.kind !== "bible" || isPlace(shown, wanted)) return false;
  try {
    const a = parseShown(shown), b = parseReference(wanted.reference), last = 1000;
    const start = (r: typeof a) => r.chapter * last + (r.verse ?? 1), end = (r: typeof a) => (r.endChapter ?? r.chapter) * last + (r.verse === undefined ? last - 1 : r.endVerse ?? r.verse);
    return a.book === b.book && start(a) <= start(b) && end(a) >= end(b);
  } catch {
    return false;
  }
}

/** The verse where Logos stops, when a whole chapter was asked for and it goes on after that. */
export function stopsEarly(shown: string, wanted: BookPlace, observedLast?: number): number | null {
  if (wanted.kind !== "bible") return null;
  try {
    const a = parseShown(shown), b = parseReference(wanted.reference), chapter = a.endChapter ?? a.chapter, last = lastVerse(a.book, chapter);
    const declaredLast = a.endVerse ?? a.verse;
    const end = observedLast === undefined ? declaredLast : Math.min(observedLast, declaredLast ?? observedLast);
    return b.verse === undefined && chapter === (b.endChapter ?? b.chapter) && end !== undefined && last !== null && end < last ? end : null;
  } catch {
    return null;
  }
}

/**
 * Whether a place comes directly after another. At the heading of a chapter, Logos still names the verse or page before it.
 * @param verses - The verses that the text itself numbers. They prove a later verse of that next chapter.
 */
export function comesNext(shown: BookPlace, next: BookPlace, verses: { chapter: number; verse: number; to?: number }[] = []): boolean {
  if (shown.kind === "page" && next.kind === "page") return Number(next.page) === Number(shown.page) + 1;
  if (shown.kind !== "bible" || next.kind !== "bible") return false;
  try {
    const a = parseShown(shown.reference), b = parseShown(next.reference), chapter = a.endChapter ?? a.chapter, end = a.endVerse ?? a.verse;
    const first = b.verse ?? 1, starts = first === 1 || verses.some((v) => v.chapter === b.chapter && v.verse <= first && first <= (v.to ?? v.verse));
    return a.book === b.book && end !== undefined && (b.chapter === chapter ? b.verse === end + 1 : b.chapter === chapter + 1 && starts && end >= (lastVerse(a.book, chapter) ?? 0));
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

/**
 * Whether a citation is of this book, and not of another one in the library
 * that it fits better, such as the New King James Version for the King James Version.
 */
export function citesBook(citation: string, title: string, library: Iterable<string>): boolean {
  const cited = new Set(words(citation.replace(/\([^)]*\)/g, " "))), wanted = titleWords(title);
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

/** Whether two titles are the same but for what stands in brackets, such as the year of an edition. */
export function sameTitle(a: string, b: string): boolean {
  const one = titleWords(a), other = titleWords(b);
  return one.size === other.size && [...one].every((word) => other.has(word));
}
const surnames = (authors: string) => authors.split(/[\t;]/).flatMap((author) => words(author.split(",")[0]).slice(-1));

interface Named { title: string; authors: string }
/** Of books with the same title, whether a citation is of this one: by its author or edition. Null when it does not say. */
export function tellsApart(citation: string, book: Named, rivals: Named[]): boolean | null {
  const cited = new Set(words(citation)), telling = ({ title, authors }: Named) => new Set([...words(title), ...surnames(authors)]), own = telling(book);
  let sure = true;
  for (const rival of rivals) {
    const its = telling(rival), only = (a: Set<string>, b: Set<string>) => [...a].some((word) => !b.has(word) && cited.has(word));
    if (only(its, own)) return false;
    sure &&= only(own, its);
  }
  return sure || null;
}

/**
 * Whether a citation is by its author of another book, with a title that is the start or the longer form of this one, such as
 * “Romans: A Commentary” for “Romans”. Null when it names no author, although there is such a book.
 */
export function citesOther(citation: string, book: Named, library: Named[]): boolean | null {
  const cited = new Set(words(citation)), own = surnames(book.authors), wanted = titleWords(book.title), byOwn = own.some((name) => cited.has(name));
  const alike = library.filter((other) => { const its = titleWords(other.title); return [...wanted].every((word) => its.has(word)) || [...its].every((word) => wanted.has(word)); });
  // Volumes of one author differ in their numbers.
  const volume = ({ title, authors }: Named) => {
    const its = [...titleWords(title)].filter((word) => word !== "volume");
    return its.some((word) => /\p{N}/u.test(word) && !wanted.has(word)) && its.every((word) => cited.has(word)) && surnames(authors).some((name) => cited.has(name));
  };
  if (library.some(volume)) return true;
  const [leading, ...rest] = citation.split(",");
  const leadingWords = new Set<string>(words(leading));
  const namesAuthor = rest.length && [book, ...library].some(({ authors }) => {
    const names = new Set(words(authors));
    return surnames(authors).some((name) => leadingWords.has(name)) &&
      [...leadingWords].every((word) => names.has(word));
  });
  const bibliographic = new Set(words((namesAuthor ? rest.join(",") : citation).replace(/\([^)]*\)/g, " ")));
  if (library.some(({ title, authors }) => {
    const rival = [...titleWords(title)];
    return rival.some((word) => !wanted.has(word)) &&
      rival.every((word) => bibliographic.has(word)) &&
      surnames(authors).some((name) => cited.has(name));
  })) return true;
  if (!own.length || byOwn) return false;
  if (alike.some((other) => surnames(other.authors).some((name) => cited.has(name)))) return true;
  return alike.length ? null : false;
}

/**
 * Whether a citation leaves room for this book although it does not name its
 * title: it names an author of the book, or nothing at all, and no other book.
 */
export function mayBeBook(citation: string, title: string, authors: string, library: Iterable<string>): boolean {
  const cited = new Set(words(citation));
  const byAuthor = surnames(authors).some((name) => cited.has(name));
  if (cited.size && !byAuthor) return false;
  return ![...library].some((other) => other !== title && [...titleWords(other)].every((word) => cited.has(word)));
}
