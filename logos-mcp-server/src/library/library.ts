import { AsyncLocalStorage } from "async_hooks";
import { randomBytes } from "crypto";
import { homedir } from "os";
import { Stop } from "../writer/types.js";
import { findBooks, type BookQuery, type FoundBook } from "./books.js";
import { countUse, readLibrarySettings, usedToday, type LibrarySettings } from "./limits.js";
import { bookLink, type BookPlace } from "./places.js";
import { createReader, type Heading, type Headings, type LibraryReader, type LibrarySearch, type ReadText, type ResultText, type VisitGuard } from "./reader.js";
import { likeness, type SearchResult } from "./results.js";

export interface LibraryDeps {
  reader: Pick<LibraryReader, "read" | "search" | "readResult" | "headings"> & Partial<Pick<LibraryReader, "prepare" | "checkSession">>;
  /** The owner's books that fit. */
  books: (query: BookQuery) => FoundBook[];
  settings: () => LibrarySettings;
  /** Characters of book text that were given today. */
  used: () => number;
  count: (characters: number, limit: number, signal?: AbortSignal) => void | Promise<void>;
  now: () => number;
}

/** A refusal that says which books or sections the assistant can choose from. */
export class Unclear extends Stop {
  constructor(code: string, message: string, readonly choices: object[]) {
    super(code, message);
  }
}

export interface FindRequest { about?: string; author?: string; type?: string; language?: string; passage?: string; limit?: number }
export interface SearchRequest { query: string; resource?: string; type?: string; limit?: number }
export interface ReadRequest {
  resource?: string;
  passage?: string; page?: string; headword?: string; section?: string; result?: string;
  whole?: boolean; footnotes?: boolean; offset?: number; maxCharacters?: number;
}
export interface CompareRequest { passage: string; resources?: string[]; type?: string; maxCharacters?: number }

const ALL = 100_000;
const FIND = 10, FOUND = 6, CHOICES = 8, COMPARED = 3;
const KEPT_TEXTS = 30, KEPT_SEARCHES = 30;
/** One screen of the list has about 6 results. */
const PER_SCREEN = 5, SCREENS = 6, FILTERED_SCREENS = 8;
/** What stops one book of a comparison would stop the others too. */
const STOPS_ALL = ["in_use", "other_desktop", "mac_locked", "busy", "no_permission"];
/** Reads and searches that may wait for each other. With more, the last would come after the client gave up. */
const AT_ONCE = 4;
/** Clients give up on a call after about a minute. Nothing is opened in Logos after this, counted from when the call came. */
const START_WITHIN_MS = 28_000;
/** Time to reopen the search, read another hit and restore the UI. */
const CHECK_ANOTHER_PART_MS = 12_000;

/** What people call a type, and what Logos calls it. */
const TYPES: Record<string, RegExp> = {
  bible: /^(Interlinear )?Bible$/, commentary: /Commentary|Study Bible|Bible Notes/, dictionary: /Dictionary|Encyclopedia|Glossary/, lexicon: /Lexicon/,
};
const ofType = (type: string) => {
  const wanted = type.trim().toLowerCase(), name = [wanted.replace(/s$/, "").replace(/ie$/, "y"), wanted].find((own) => Object.hasOwn(TYPES, own)), known = name && TYPES[name];
  return (book: FoundBook) => (known ? known.test(book.type) : book.type.toLowerCase().includes(wanted));
};

const plain = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";
const solid = (text: string) => plain(text).replace(/ /g, "");
const card = ({ title, authors, abbreviation, resourceId }: FoundBook) => ({ title, ...(abbreviation ? { abbreviation } : {}), ...(authors ? { authors } : {}), id: resourceId });

/** Words that make a title another book than the one without them. */
const OTHER_BOOK = new Set(["new", "revised", "updated", "study", "notes", "application", "interlinear", "reverse", "abridged", "concise", "compact", "expanded", "supplement", "companion", "workbook", "concordance", "audio", "apocrypha", "apparatus", "apparatuses"]);
const editionWord = (word: string) => OTHER_BOOK.has(word) || /^(?:(?:18|19|20)\d\d|\d+(?:st|nd|rd|th)|edition|ed)$/.test(word);
const BIBLE_ALIASES: Readonly<Record<string, string>> = { kjv: "king james version", esv: "english standard version" };

/**
 * The one book that a name means. An abbreviation has to be that of the book, so
 * that NASB is never taken for another edition. Other names may leave words out.
 *
 * @throws Unclear when no book, or more than one, has this name.
 */
export function pickBook(name: string, books: FoundBook[]): FoundBook {
  const wanted = plain(name), short = solid(name), words = wanted.split(" ").filter(Boolean);
  const main = (title: string) => plain(title.replace(/\([^)]*\)/g, " ").split(/: /)[0]).replace(/^the /, "");
  const missingEdition = (book: FoundBook) => {
    const title = plain(book.title).replace(/\bnew testament\b/g, " ");
    if (title.split(" ").some((word) => editionWord(word) && !words.includes(word))) return true;
    const marked = [...book.title.matchAll(/\(([^)]*)\)/g)].map(([, qualifier]) => qualifier);
    if (marked.some((qualifier) => solid(qualifier) !== solid(book.abbreviation) &&
      !/\b(?:commentary|series|collection)\b|^(?:new|old) testament studies$/i.test(qualifier) &&
      plain(qualifier).split(" ").some((word) => word && !words.includes(word)))) return true;
    const subtitle = plain(book.title.split(/: /).slice(1).join(" "));
    if (subtitle.split(" ").some((word) => /^(?:student|teacher|reader|version|adapted|simplified)$/.test(word) && !words.includes(word))) return true;
    // A Bible subtitle or bracketed qualifier can name an edition even without an edition keyword.
    const bare = main(book.title), qualifier = title.slice(title.indexOf(bare) + bare.length).trim();
    return /^(?:Interlinear )?Bible$/.test(book.type) && qualifier !== solid(book.abbreviation) && qualifier.split(" ").some((word) => word && !words.includes(word));
  };
  const initials = (title: string) => (/\(/.test(title) ? "" : plain(title).split(" ").filter((word) => !["the", "of", "and", "a"].includes(word)).map((word) => word[0]).join(""));
  const abbreviated = words.length <= 2 && (/^[\p{Lu}\p{N} .-]{2,12}$/u.test(name.trim()) || (/^[a-z]{2,5}\d*$/i.test(name.trim()) && !/[aeiouy]/i.test(name.trim().slice(1, -1))) || ["niv", "esv", "nasb", "nrsv"].includes(short));
  const all = ({ title, authors, abbreviation }: FoundBook) => plain(`${title} ${authors} ${abbreviation}`).split(" ");
  const ways: ((book: FoundBook) => boolean)[] = [
    (book) => book.resourceId.toLowerCase() === name.trim().toLowerCase(),
    (book) => (book.abbreviation !== "" && solid(book.abbreviation) === short) || plain(book.title) === wanted,
    (book) => book.type === "Bible" && plain(book.title).replace(/^the /, "") === BIBLE_ALIASES[short],
    ...(abbreviated ? [] : [
      (book: FoundBook) => main(book.title) === wanted.replace(/^the /, "") && !missingEdition(book),
      // “The King James” is the King James Version, and not the New King James Version.
      (book: FoundBook) => main(book.title).replace(/ (?:version|bible|translation)$/, "") === wanted.replace(/^the /, "") && !missingEdition(book),
      // Leaving words out is fine, but not those that make it another book, and nothing of the name of a translation.
      (book: FoundBook) => {
        const own = all(book), extra = plain(book.title).replace(/\bnew testament\b/g, "").split(" ").filter((word) => !words.includes(word));
        const byAuthor = words.every((word) => plain(book.authors).split(" ").includes(word));
        return !/^(?:Interlinear )?Bible$/.test(book.type) && words.every((word) => own.includes(word)) && !missingEdition(book) && (byAuthor || !extra.includes("commentary")) && !(/^(?:version|bible|translation|testament)$/.test(words[words.length - 1]) && extra.some((word) => !["the", "holy", "a", "of"].includes(word) && !/\d/.test(word)));
      },
    ]),
  ];
  for (const fits of short ? ways : []) {
    const found = books.filter(fits);
    if (found.length === 1) return found[0];
    if (found.length) throw new Unclear("several_books", `${found.length} books in the library fit “${name}”. Ask for one of them by its id${found.length > CHOICES ? ", or name it more exactly" : ""}.`, found.slice(0, CHOICES).map(card));
  }
  const near = books.map((book) => ({ book, score: abbreviated ? Number(plain(`${book.abbreviation} ${book.title}`).split(" ").includes(short) || initials(book.title.replace(/[()]/g, "")).startsWith(short)) : words.filter((word) => word.length > 3 && all(book).includes(word)).length }));
  const close = near.filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).slice(0, 5).map(({ book }) => card(book));
  throw new Unclear(close.length ? "not_certain" : "not_owned", `No book in the library is certainly “${name}”. ${close.length ? "Nothing was read in its place. The closest ones are in choices: ask for one by its id only if it is the one that is meant, and otherwise say that this book was not found." : "Use find_resources to see what there is."}`, close);
}

/** Between a heading and one that is under it. */
const PATH = " > ";
/** “Chapter 9” says enough for “Chapter 9: Rope and Tar”. */
const shortName = (title: string) => /^(?:chapter|part) [\p{L}\p{N}]+(?=[:.])/iu.exec(title)?.[0] ?? title;
/** Parts with the same heading that are opened to find the right one. */
const TRIES = 3;
const pageOf = ({ places }: { places: BookPlace[] }) => places.reduce((n, place) => (place.kind === "page" ? Number(place.page) || n : n), 0);

const TOGETHER = "This book treats the passage together with the verses around it. The text starts where that part starts.";
/** Headings below a section that one answer names. */
const PARTS = 40;

const FIGURES = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** Normalize complete named numbers through ninety-nine. Leave larger compounds alone. */
function inFigures(text: string): string {
  const normalized = plain(text), [kind, first, next, ...rest] = normalized.split(" ");
  if (!["chapter", "part"].includes(kind) || !first || ["hundred", "thousand", "million"].includes(next)) return normalized;
  const tens = TENS.indexOf(first), units = FIGURES.indexOf(next);
  if (tens >= 0 && units >= 0 && units < 9) return [kind, (tens + 2) * 10 + units + 1, ...rest].join(" ");
  const number = tens >= 0 ? (tens + 2) * 10 : FIGURES.indexOf(first) + 1;
  return number ? [kind, number, next, ...rest].filter((part) => part !== undefined).join(" ") : normalized;
}
/** The headings with all of these words, those with nothing else first. Numbers have to be the same: chapter 1 is not chapter 11. */
function headingsLike(words: string, headings: Heading[]): Heading[] {
  const wanted = inFigures(words), number = /^(?:chapter |part )?(\d+)$/.exec(wanted)?.[1];
  const same = headings.filter(({ title }) => inFigures(title) === wanted);
  if (same.length) return same;
  // “9. Title” is chapter 9 too, but “Psalm 9” is not.
  const numbered = number ? headings.filter(({ title }) => isAbove(wanted, title)) : [];
  return number ? numbered : headings.filter(({ title }) => ` ${inFigures(title)} `.includes(` ${wanted} `));
}
const highest = (headings: Heading[]) => { const top = headings.filter(({ level }) => level === 0); return top.length > 2 ? top : headings; };
/** A heading that several chapters have, with the chapter in front. */
function pathOf(heading: Heading, headings: Heading[]): string {
  const above = heading.level ? headings.slice(0, headings.indexOf(heading)).reverse().find(({ level }) => level < heading.level) : null;
  return above ? `${shortName(above.title)}${PATH}${heading.title}` : heading.title;
}
/**
 * Whether a heading is the one that is meant above a part. The part of another chapter may never pass for the one that was asked for, so
 * words in common are not enough: it has the same number, or the same title. Only what comes after a colon, or in brackets, may be left out.
 */
function isAbove(wanted: string, title: string): boolean {
  const own = inFigures(title), asked = inFigures(wanted), number = /^(?:(chapter|part) )?(\d+)(?: |$)(.*)$/;
  if (own === asked || [title.replace(/ *\([^)]*\)$/, ""), shortName(title), title.split(": ")[0]].some((name) => inFigures(name) === asked)) return true;
  const [, kind = "chapter", its, rest] = number.exec(own) ?? [], [, askedKind = "chapter", mine, more] = number.exec(asked) ?? [];
  // Bare numbers can label chapters. A leading number followed by a word can be a book such as 1 Corinthians.
  const numberedHeading = /^(?:chapter|part) /i.test(title) || /^\d+(?:\.\s+|$)/.test(title);
  return mine !== undefined && numberedHeading && kind === askedKind && its === mine && (!more || rest === more);
}
/** Whether this consecutive path ends at the part's immediate parent. */
function areAbove(wanted: string[], above: string[]): boolean {
  const offset = above.length - wanted.length;
  return offset >= 0 && wanted.every((one, i) => isAbove(one, above[offset + i]));
}
/** Said when a list is longer than what is given of it. */
const firstOf = (list: unknown[], most: number) => (list.length > most ? ` Only the first ${most} of ${list.length} are in choices.` : "");

/** A piece of a text, up to the end of a line, sentence or word. */
export function cut(text: string, from: number, most: number): { text: string; to: number } {
  if (text.length - from <= most) return { text: text.slice(from), to: text.length };
  const piece = text.slice(from, from + most), least = most * 0.6;
  const line = piece.lastIndexOf("\n"), sentence = Math.max(...[". ", "? ", "! ", "” "].map((end) => piece.lastIndexOf(end))), space = piece.lastIndexOf(" ");
  const to = line > least ? line + 1 : sentence > least ? sentence + 2 : space > 0 ? space + 1 : /[\ud800-\udbff]$/.test(piece) ? most - 1 : most;
  return { text: piece.slice(0, to), to: from + to };
}

const allBooks = (list: LibrarySearch) => ["All Books", "All Text", "All Passages"].every((label) => list.scope.includes(label));
const isWhole = (list: LibrarySearch) => allBooks(list) && list.endVerified === true && list.total !== null && list.results.length === list.total && list.joined && !list.unread;
const resultsLeft = (total: number | null, shown: number) => (total === null ? "Logos did not give an exact count." : total > shown ? `Logos reported ${total - shown} more.` : "The complete list could not be verified.");
const telling = (title: string) => [...new Set(plain(title.split(": ")[0]).match(/\p{L}{4,}/gu) ?? [])].sort((a, b) => b.length - a.length).slice(0, 2);
const queryWords = (heading: string) => heading.match(/[\p{L}\p{M}\p{N}]+/gu)?.join(" ") ?? "";
const searchedFor = (list: LibrarySearch) => list.query.replace(/^heading:/, "").replace(/ AND [^"]*$/, "");
/** With room for a letter that was recognised wrongly, but not for a number: chapter 8 is not chapter 9. */
const isHeading = (seen: string, wanted: string) => likeness(seen, wanted) >= 0.85 && (seen.match(/\d+/g) ?? []).join() === (wanted.match(/\d+/g) ?? []).join();
function sameSectionHeading(opened: string, expected: string): boolean {
  if (!opened.trim() || !expected.trim()) return false;
  if (inFigures(opened) === inFigures(expected)) return true;
  const ordinal = /^(\d+)\.\s+(.+)$/;
  const a = ordinal.exec(opened), b = ordinal.exec(expected);
  return Boolean(Boolean(a) !== Boolean(b) && inFigures(a?.[2] ?? opened) === inFigures(b?.[2] ?? expected));
}
/** A section, and whether it is certainly the only one with its heading. */
type Section = ResultText & { alone: boolean };
/** The library can change in the meantime. */
const LIST_KEPT_MS = 600_000;
const placeName = (place?: BookPlace) => (!place ? undefined : place.kind === "bible" ? place.reference : place.kind === "page" ? `page ${place.page}` : place.headword);

const LANGUAGES = new Intl.DisplayNames("en", { type: "language" });
const languagesOf = (book: FoundBook) => [...new Set([...book.languages.split(/[\s,]+/), ...book.opensAt.headword])].filter(Boolean);
/** By code or English name. A Hebrew lexicon is a book in English with entries in Hebrew, and counts as both. */
function inLanguage(language: string): (book: FoundBook) => boolean {
  const asked = language.trim().toLowerCase(), code = ({ grc: "el", hbo: "he" } as Record<string, string>)[asked] ?? asked;
  const named = (own: string) => { try { return LANGUAGES.of(own)?.toLowerCase() === code; } catch { return false; } };
  return (book) => languagesOf(book).some((own) => own.toLowerCase() === code || named(own));
}

/** One request of a client: until when something may be started for it, and whether the client has left. */
interface Call { until: number; signal?: AbortSignal; requireAccess?: () => void; cleanupUnverified: () => void }

const CLEANUP_NOTICE = "The original Logos position or window state could not be verified. Check Logos for any remaining tab or changed position.";

/** The owner's library, as assistants may use it: only reading, by the names people use, and within limits. */
export class Library {
  private readonly texts = new Map<string, Promise<ReadText | ResultText>>();
  private readonly searches = new Map<string, { query: string; results: SearchResult[]; allowed?: ReadonlySet<string> }>();
  private readonly headings = new Map<string, Headings>();
  private readonly lists = new Map<string, { at: number; list: Promise<LibrarySearch> }>();
  private readonly working = new Set<Promise<unknown>>();
  private readonly calls = new AsyncLocalStorage<Call>();
  private last: Promise<unknown> = Promise.resolve();
  private callsInFlight = 0;
  private closed = false;
  private warmed: Promise<unknown> | null = null;
  constructor(private readonly deps: LibraryDeps) {}

  settings(): LibrarySettings {
    return this.deps.settings();
  }

  /** Gets macOS ready for the first search while a book is being read. It can take half a minute, once. */
  private warm(): void {
    this.warmed ??= Promise.resolve(this.deps.reader.prepare?.()).catch(() => { this.warmed = null; });
  }

  /** Does all that one request asks. What waits for its turn is not started when the client has left, or would no longer get the answer. */
  async serve<T>(work: () => Promise<T> | T, signal?: AbortSignal, requireAccess?: () => void): Promise<T> {
    if (this.callsInFlight >= AT_ONCE) throw new Stop("busy", `There are already ${AT_ONCE} library requests in progress. Try again after one finishes.`);
    let tidied = true;
    const call: Call = { until: this.deps.now() + START_WITHIN_MS, signal, requireAccess, cleanupUnverified: () => { tidied = false; } };
    this.checkCanOpen(call);
    this.callsInFlight++;
    try {
      return await this.calls.run(call, async () => {
        if (this.deps.reader.checkSession) await this.deps.reader.checkSession();
        this.checkCanOpen(call);
        const answer = await work();
        requireAccess?.();
        return !tidied && answer && typeof answer === "object" ? { ...answer, ...this.untidy(false) } : answer;
      });
    } catch (error) {
      if (!tidied && error instanceof Stop && !error.message.includes(CLEANUP_NOTICE)) {
        const message = `${error.message} ${CLEANUP_NOTICE}`;
        if (error instanceof Unclear) throw new Unclear(error.code, message, error.choices);
        throw Object.assign(new Stop(error.code, message), { link: (error as { link?: string }).link });
      }
      throw error;
    } finally {
      this.callsInFlight--;
    }
  }

  /** Starts nothing new, and resolves when Logos is as it was. */
  async close(): Promise<void> {
    this.closed = true;
    while (this.working.size) await Promise.allSettled([...this.working]);
  }

  find({ about, author, type, language, passage, limit = FIND }: FindRequest): object {
    if (![about, author, type, language, passage].some((part) => part?.trim())) throw new Stop("too_wide", "Say what to look for: a title or subject, an author, a type, a language or a passage.");
    this.warm();
    let found = this.books({ about, author, passage });
    if (about) {
      // Logos does not look at abbreviations.
      const named = this.books({ author, passage }).filter((book) => book.abbreviation && solid(book.abbreviation) === solid(about));
      found = [...named, ...found.filter((book) => !named.some((other) => other.resourceId === book.resourceId))];
    }
    if (type) found = found.filter(ofType(type));
    if (language) found = found.filter(inLanguage(language));
    return {
      kind: "metadata", found: found.length,
      resources: found.slice(0, limit).map((book) => ({ ...card(book), type: book.type, languages: languagesOf(book).join(" "), opensBy: [...(book.opensAt.passage ? ["passage"] : []), ...(book.opensAt.page ? ["page"] : []), ...(book.opensAt.headword.length ? ["headword"] : [])] })),
      ...(found.length > limit ? { more: `Only the first ${limit}, those the owner uses most. Ask more exactly, or raise the limit.` } : {}),
    };
  }

  async search({ query, resource, type, limit = FOUND }: SearchRequest): Promise<object> {
    const named = resource ? pickBook(resource, this.readable()) : null;
    const scoped = named ? [named] : type ? this.books({}) : null;
    const books = scoped && type ? scoped.filter(ofType(type)) : scoped;
    const allowed = books && new Set(books.map((book) => book.resourceId));
    if (allowed && !allowed.size) throw new Stop("not_owned", named ? `“${named.title}” is not a book of the type “${type}”.` : `The library has no books of the type “${type}”.`);
    const settings = this.settings();
    this.room(settings);
    const list = await this.listed(query, allowed ? FILTERED_SCREENS : Math.min(SCREENS, Math.ceil(limit / PER_SCREEN)));
    // Books can have the same title. Then the result can be from this one.
    const fitting = list.results.filter((result) => !allowed || (result.resourceId !== null ? [result.resourceId] : result.candidates).some((id) => allowed.has(id)));
    const unresolved = allowed ? list.results.filter((result) => !result.resourceId && result.candidates.length !== 1).length : 0;
    const id = this.keepSearch(list.query, fitting, allowed ?? undefined), all = isWhole(list) && !unresolved;
    const room = this.room(settings), shown: { result: SearchResult; snippet: string }[] = [];
    let remaining = room;
    for (const result of fitting.slice(0, limit)) {
      if (!remaining) break;
      const { text: snippet } = cut(result.snippet.text, 0, remaining);
      shown.push({ result, snippet });
      remaining -= snippet.length;
      if (snippet.length < result.snippet.text.length) break;
    }
    const more = fitting.length - shown.length, clipped = shown.some(({ result, snippet }) => snippet.length < result.snippet.text.length);
    const limited = clipped || (more > 0 && shown.length < limit);
    await this.count(room - remaining, settings.day);
    return {
      kind: "approximate_snippets", note: "Not book text. Headings, snippets and places were recognised from the screen. They show where to read and must not be quoted. Read one with read_library and its result.",
      query: list.query, searched: list.scope, ...(named ? { onlyIn: named.title } : type ? { onlyIn: type } : {}),
      found: list.total ?? "more than Logos counts", looked: list.results.length,
      ...(allowed ? { fitting: fitting.length } : {}), ...(unresolved ? { unresolved: `${unresolved} result${unresolved === 1 ? " has" : "s have"} uncertain book identity and may fit the filter.` } : {}),
      ...(all ? (more || limited ? { partial: limited ? "The book-text limit shortened or omitted snippets. Use narrower search terms." : `${more} more ${more === 1 ? "result fits" : "results fit"}. Raise the limit to see ${more === 1 ? "it" : "them"}.` } : {}) : { partial: allowed
        ? `Only ${list.results.length} results in the reported search scope were looked through. ${more ? `${more} of those fit too and are not shown. ` : ""}${resource ? "This book" : "These books"} can have more. Do not say that this is all, or that there is nothing.`
        : `These are the first results. ${resultsLeft(list.total, shown.length)}` }),
      ...(!all && limited ? { snippetsLimited: "The book-text limit shortened or omitted snippets." } : {}),
      results: shown.map(({ result, snippet }) => ({
        result: `${id}-${result.rank}`, title: result.title, ...(result.resourceId ? {} : { bookUncertain: true }), heading: result.heading, snippet,
        ...(result.places.length ? { place: placeName(result.places[0]) } : {}), ...(result.link ? { link: result.link } : {}),
      })),
      ...(shown.length ? {} : { hint: allowed && list.results.length ? `None of the ${list.results.length} results that were looked through could be verified as from ${resource ? "this book" : "these books"}. Use rarer words, or a phrase in quotation marks.` : "Use a few key words from the books, not a question. Try other words, or fewer." }),
      ...(!allBooks(list) ? { scopeLimited: "Logos did not report an unrestricted search scope. These results cannot establish what is in the whole library." } : {}),
      ...(list.unread || !list.joined ? { incomplete: "A part of the list could not be read." } : {}), ...this.untidy(list.tidied),
    };
  }

  async read(request: ReadRequest): Promise<object> {
    const { resource, passage, page, headword, section, result, whole = false, footnotes = false, maxCharacters } = request;
    const places = [passage, page, headword, section, result].filter((part) => part !== undefined);
    if (places.length !== 1) throw new Stop("unclear_place", "Give exactly one of passage, page, headword, section or result.");
    const settings = this.settings();
    this.room(settings);
    let chosen: string | undefined, text: ReadText | ResultText;
    if (result !== undefined) text = await this.readResult(result, whole, { book: resource === undefined ? undefined : pickBook(resource, this.readable()) });
    else {
      if (!resource && !passage) throw new Stop("unclear_book", "Name the book in resource. Without one, only a Bible passage can be read.");
      const book = resource ? pickBook(resource, this.readable()) : this.usual(ofType("bible"), passage!, 1)[0];
      if (!resource) chosen = `No book was named, so this is the owner's most used Bible: ${book.title}.`;
      text = section !== undefined ? await this.readSection(book, section) : await this.readPlace(book, placeIn(book, { passage, page, headword }), whole);
    }
    const all = footnotes && text.notes.length ? `${text.text}\n\n[Footnotes]\n${text.notes.join("\n")}` : text.text;
    // Of a search result, the part around the words that were found is enough at first.
    const context = "context" in text && !whole && section === undefined && request.offset === undefined ? text.context : null;
    // Only now, because others may have read in the meantime.
    const room = this.room(settings, maxCharacters);
    const from = context === null ? Math.min(request.offset ?? text.from, all.length) : Math.max(0, all.indexOf(context));
    const piece = cut(all, from, context === null ? room : Math.min(room, context.length)), wanted = passage?.trim();
    await this.count(piece.text.length, settings.day);
    return {
      ...this.source(text), ...(chosen ? { chosen } : {}), ...(text.wider ? { askedFor: wanted, note: TOGETHER } : {}),
      text: piece.text,
      ...(from > 0 || piece.to < all.length ? { part: { from, to: piece.to, of: all.length } } : {}),
      ...(piece.to < all.length ? { next: `Call again with the same place and offset ${piece.to} for more${from > 0 && request.offset === undefined ? ", or offset 0 for the start" : ""}.` } : {}),
      ...this.missing(text),
      ...(!footnotes && text.notes.length ? { footnotesLeftOut: text.notes.length } : {}),
      ...this.doubts(text),
    };
  }

  async compare({ passage, resources, type = "bible", maxCharacters }: CompareRequest): Promise<object> {
    const settings = this.settings(), started = this.deps.now(), place: BookPlace = { kind: "bible", reference: passage.trim() };
    if (resources && resources.length > settings.comparison) throw new Stop("too_many", `One comparison can have ${settings.comparison} books. Make more than one.`);
    this.room(settings);
    const unavailable: object[] = [], books: FoundBook[] = [], owned = this.readable();
    for (const name of resources ?? []) {
      try {
        const book = pickBook(name, owned);
        placeIn(book, { passage });
        if (!books.includes(book)) books.push(book);
      } catch (error) {
        unavailable.push({ asked: name, ...refusal(error) });
      }
    }
    if (!resources?.length) books.push(...this.usual(ofType(type), passage, Math.min(COMPARED, settings.comparison)));
    const texts: ReadText[] = [], later: string[] = [];
    for (const book of books) {
      if (this.closed || this.deps.now() - started > START_WITHIN_MS) { later.push(book.title); continue; }
      try {
        texts.push(await this.readPlace(book, place, false));
      } catch (error) {
        if (error instanceof Stop && error.code === "no_time") { later.push(book.title); continue; }
        if (error instanceof Stop && error.code === "mac_locked") throw error;
        const forAll = error instanceof Stop && STOPS_ALL.includes(error.code);
        // Without any text this is a refusal, and not a comparison that found nothing.
        if (forAll && !texts.length) throw error;
        unavailable.push({ asked: book.title, ...refusal(error) });
        if (forAll) { later.push(...books.slice(books.indexOf(book) + 1).map(({ title }) => title)); break; }
      }
    }
    // Short texts leave their room to the longer ones.
    let left = this.room(settings, maxCharacters);
    const share = new Map<ReadText, number>();
    const size = (text: ReadText) => text.text.length - text.from;
    [...texts].sort((a, b) => size(a) - size(b)).forEach((text, i, sorted) => { const own = Math.min(size(text), Math.floor(left / (sorted.length - i))); share.set(text, own); left -= own; });
    const shown = texts.map((text) => ({ text, piece: cut(text.text, text.from, share.get(text)!) }));
    await this.count(shown.reduce((sum, { piece }) => sum + piece.text.length, 0), settings.day);
    return {
      kind: "source_text", passage: place.reference, ...(resources?.length ? {} : { chosen: `No books were named, so these are the ones of this type that the owner uses most.` }),
      texts: shown.map(({ text, piece }) => ({
        ...this.source(text, false), ...(text.wider ? { note: TOGETHER } : {}), text: piece.text,
        ...(text.from > 0 || piece.to < text.text.length ? { part: { from: text.from, to: piece.to, of: text.text.length } } : {}),
        ...(piece.to < text.text.length ? { next: `read_library with this id, passage ${place.reference} and offset ${piece.to}` } : {}),
        ...this.missing(text), ...(text.notes.length ? { footnotesLeftOut: text.notes.length } : {}), ...this.doubts(text),
      })),
      ...(unavailable.length ? { unavailable } : {}),
      ...(later.length ? { notYetRead: later, next: "There was no time for these. Call again with the same request: what was read is kept." } : {}),
    };
  }

  private books(query: BookQuery): FoundBook[] {
    return this.deps.books({ ...query, limit: ALL });
  }

  /** Recordings have the names of books, and no text. */
  private readable(): FoundBook[] {
    return this.books({}).filter((book) => !/^Media$|^Interactive/.test(book.type));
  }

  /** The books of a type that the owner uses most, among those that have the passage. */
  private usual(fits: (book: FoundBook) => boolean, passage: string, most: number): FoundBook[] {
    const covering = new Set(this.books({ passage }).map((book) => book.resourceId));
    const found = this.books({}).filter((book) => fits(book) && book.opensAt.passage && covering.has(book.resourceId)).slice(0, most);
    if (!found.length) throw new Stop("not_owned", `The library has no such book on ${passage}.`);
    return found;
  }

  private room({ answer, day }: LibrarySettings, wanted = answer): number {
    const left = day - this.deps.used();
    if (left <= 0) throw new Stop("daily_limit", `Today's limit of ${day} characters of book text is reached. The owner can change it with "logos-notes library limit day NUMBER".`);
    return Math.min(wanted, answer, left);
  }

  private async count(characters: number, limit: number): Promise<void> {
    // Nobody gets the answer, so nothing was given.
    const signal = this.calls.getStore()?.signal;
    if (signal?.aborted) throw new Stop("cancelled", "The client no longer waits for this.");
    if (this.deps.reader.checkSession) await this.deps.reader.checkSession();
    this.calls.getStore()?.requireAccess?.();
    await this.deps.count(characters, limit, signal);
  }

  private source(text: ReadText, kind = true): object {
    return { ...(kind ? { kind: text.kind } : {}), title: text.title, id: text.resourceId, ...(text.place ? { place: text.place } : {}), ...(text.section && text.section !== text.place ? { section: text.section } : {}), ...(text.section && text.above?.length ? { within: text.above[text.above.length - 1] } : {}), citation: text.citation, link: text.link, ...(text.linkOpens === "book" ? { linkOpens: "the book, not this place" } : {}) };
  }

  /** What of this place is not in the text. A beginning may not pass for the whole article or chapter. */
  private missing(text: ReadText): object {
    return {
      ...(text.pages.read < text.pages.total ? { unread: `Only the first ${text.pages.read} of ${text.pages.total} printed pages of this place were read. Ask for a later page or passage to go on.` } : {}),
      ...(text.cutShort ? { stopsEarly: "The section is too long to read at once, so this is only the text from the place where that part starts. It can stop before the verse that was asked for. Ask for a verse further on to continue." } : {}),
      ...(text.stopsAt ? { stopsAt: `Logos gave this chapter only up to verse ${text.stopsAt}, and in most Bibles it goes on. Ask for the verses after it, if this one has them.` } : {}),
      ...this.below(text),
    };
  }
  private below({ section, place, above, under }: ReadText): object {
    if (under === null) return { partsUnknown: "Logos did not say whether there are parts below this heading. Do not take this for the whole." };
    if (!under?.length) return {};
    const path = [...(above ?? []), section || place].map(shortName).filter(Boolean).join(PATH);
    return { onlyTheStart: `This is only the text directly under this heading. The parts below it are not in it. Read those you need by section, each as “${path}${PATH}its heading”. For the whole, read every part, and the parts that those have.`, parts: [...under.slice(0, PARTS), ...(under.length > PARTS ? [`And ${under.length - PARTS} more.`] : [])] };
  }

  private doubts(text: ReadText | ResultText): object {
    const uncertain: string[] = [];
    if (text.uncertain.length) uncertain.push(`Logos could not verify the wording, order or numbering in ${text.uncertain.length} part(s) of the preview.`);
    if ("matched" in text && !text.matched) uncertain.push("The words of the search result were not recognised in this text. Only the place says that it is this result.");
    if ("alone" in text && text.alone === false) uncertain.push("Not all headings of this book could be looked through, so another part can have the same heading. within says what this one is under.");
    return { ...(uncertain.length ? { uncertain } : {}), ...this.untidy(text.tidied) };
  }
  private untidy(tidied: boolean): object {
    return tidied ? {} : { notice: CLEANUP_NOTICE };
  }

  private readPlace(book: FoundBook, place: BookPlace, whole: boolean): Promise<ReadText> {
    return this.keep(`${book.resourceId} ${whole} ${JSON.stringify(place)}`, async () => {
      const read = () => this.deps.reader.read(book.resourceId, place, { scope: whole ? "section" : "place", beforeOpen: this.visitGuard() });
      try {
        return await this.again(read);
      } catch (error) {
        // The owner can still go there.
        throw error instanceof Stop && !(error instanceof Unclear) ? Object.assign(error, { link: linkTo(book, place) }) : error;
      }
    }) as Promise<ReadText>;
  }

  private async readResult(handle: string, whole = false, { part = false, book }: { part?: boolean; book?: FoundBook } = {}): Promise<ResultText> {
    const [, id, rank] = /^(\w+)-(\d+)$/.exec(handle.trim()) ?? [], search = this.searches.get(id), found = search?.results.find((result) => result.rank === Number(rank));
    if (!search || !found) throw new Stop("unknown_result", "This search result is no longer known. Search again, and use the result that is given then.");
    const allowed = (resourceId: string) => (!book || resourceId === book.resourceId) && (!search.allowed || search.allowed.has(resourceId));
    const wrongBook = () => new Stop("wrong_book", "This result could not be verified in the requested book or search scope. Search again, or give a page or passage of the book you want.");
    const candidates = found.resourceId ? [found.resourceId] : found.candidates;
    if ((book || search.allowed) && !candidates.some(allowed)) throw wrongBook();
    const text = await this.keep(`result ${id}-${rank} ${whole} ${part}`, () => this.deps.reader.readResult(search.query, found, { goOn: () => this.hasTime() && !this.calls.getStore()?.signal?.aborted && !this.closed, beforeOpen: this.visitGuard(), ...(whole ? { scope: "section", ...(part ? { part } : {}) } : {}) })) as ResultText;
    if (!allowed(text.resourceId)) throw wrongBook();
    return text;
  }

  /** A chapter or section by its heading, which Logos finds in all books at once. */
  private async readSection(book: FoundBook, heading: string): Promise<Section> {
    const path = heading.split(/\s+[>›]\s+/).map((part) => part.trim()).filter(Boolean);
    let tidied = true;
    const track = ({ tidied: restored }: { tidied?: boolean }) => { if (restored === false) tidied = false; };
    try {
      const text = path.length > 1 ? await this.readPart(book, path, track) : await this.readHeading(book, heading, track);
      return { ...text, tidied: tidied && text.tidied };
    } catch (error) {
      if (!tidied) this.calls.getStore()?.cleanupUnverified();
      throw error;
    }
  }

  private async readHeading(book: FoundBook, heading: string, track: (visit: { tidied?: boolean }) => void): Promise<Section> {
    const words = queryWords(heading);
    if (!/[\p{L}\p{N}]/u.test(words)) throw new Stop("unclear_place", "Give the heading of the chapter or section, or a few words of it.");
    // “Chapter 9” or “Introduction” is a heading of many books, so a search finds those of others first. The book itself knows what it calls it.
    const short = words.split(" ").length < 3;
    const numbered = /^(?:(?:chapter|part) )?\d+$/.test(inFigures(heading));
    let found = short ? null : await this.findHeading(book, words, [], track), listed: Headings = { list: [], complete: false }, only = false, resolvedHeading = "", catalogParent = "";
    if (!found?.own.length) {
      listed = await this.headingsOf(book);
      track(listed);
      const fitting = headingsLike(words, listed.list), paths = fitting.map((one) => pathOf(one, listed.list));
      // Chapters can share a heading. With the chapter in front, each has a name of its own.
      const names = new Set(fitting.map(({ title }) => title)).size === fitting.length ? fitting.map(({ title }) => title) : paths;
      if (fitting.length > 1 && new Set(names).size === names.length) throw new Unclear("several_sections", `More than one heading in “${book.title}” fits “${heading}”. Ask for one of these.${firstOf(names, CHOICES)}`, names.slice(0, CHOICES).map((section) => ({ section })));
      if (fitting.length) {
        // The list of headings can add the author of a chapter, which the page has apart.
        const title = fitting[0].title.replace(/ *\([^)]*\)$/, "") || fitting[0].title, rest = title.split(/: (.+)/)[1];
        found = await this.findHeading(book, title, [], track);
        // The book itself can print “Chapter 9” on a line of its own.
        if (!found.own.length && rest) found = await this.findHeading(book, rest, [], track);
        if (found.own.length) resolvedHeading = title;
        const selected = fitting[0];
        if (numbered && selected.level === 1) {
          catalogParent = listed.list.slice(0, listed.list.indexOf(selected)).reverse().find(({ level }) => level === 0)?.title ?? "";
        }
        only = listed.complete && fitting.length === 1 && (selected.level === 0 || Boolean(catalogParent));
      }
      // A bare heading needs the broad search. A query narrowed by words in the
      // book title can hide another section with the same heading.
      if (!found?.own.length) found = await this.findHeading(book, words, [], track);
    }
    const { list, own } = found!, id = this.keepSearch(list.query, own, new Set([book.resourceId]));
    // An exhaustive lookup of a longer catalogue title cannot rule out other
    // titles that match the original request, especially a chapter number.
    const originalComplete = isWhole(list) && inFigures(searchedFor(list)) === inFigures(words);
    const choice = (results: SearchResult[]) => results.sort((a, b) => pageOf(a) - pageOf(b)).slice(0, 2 * CHOICES).map((result) => ({ result: `${id}-${result.rank}`, heading: result.heading, ...(result.places.length ? { place: placeName(result.places[0]) } : {}) }));
    if (!own.length && listed.list.length) throw new Unclear("no_section", `“${book.title}” has no heading “${heading}” that can be opened. Its highest headings are in choices. Ask for one of them, or give a page.${listed.complete ? "" : " There was no time to list all of them."}${firstOf(highest(listed.list), PARTS)}`, highest(listed.list).slice(0, PARTS).map(({ title }) => ({ section: title })));
    if (!own.length) throw new Stop("no_section", `${originalComplete ? "No" : "Among the results that Logos lists first, no"} heading in “${book.title}” has “${words}”. Give the exact words of the heading, or use search_library with this resource, or a page.`);
    const exact = own.filter((result) => isHeading(result.heading, searchedFor(list))), fitting = exact.length ? exact : own;
    if (fitting.length > 1) throw new Unclear("several_sections", `More than one heading in “${book.title}” has “${words}”. Read one of these with its result.${originalComplete ? "" : " There can be more: not all of its headings could be looked through."}${firstOf(fitting, 2 * CHOICES)}`, choice(fitting));
    if (!only && !originalComplete) throw new Unclear("several_sections", `One possible heading was found in “${book.title}”, but the list was incomplete. Give its chapter and section as a path, or select a verified page from choices.`, choice(fitting));
    const [result] = fitting;
    if (!headingsLike(words, [{ title: result.heading, level: 0 }]).length && !isHeading(result.heading, searchedFor(list))) {
      throw new Stop("no_section", `Logos did not find a heading that can be verified as “${heading}”. Give its exact heading or page.`);
    }
    const text = await this.readResult(`${id}-${result.rank}`, true);
    const opened = text.section || text.text.split("\n")[0];
    const matchesAsked = sameSectionHeading(opened, heading);
    const matchesResult = sameSectionHeading(opened, result.heading) &&
      ` ${inFigures(result.heading)} `.includes(` ${inFigures(heading)} `);
    const matchesCatalog = Boolean(resolvedHeading && (sameSectionHeading(opened, resolvedHeading) ||
      (sameSectionHeading(opened, searchedFor(list)) && sameSectionHeading(opened, result.heading) && resolvedHeading.split(": ").some((part) => sameSectionHeading(opened, part)))));
    const verifiedHeading = matchesAsked || matchesResult || matchesCatalog;
    const above = text.above ?? [];
    const chapterInPath = above.length > 0 && isAbove(heading, above[above.length - 1]);
    const parent = above.at(chapterInPath ? -2 : -1);
    const parentVerified = !catalogParent || originalComplete || (parent !== undefined && isAbove(catalogParent, parent));
    if ((numbered && ![opened, ...(text.above ?? [])].some((title) => isAbove(heading, title))) || !verifiedHeading || !parentVerified) {
      throw new Stop("wrong_place", `Logos did not open the verified heading for “${heading}”. Give the exact heading or page.`);
    }
    return { ...text, alone: true };
  }

  /** A part under a chapter or article. Other chapters can have the same heading, so what counts is what the book itself says that the part is under. */
  private async readPart(book: FoundBook, path: string[], track: (visit: { tidied?: boolean }) => void): Promise<Section> {
    const name = path[path.length - 1], parents = path.slice(0, -1), parent = parents[parents.length - 1];
    let found = await this.findHeading(book, name, [...telling(book.title), ...(/\d|^(?:chapter|part) /i.test(parent) ? [] : telling(parent))], track);
    if (!found.own.length) found = await this.findHeading(book, name, [], track);
    const { list, own } = found, fitting = own.filter((result) => isHeading(result.heading, name));
    const id = this.keepSearch(list.query, fitting, new Set([book.resourceId])), from = fitting.length > 1 ? await this.startOf(book, parent, track) : 0;
    const after = (result: SearchResult) => (pageOf(result) >= from ? 0 : 1);
    fitting.sort((a, b) => after(a) - after(b) || pageOf(a) - pageOf(b));
    const matched: ResultText[] = [];
    let checked = 0;
    for (const result of fitting.slice(0, TRIES)) {
      // Preserve a proved match if another visit is unlikely to finish before
      // the deadline. The response still discloses incomplete disambiguation.
      const call = this.calls.getStore();
      if (matched.length && call && call.until - this.deps.now() < CHECK_ANOTHER_PART_MS) break;
      const text = await this.readResult(`${id}-${result.rank}`, true, { part: true }).catch((error) => {
        if (!(error instanceof Stop) || !["wrong_book", "wrong_place"].includes(error.code)) throw error;
        return null;
      });
      if (!text) continue;
      track(text);
      if (text.resourceId !== book.resourceId || !text.above || !sameSectionHeading(text.section || text.text.split("\n")[0], name)) continue;
      checked++;
      if (!areAbove(parents, text.above)) continue;
      matched.push(text);
    }
    if (matched.length > 1) throw new Unclear("several_sections", `Several parts match “${path.join(PATH)}”. Give a page to select one.`, matched.map(({ place }) => ({ place })));
    if (matched.length) return { ...matched[0], alone: /^heading:(?:"[^"]+"|[^\s]+)$/.test(list.query) && checked === fitting.length && isWhole(list) };
    throw new Unclear("no_section", `No part “${name}” was found that is certainly under “${parents.join(PATH)}” in “${book.title}”. ${fitting.length ? `Parts with this heading are in choices. Read one with its result, and see in within what it is under.${firstOf(fitting, 2 * CHOICES)}` : "Use a heading as it is given in parts, or a page."}`, fitting.slice(0, 2 * CHOICES).map((result) => ({ result: `${id}-${result.rank}`, heading: result.heading, ...(result.places.length ? { place: placeName(result.places[0]) } : {}) })));
  }

  /** The page where a chapter starts, or 0 when that is not known. */
  private async startOf(book: FoundBook, heading: string, track: (visit: { tidied?: boolean }) => void): Promise<number> {
    const headings = await this.headingsOf(book);
    track(headings);
    const [title = heading] = headingsLike(heading, headings.list).map((one) => one.title.replace(/ *\([^)]*\)$/, "") || one.title);
    // The book itself can print “Chapter 9” on a line of its own.
    for (const name of [title, title.split(/: (.+)/)[1]]) {
      const page = name ? pageOf((await this.findHeading(book, name, [], track)).own[0] ?? { places: [] }) : 0;
      if (page) return page;
    }
    return 0;
  }

  /** @param near - Words of which one has to be close by. They bring the results of this book to the front. */
  private async findHeading(book: FoundBook, heading: string, near: string[], track: (visit: { tidied?: boolean }) => void): Promise<{ list: LibrarySearch; own: SearchResult[] }> {
    const words = [...new Set(near)], label = queryWords(heading);
    // Logos stores a quoted single word as an unquoted operand. Send that form
    // directly so the exact query can be verified in both the panel and history.
    const operand = /^[\p{L}\p{N}]+$/u.test(label) && !/^(?:AND|OR|NOT)$/i.test(label) ? label : `"${label}"`;
    const list = await this.listed(`heading:${operand}${words.length ? ` AND ${words.length > 1 ? `(${words.join(" OR ")})` : words[0]}` : ""}`, FILTERED_SCREENS);
    track(list);
    return { list, own: list.results.filter((result) => (result.resourceId !== null ? result.resourceId === book.resourceId : result.candidates.includes(book.resourceId))) };
  }

  /** A search. The same one soon after gets the same list, so that a request that ran out of time goes on where it was. */
  private listed(query: string, screens: number): Promise<LibrarySearch> {
    const key = `${screens} ${query}`, kept = this.lists.get(key);
    if (kept && this.deps.now() - kept.at < LIST_KEPT_MS) return this.shared(kept.list, () => this.listed(query, screens));
    const list = this.work(() => this.deps.reader.search(query, { screens, beforeOpen: this.visitGuard() }));
    this.lists.delete(key);
    this.lists.set(key, { at: this.deps.now(), list });
    trim(this.lists, KEPT_SEARCHES);
    list.catch(() => this.lists.delete(key));
    return list;
  }

  /** Now and then Logos does not answer in the background. Once more, in the same way, is enough. */
  private again<T>(read: () => Promise<T>): Promise<T> {
    return read().catch((error) => { if (this.closed || !this.hasTime() || !(error instanceof Stop) || error.code !== "not_read") throw error; return read(); });
  }

  /** Empty when Logos does not list them. The section can still be found by a search. */
  private async headingsOf(book: FoundBook): Promise<Headings> {
    const kept = this.headings.get(book.resourceId);
    if (kept) return kept;
    try {
      const list = await this.work(() => this.again(() => this.deps.reader.headings(book.resourceId, this.visitGuard())));
      if (list.complete) this.headings.set(book.resourceId, { ...list, tidied: true });
      trim(this.headings, KEPT_TEXTS);
      return list;
    } catch (error) {
      if (error instanceof Stop && ["not_read", "wrong_book"].includes(error.code)) return { list: [], complete: false };
      throw error;
    }
  }

  private keepSearch(query: string, results: SearchResult[], allowed?: ReadonlySet<string>): string {
    // The same list keeps its name, so that a text that was read from it is found again.
    for (const [id, kept] of this.searches) {
      if (kept.query === query && kept.results.length === results.length && kept.results.every((result, i) => result === results[i]) && kept.allowed?.size === allowed?.size && (!allowed || [...allowed].every((id) => kept.allowed?.has(id)))) return id;
    }
    const id = randomBytes(3).toString("hex");
    this.searches.set(id, { query, results, allowed });
    trim(this.searches, KEPT_SEARCHES);
    return id;
  }

  /** Reads once. The same question soon after, or at the same time, gets the same text. It is kept in memory only. */
  private keep(key: string, read: () => Promise<ReadText | ResultText>): Promise<ReadText | ResultText> {
    const kept = this.texts.get(key);
    if (kept) return this.shared(kept, () => this.keep(key, read));
    const text = this.work(read);
    this.texts.set(key, text);
    trim(this.texts, KEPT_TEXTS);
    // What Logos did not say this time, it can say the next.
    text.then((read) => { if (read.under === null) this.texts.delete(key); }, () => this.texts.delete(key));
    return text;
  }

  /** What another request started can end with that request. This one then starts it for itself. */
  private shared<T>(kept: Promise<T>, again: () => Promise<T>): Promise<T> {
    const call = this.calls.getStore();
    return this.waitFor(kept, call).catch((error) => {
      if (error instanceof Stop && ["cancelled", "no_time"].includes(error.code) && !call?.signal?.aborted && this.hasTime(call)) return again();
      throw error;
    });
  }

  private hasTime(call = this.calls.getStore()): boolean {
    return !call || this.deps.now() <= call.until;
  }

  private visitGuard(): VisitGuard {
    const call = this.calls.getStore();
    return Object.assign(() => this.checkCanOpen(call), call);
  }

  private checkCanOpen(call = this.calls.getStore()): void {
    call?.requireAccess?.();
    if (this.closed) throw new Stop("closing", "This server is ending.");
    if (call?.signal?.aborted) throw new Stop("cancelled", "The client no longer waits for this.");
    if (!this.hasTime(call)) throw new Stop("no_time", "There was no time left for this in one answer. Ask again with the same request: what was read and found so far is kept.");
  }

  private async waitFor<T>(work: Promise<T>, call?: Call): Promise<T> {
    if (!call) return work;
    this.checkCanOpen(call);
    let timer: ReturnType<typeof setTimeout> | undefined, abort = () => {};
    try {
      const result = await Promise.race([work, new Promise<never>((_, reject) => {
        abort = () => reject(new Stop("cancelled", "The client no longer waits for this."));
        call.signal?.addEventListener("abort", abort, { once: true });
        timer = setTimeout(() => reject(new Stop("no_time", "The request ran out of time waiting for Logos. Ask again once the current read finishes.")), Math.max(0, call.until - this.deps.now()));
      })]);
      this.checkCanOpen(call);
      return result;
    } finally {
      clearTimeout(timer);
      call.signal?.removeEventListener("abort", abort);
    }
  }

  /** One after the other, because Logos shows one place at a time. */
  private work<T>(start: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Stop("closing", "This server is ending."));
    if (this.working.size >= AT_ONCE) return Promise.reject(new Stop("busy", `Logos shows one place at a time, and ${AT_ONCE} are already waiting. Ask for this one again when those have come.`));
    this.warm();
    const call = this.calls.getStore(), before = this.last;
    const work = (async () => {
      await this.waitFor(before, call);
      this.checkCanOpen(call);
      return start();
    })();
    this.last = before.then(() => work.catch(() => {}));
    this.working.add(work);
    const done = () => void this.working.delete(work);
    work.then(done, done);
    return work;
  }
}

function trim(map: Map<string, unknown>, most: number): void {
  for (const key of map.keys()) if (map.size > most) map.delete(key); else return;
}

function linkTo(book: FoundBook, place: BookPlace): string | undefined {
  try {
    return bookLink(book.resourceId, place);
  } catch {
    return undefined;
  }
}

/** The place in the way that this book is indexed, or the reason that it cannot be opened so. */
function placeIn({ title, opensAt }: FoundBook, { passage, page, headword }: { passage?: string; page?: string; headword?: string }): BookPlace {
  const ways = [...(opensAt.passage ? ["passage"] : []), ...(opensAt.page ? ["page"] : []), ...(opensAt.headword.length ? ["headword"] : [])];
  const refuse = (what: string) => new Stop("no_such_index", `“${title}” cannot be opened by ${what}. ${ways.length ? `It can by ${ways.join(" or ")}, by` : "Use"} section, or by a result of search_library.`);
  if (passage !== undefined) {
    if (!opensAt.passage) throw refuse("passage");
    const place = { kind: "bible" as const, reference: passage.trim() };
    try {
      bookLink("x", place);
    } catch {
      throw new Stop("bad_passage", `“${passage}” is not understood as a Bible passage. Write it like Romans 8:28-30 or Psalm 23.`);
    }
    return place;
  }
  if (page !== undefined) {
    if (!opensAt.page) throw refuse("page");
    return { kind: "page", page: page.trim().replace(/^(p|pp|page)\.? ?(?=[\divxlc])/i, "") };
  }
  if (!opensAt.headword.length) throw refuse("headword");
  return { kind: "headword", headword: headword!.trim() };
}

/** Why something was not done, as assistants see it. */
export function refusal(error: unknown): { reason: string; message: string; choices?: object[]; link?: string } {
  // What went wrong inside is not for an assistant, and can name folders on this Mac.
  if (!(error instanceof Stop)) return { reason: "error", message: "The library could not be read, because of a fault in this program. A smaller or other request may work." };
  const { link } = error as { link?: string };
  return { reason: error.code, message: error.message.replaceAll(homedir(), "~"), ...(error instanceof Unclear && error.choices.length ? { choices: error.choices } : {}), ...(link ? { link } : {}) };
}

/** The library on this Mac. */
export function createLibrary(dir: string): Library {
  return new Library({
    reader: createReader(dir), books: findBooks, now: Date.now,
    settings: () => readLibrarySettings(dir), used: () => usedToday(dir), count: (characters, limit, signal) => countUse(dir, characters, Math.min(limit, readLibrarySettings(dir).day), Date.now, signal),
  });
}
