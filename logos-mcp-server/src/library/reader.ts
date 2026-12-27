import { AsyncLocalStorage } from "async_hooks";
import { spawn } from "child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { typeLabel } from "../services/catalog-reader.js";
import { buildSearchUrl, SEARCH_HISTORY_KIND } from "../services/logos-urls.js";
import { snapshotHistory, waitForHistoryVisit } from "../services/study-data.js";
import type { HistoryTarget, ParsedReference } from "../types.js";
import { withUiLock } from "../utils/ui-lock.js";
import { acquireLock, READING_LOCK } from "../writer/journal.js";
import { buildSwift } from "../writer/swift-build.js";
import { readSettings } from "../writer/settings.js";
import { Stop } from "../writer/types.js";
import { findBooks } from "./books.js";
import { bookLink, citesBook, citesOther, comesNext, coversPlace, isPlace, mayBeBook, parseShown, sameTitle, shownPlace, stopsEarly, tellsApart, type BookPlace } from "./places.js";
import { OWNER_SOURCE, READER_SOURCE } from "./reader-helper.js";
import { around, findSnippet, likeness, parseResults, type ResultList, type SearchResult, type SeenLine } from "./results.js";
import { SEARCH_SOURCE } from "./search-helper.js";
import { assemble, gaps, type PageText, type Sheet } from "./text.js";

export type HelperReply = { outcome: string; detail: string } & Record<string, unknown>;
export type Helper = (command: string, request?: Record<string, string>) => Promise<HelperReply>;

export interface LibraryBook { title: string; type: string; authors: string; headword?: boolean }

export interface ReaderDeps {
  /** The writer's folder, whose lock is shared with changes to notes. */
  dir: string;
  helper: Helper;
  /** The helper that reads the list of search results. */
  searcher: Helper;
  /** Starts watching Logos's history, and resolves to whether the book was opened at a new place, or "there" when Logos was at that place already. Later looks do not wait. */
  watch: (target: HistoryTarget) => (later?: boolean) => Promise<boolean | "there">;
  /** The books the owner has, by resource ID. */
  library: () => Map<string, LibraryBook>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  observeOwner?: () => Promise<OwnerMonitor>;
}

interface OwnerMonitor { marker: string; active: () => boolean; close: () => Promise<void> }
export type VisitGuard = (() => void) & { until?: number; signal?: AbortSignal; cleanupUnverified?: () => void };

export interface ReadOptions {
  /** The place itself, or the whole section that it is in. */
  scope?: "place" | "section";
  /** How many printed pages to read at most. */
  pages?: number;
  beforeOpen?: VisitGuard;
}

export interface ReadText extends PageText {
  /** The text of the book itself, letter for letter. */
  kind: "source_text";
  resourceId: string;
  title: string;
  /** The place as Logos names it, or the heading in the text when it has no name. Empty when there is neither. */
  place: string;
  /** The book treats the passage that was asked for as a part of a longer one, which is the place. */
  wider: boolean;
  /** The heading of the section that the text is, or starts in. Empty when a place alone was read, or Logos did not name it. */
  section: string;
  /** The headings that this section is under, the highest first. Null when Logos did not say. */
  above: string[] | null;
  /** The headings directly under that section. Their text is not in this one. Null when it is not known whether there are any. */
  under: string[] | null;
  /** Where in the text the place that was asked for starts. */
  from: number;
  /** The verse where the text stops, when a whole chapter was asked for and it seems to go on. */
  stopsAt: number | null;
  /** Only a part of the section, because the whole one was too long to come to the passage. */
  cutShort?: boolean;
  /** What proves that the text is from this book. */
  identifiedBy: "citation" | "history";
  /** Printed pages: how many were read, and how many the place has. */
  pages: { read: number; total: number };
  link: string;
  /** Whether the link goes to this place, or only to the book. */
  linkOpens: "place" | "book";
  /** False when Logos could not be left exactly as it was, for example because the owner came to it. */
  tidied: boolean;
}

/** A heading of a book. Level 0 is the highest. */
export interface Heading { title: string; level: number }
export interface Headings { list: Heading[]; /** False when there was no time for all of them. */ complete: boolean; tidied?: boolean }

export interface LibrarySearch extends ResultList {
  query: string;
  /** Which books, text and passages Logos searched, as its own search panel says. */
  scope: string[];
  link: string;
  tidied: boolean;
}

export interface ResultText extends ReadText {
  /** The part of the text around the words that were found. */
  context: string;
  /** False when the words of the result were not recognised in the text. Then only the place says that this is it. */
  matched: boolean;
}

/** Where Logos stood before something was opened, and what was opened. */
interface Left { tabs: string; away: string; mine: string; moved: boolean; there: boolean; look: () => Promise<boolean> }
/** A tab of the reader's that may still be open. */
interface OpenTab { tabs: string; mine: string; away: string; at: number }

/** Logos adds marks for the direction of the text, which nobody sees. */
const unmarked = (text: unknown) => String(text ?? "").replace(/[\u200e\u200f\u202a-\u202e]/g, "").trim();
/** What the list of sections said. */
function contentsOf(read: HelperReply): { section: string; above: string[] | null; under: string[] | null } {
  const list = (value: unknown) => (Array.isArray(value) ? value.map(unmarked).filter(Boolean) : null);
  return { section: unmarked(read.section), above: list(read.above), under: list(read.under) };
}

/** Something that passes: the owner is in Logos, or on another desktop. */
const isObstacle = (error: unknown) => error instanceof Stop && ["in_use", "other_desktop", "mac_locked", "owner_input"].includes(error.code);

/** Treat punctuation and an optional printed list number as presentation only. */
function sameHeading(a: string, b: string): boolean {
  const normalize = (heading: string) => heading.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";
  const first = normalize(a), second = normalize(b);
  if (!first || !second) return false;
  if (first === second) return true;
  const numbered = /^\d+\.\s+(.+)$/;
  const left = numbered.exec(a), right = numbered.exec(b);
  return Boolean(left) !== Boolean(right) && normalize(left?.[1] ?? a) === normalize(right?.[1] ?? b);
}

const LOCK_WAIT_SECONDS = 10;
/** How long the owner may be in Logos before a read gives up. */
const OWNER_WAIT_MS = 10_000;
/** After this, a tab at the remembered place is more likely the owner's. */
const HISTORY_WAIT_MS = 2500;
/** A book needs a moment after it opens before it answers keys. */
const SETTLE_MS = 500;
const MOST_PAGES = 25;
const SCREENS = 2;
const MOST_SCREENS = 10;
/** A result is somewhere in its section, which can be long. */
const SECTION_PAGES = 10;
const CONTEXT = 4000;
const isBible = (type: string) => /^(?:Interlinear )?Bible$/.test(typeLabel(type));

/**
 * Reads the owner's books in the background. It works on one place at a time,
 * never reads a book it was not asked for, and leaves Logos as it found it.
 */
export class LibraryReader {
  /** When macOS is ready to recognise text. */
  private readonly visitContext = new AsyncLocalStorage<{ owner?: OwnerMonitor; guard?: VisitGuard; cancelled?: string }>();
  private ready: Promise<unknown> | null = null;
  constructor(private readonly deps: ReaderDeps) {}

  async checkSession(): Promise<void> {
    await this.step("session");
  }

  /**
   * The text of a book at a place.
   *
   * @throws Stop when the text cannot be read, or is not certainly from this book and place.
   */
  read(resourceId: string, place: BookPlace, options: ReadOptions = {}): Promise<ReadText> {
    const book = this.deps.library().get(resourceId);
    if (!book) throw new Stop("unknown_book", "This book is not in the Logos library.");
    const link = bookLink(resourceId, place);
    return this.exclusively(() => this.readNow(resourceId, book, place, link, options));
  }

  /**
   * The headings of a book as its own list of sections has them, two levels deep.
   *
   * @throws Stop when the list cannot be read, or another book may have opened.
   */
  headings(resourceId: string, beforeOpen?: VisitGuard): Promise<Headings> {
    const book = this.deps.library().get(resourceId);
    if (!book) throw new Stop("unknown_book", "This book is not in the Logos library.");
    return this.exclusively(async () => {
      const { value, tidied } = await this.visit(`logosres:${encodeURIComponent(resourceId)}`, [{ kind: "resource", resourceId }], async (left) => {
        beforeOpen?.();
        // The list does not name its book. The history does, or else the citation under the text does. A book that was open already has no new line in the history.
        if (!left.moved && !this.identify(this.assembled(await this.step("read", { scope: "section", pages: "1" }), { bible: false }), resourceId, this.deps.library(), left)) throw new Stop("wrong_book", `The headings that Logos showed are not certainly from “${book.title}”.`);
        return this.step("headings");
      }, beforeOpen);
      return { list: (value.headings as Heading[]).map(({ title, level }) => ({ title: unmarked(title), level })).filter(({ title }) => title), complete: value.complete === true, tidied };
    });
  }

  /**
   * Searches all books of the owner, with the search of Logos itself.
   *
   * @param options.screens - How much of the list to read. One screen has about 6 results.
   * @throws Stop when the list cannot be read.
   */
  search(query: string, options: { screens?: number; beforeOpen?: VisitGuard } = {}): Promise<LibrarySearch> {
    const wanted = plainQuery(query), screens = Math.max(1, Math.min(options.screens ?? SCREENS, MOST_SCREENS));
    return this.prepared(async () => {
      const books = new Map([...this.deps.library()].map(([id, { title }]) => [id, title]));
      return this.exclusively(async () => {
        const link = buildSearchUrl(wanted, "books");
        const { value: list, tidied } = await this.visit(link, [searchTarget(wanted)], (left) => {
          options.beforeOpen?.();
          return this.list("results", { query: wanted, pages: String(screens), ...(left.moved && left.mine ? { historyConfirmed: "yes" } : {}) });
        }, options.beforeOpen);
        // Such a search can put text made by AI above the results. Nothing of that may pass for the owner's books.
        if (/smart/i.test(String(list.mode))) throw new Stop("smart_search", "The search panel of Logos is set to Smart. Set it to Precise, next to the search field, and try again.");
        if (!/precise/i.test(String(list.mode))) throw new Stop("search_mode_unknown", "The search mode could not be verified as Precise.");
        return { query: wanted, scope: list.scope as string[], link, ...parseResults(list.pages as SeenLine[][], books, list.endVerified === true), tidied };
      });
    });
  }

  /**
   * The source text at a search result. The words in the list are only recognised from the screen, so they are never given as the text.
   *
   * @param query - The search that gave the result.
   * @throws Stop when the text cannot be read, or is not certainly from this book.
   */
  async readResult(query: string, result: SearchResult, options: { scope?: "section"; /** A part below a chapter. It starts halfway a page, so the page itself does not lead to it. */ part?: boolean; /** Asked before each further visit to Logos. */ goOn?: () => boolean; beforeOpen?: VisitGuard } = {}): Promise<ResultText> {
    const wanted = plainQuery(query), { goOn = () => true } = options, late = () => new Stop("no_time", "There was no time left to look further for this result. Ask again with the same result, or read its page.");
    let visited = false, tidied = true;
    if (result.resourceId && !options.part) {
      // In a Bible, the passage says more than the page.
      const passageFirst = isBible(this.deps.library().get(result.resourceId)?.type ?? "");
      const places = passageFirst ? [...result.places].sort((a, b) => Number(b.kind === "bible") - Number(a.kind === "bible")) : result.places;
      for (const [i, place] of places.slice(0, 2).entries()) {
        if (i) {
          options.beforeOpen?.();
          if (!goOn()) throw late();
        }
        try {
          visited = true;
          const text = await this.read(result.resourceId, place, { pages: options.scope ? MOST_PAGES : SECTION_PAGES, scope: options.scope, beforeOpen: options.beforeOpen }), at = findSnippet(text.text, result.snippet.text);
          tidied &&= text.tidied;
          // A page can start in the section before the one that was found.
          if (options.scope && !sameHeading(text.section, result.heading)) continue;
          if (at !== null) return { ...text, context: around(text.text, at, CONTEXT), matched: true, tidied };
        } catch (error) {
          if (!(error instanceof Stop) || !["wrong_place", "wrong_text", "not_read"].includes(error.code)) throw error;
        }
      }
    }
    // Logos knows exactly where a result is, also when the list does not name the place.
    options.beforeOpen?.();
    if (visited && !goOn()) throw late();
    const text = await this.prepared(() => this.exclusively(() => this.follow(wanted, result, options.scope ? MOST_PAGES : SECTION_PAGES, options.beforeOpen))), at = findSnippet(text.text, result.snippet.text);
    if (options.scope && !sameHeading(text.section || text.text.split("\n")[0], result.heading)) {
      throw new Stop("wrong_place", "Logos did not open the verified section of this search result.");
    }
    if (at === null) throw new Stop("wrong_place", "The words of this search result could not be verified in the opened text. Give the exact page, passage or headword if you know it.");
    return { ...text, context: around(text.text, at, CONTEXT), matched: true, tidied: tidied && text.tidied };
  }

  /** Opens a result from the list, and reads the section that it is in. */
  private async follow(query: string, result: SearchResult, pages: number, beforeOpen?: VisitGuard): Promise<ReadText> {
    const library = this.deps.library(), books = result.candidates.filter((id) => library.has(id));
    if (!books.length) throw new Stop("unknown_book", `“${result.title}” is not certainly one of the books in the Logos library.`);
    const { screen, from, to, line } = result.at, link = buildSearchUrl(query, "books");
    const { value, tidied } = await this.visit(link, [searchTarget(query)], async (search) => {
      const watches = books.map((resourceId) => this.deps.watch({ kind: "resource", resourceId }));
      beforeOpen?.();
      const chosen = await this.list("choose", { query, pages: String(screen + 1), from: String(from), to: String(to), line, heading: result.heading, ...(search.moved && search.mine ? { historyConfirmed: "yes" } : {}) });
      return this.within({ tabs: String(chosen.tabs), away: "", mine: "" }, async (later) => {
        const arrived = await Promise.all(watches.map((watch) => watch(later)));
        return { opened: books.filter((_, i) => arrived[i] === true), ...stateOf(arrived) };
      }, async (left, opened) => { beforeOpen?.(); return { left, opened, read: await this.step("read", { scope: "section", contents: "yes", pages: String(pages) }) }; });
    }, beforeOpen);
    const { left, opened, read } = value.value;
    if (opened.length !== 1) throw new Stop("wrong_book", `Logos did not say which book it opened for “${result.title}”.`);
    const book = library.get(opened[0])!, named = result.places.find((place) => place.kind === "bible") ?? result.places[0];
    const found = this.assembled(read, { bible: isBible(book.type), within: verseIn(named) });
    const identifiedBy = this.identify(found, opened[0], library, left);
    if (!identifiedBy) throw new Stop("wrong_book", `The text that Logos showed is not certainly from “${book.title}”.`);
    if (!found.citation.trim()) throw new Stop("no_citation", "Logos did not supply a citation for this text.");
    const [heading] = found.text.split("\n"), shown = String(read.place), location = shownPlace(shown);
    const given = location?.kind !== "headword" || (book.headword && !/^(?:pages?|vol(?:ume)?\.?|p\.)\s/i.test(shown)) ? location : null;
    // At a chapter boundary, the verse's own printed number and text can prove a more precise Bible link than the field.
    const at = given?.kind === "bible" ? result.places.find((place) => {
      if (place.kind !== "bible" || !comesNext(given, place, found.verses)) return false;
      const { chapter, verse = 1 } = parseShown(place.reference);
      return found.verses.some((line) => line.chapter === chapter && line.verse <= verse && verse <= (line.to ?? line.verse) && findSnippet(line.text, result.snippet.text) !== null);
    }) : undefined;
    const goal = at ?? given;
    const place = at?.kind === "bible" ? at.reference : shown || (likeness(heading, result.heading) > 0.6 ? heading : "");
    return { kind: "source_text", resourceId: opened[0], title: book.title, place, wider: false, ...contentsOf(read), from: 0, stopsAt: null, ...found, identifiedBy, pages: { read: (read.sheets as Sheet[]).length, total: Number(read.pages) }, link: goal ? bookLink(opened[0], goal) : `logosres:${encodeURIComponent(opened[0])}`, linkOpens: goal ? "place" : "book", tidied: tidied && value.tidied };
  }

  /** One thing at a time, and never during a change to notes. */
  private exclusively<T>(work: () => Promise<T>, wait = LOCK_WAIT_SECONDS): Promise<T> {
    return withUiLock(async () => {
      // This one first, so that a change to notes knows it has seconds to wait and not minutes.
      const reading = await acquireLock(this.deps.dir, wait, READING_LOCK);
      if (!reading) throw new Stop("busy", "Another book is being read. Try again in a moment.");
      try {
        const release = await acquireLock(this.deps.dir, wait);
        if (!release) throw new Stop("busy", "A change to Logos notes is waiting or running. Try again when it has finished.");
        try {
          return await work();
        } finally {
          await release();
        }
      } finally {
        await reading();
      }
    });
  }

  /** Lets macOS get ready to recognise text, which can take long once. It does nothing in Logos. */
  async prepare(): Promise<void> {
    this.ready ??= this.list("prepare");
    try {
      await this.ready;
    } catch (error) {
      this.ready = null;
      throw error;
    }
  }
  /** Before anything is open in Logos. */
  private async prepared<T>(work: () => Promise<T>): Promise<T> {
    await this.prepare();
    return work();
  }

  /** Opens a link, works in what it opened, and leaves Logos as it was. */
  private async visit<T>(link: string, targets: HistoryTarget[], work: (left: Left) => Promise<T>, beforeOpen?: VisitGuard): Promise<{ value: T; tidied: boolean }> {
    const owner = await this.deps.observeOwner?.();
    const cancelDir = beforeOpen?.signal && owner ? mkdtempSync(join(tmpdir(), "logos-library-call-")) : undefined;
    const cancelled = cancelDir ? join(cancelDir, "cancelled") : undefined;
    const abort = () => { if (cancelled) writeFileSync(cancelled, "", { mode: 0o600 }); };
    beforeOpen?.signal?.addEventListener("abort", abort, { once: true });
    if (beforeOpen?.signal?.aborted) abort();
    try {
      return await this.visitContext.run({ owner, guard: beforeOpen, cancelled }, async () => {
        const { arrived, tabs, away, settled } = await this.patiently(async () => {
          beforeOpen?.();
          // Saved geometry cannot tell an abandoned tab from a replacement in the same slot.
          const settled = !this.remembered().length;
          const arrived = targets.map((target) => this.deps.watch(target));
          const { tabs, away } = await this.step("open", { link });
          if (!settled) this.remember([]);
          return { arrived, settled, tabs, away };
        });
        const { value, tidied } = await this.within({ tabs: String(tabs), away: String(away), mine: "" }, async (later) => ({ opened: null, ...stateOf(await Promise.all(arrived.map((watch) => watch(later)))) }), work);
        if (!settled) beforeOpen?.cleanupUnverified?.();
        return { value, tidied: tidied && settled };
      });
    } finally {
      beforeOpen?.signal?.removeEventListener("abort", abort);
      if (cancelDir) rmSync(cancelDir, { recursive: true, force: true });
      await owner?.close();
    }
  }

  /** Works in a tab that was just opened, and puts Logos back afterwards, whatever happened. */
  private async within<T, O>(start: Pick<Left, "tabs" | "away" | "mine">, arrived: (later?: boolean) => Promise<{ opened: O; moved: boolean; there: boolean }>, work: (left: Left, opened: O) => Promise<T>): Promise<{ value: T; tidied: boolean }> {
    let tidied = false, interrupted = false;
    const left: Left = { ...start, moved: false, there: false, look: async () => (await arrived(true)).moved };
    const value = await (async () => {
      try {
        const { opened, moved, there } = await arrived();
        Object.assign(left, { moved, there });
        await this.deps.sleep(SETTLE_MS);
        const tab = await this.step("tab", { tabs: left.tabs });
        // A new tab while the owner is there may be theirs, unless the history says that the book opened.
        if (left.moved || !tab.ownerThere) left.mine = String(tab.mine);
        // On disk so a later server can report that the owner may need to check Logos.
        // A book from the search has a second tab, which has to close before the first.
        if (left.mine) this.remember([{ tabs: left.tabs, mine: left.mine, away: left.away, at: this.deps.now() }, ...this.remembered()]);
        return await work(left, opened);
      } catch (error) {
        interrupted = isObstacle(error);
        throw error;
      } finally {
        try {
          tidied = !interrupted && await this.putBack(left);
        } finally {
          if (!tidied) this.visitContext.getStore()?.guard?.cleanupUnverified?.();
        }
      }
    })();
    return { value, tidied };
  }

  private async readNow(resourceId: string, book: LibraryBook, place: BookPlace, link: string, options: ReadOptions): Promise<ReadText> {
    const { title, type } = book, bible = isBible(type), target: HistoryTarget = { kind: "resource", resourceId, ...(place.kind === "bible" ? { reference: place.reference } : {}) };
    const { value: { left, read, start }, tidied } = await this.visit(link, [target], async (left) => {
      options.beforeOpen?.();
      const pages = String(Math.min(options.pages ?? MOST_PAGES, MOST_PAGES)), scope = options.scope ?? "place";
      const read = await this.step("read", { scope, pages, ...(scope === "section" || !bible ? { contents: "yes" } : {}) });
      // Where a book treats verses together, its text at that place can end before it comes to the verse that was asked for. The section goes on.
      if (scope === "section" || bible || !coversPlace(String(read.place), place)) return { left, read, start: null };
      // It is the same section, so its headings are looked up once. That takes seconds.
      const { section, above, under } = read, known = section !== undefined && under !== undefined;
      options.beforeOpen?.();
      const all: HelperReply = await this.step("read", { scope: "section", pages, ...(known ? {} : { contents: "yes" }) });
      return { left, read: known ? { ...all, section, above, under } : all, start: read };
    }, options.beforeOpen);
    const shown = String(read.place), sheets = read.sheets as Sheet[], total = Number(read.pages), whole = options.scope === "section" || start !== null;
    const range = place.kind === "bible" && isPlace(shown, place) ? parseShown(shown) : null;
    let found = this.assembled(read, { bible, known: place.kind === "headword" ? shown : "", ...(range && !whole ? { chapter: range.chapter, verse: range.verse } : { within: verseIn(place) }) });
    const identifiedBy = this.identify(found, resourceId, this.deps.library(), left);
    const wider = !bible && coversPlace(shown, place);
    if (!wider && !isPlace(shown, place)) throw new Stop("wrong_place", identifiedBy && shown ? `“${title}” opened at “${shown}”, which is not the place that was asked for.` : `Logos did not open “${title}” at this place.`);
    if (!identifiedBy) throw new Stop("wrong_book", `The text that Logos showed is not certainly from “${title}”.`);
    if (range && !whole) checkVerses(found, range, sheets.length < total);
    const { section, above, under } = contentsOf(read), own = whole || (place.kind !== "headword" && !bible) || likeness(section, shown) > 0.9;
    // A verse has no parts, and neither has an entry that the list leaves out. An entry that is in the list, but not ticked, can have some.
    const parts = own ? under : bible || (under && !under.some((title) => likeness(title, shown) > 0.9)) ? [] : null;
    let from = 0, cutShort = false;
    if (start) {
      const part = this.assembled(start, { bible: false });
      from = found.text.indexOf(part.text.slice(0, 60));
      // The section can be longer than what is read of it at once. Its beginning says nothing about the passage, and the part does.
      if (from < 0) {
        if (!this.identify(part, resourceId, this.deps.library(), left)) throw new Stop("wrong_book", `The text that Logos showed is not certainly from “${title}”.`);
        [found, from, cutShort] = [part, 0, true];
      }
    }
    if (!found.citation.trim()) throw new Stop("no_citation", "Logos did not supply a citation for this text.");
    const requested = bible && range && place.kind === "bible" ? parseShown(place.reference) : null;
    const endChapter = requested ? requested.endChapter ?? requested.chapter : null;
    const observed = found.verses.filter(({ chapter }) => chapter === endChapter).at(-1);
    if (requested && requested.verse === undefined && found.verses.length && !observed) {
      found.uncertain.unshift("The last chapter of the requested passage could not be verified in the preview.");
    }
    return { kind: "source_text", resourceId, title, place: shown, wider, section: own ? section : "", above: own ? above : null, under: parts, from, stopsAt: stopsEarly(shown, place, observed?.to ?? observed?.verse), ...(cutShort ? { cutShort } : {}), ...found, identifiedBy, pages: cutShort ? { read: (start!.sheets as Sheet[]).length, total: Number(start!.pages) } : { read: sheets.length, total }, link, linkOpens: "place", tidied };
  }

  private assembled(read: HelperReply, options: Parameters<typeof assemble>[1]): PageText {
    try {
      const found = assemble(read.sheets as Sheet[], options);
      // First, because only some of these lines are given.
      found.uncertain.unshift(...gaps(found.verses));
      return found;
    } catch (error) {
      throw new Stop("not_read", `The book could not be read: ${(error as Error).message}.`);
    }
  }

  /**
   * What proves that a text is from a book. The history says that the book opened, and not that this text came from it. The citation does.
   * Some books cite themselves by another title, or not at all. Then the history has to say that it is this one, in a tab of the reader's own.
   */
  private identify(found: PageText, resourceId: string, library: Map<string, LibraryBook>, left: Left): ReadText["identifiedBy"] | null {
    const { title, authors } = library.get(resourceId)!, titles = [...library.values()].map((other) => other.title), opened = left.moved && left.mine !== "";
    if (citesBook(found.citation, title, titles)) {
      // Of books with the same title, the citation has to name the author or edition, or the history has to say which one opened.
      const others = [...library].filter(([id]) => id !== resourceId).map(([, other]) => other), rivals = others.filter((other) => sameTitle(other.title, title));
      const other = citesOther(found.citation, { title, authors }, others);
      const sure = other ? false : rivals.length ? tellsApart(found.citation, { title, authors }, rivals) : other === null ? null : true;
      return sure ? "citation" : sure === null && opened ? "history" : null;
    }
    return opened && mayBeBook(found.citation, title, authors, titles) ? "history" : null;
  }

  /** Never throws: a text that was read is good, also when Logos could not be tidied. */
  private async putBack(left: Left): Promise<boolean> {
    let complete = true;
    for (const work of [
      async () => {
        if (left.mine) return;
        const tab = await this.step("tab", { tabs: left.tabs });
        if (Number(tab.added) !== 0 || tab.unchanged === false) { complete = false; return; }
        // The owner's own tab goes back to where it was. Logos can be late to say that it went to another place.
        if (left.moved || (!left.there && (await left.look()))) {
          const restored = await this.step("back");
          if (restored.positionVerified === false) complete = false;
        }
        else if (!left.there) complete = false;
      },
      async () => {
        await this.step("close", { tabs: left.tabs, away: left.away, mine: left.mine });
        if (left.mine) this.remember(this.remembered().filter(({ tabs, mine }) => tabs !== left.tabs || mine !== left.mine));
      },
    ]) {
      try {
        await work();
      } catch (error) {
        if (error instanceof Stop && error.code === "mac_locked") throw error;
        complete = false;
        if (!isObstacle(error)) continue;
        return false;
      }
    }
    return complete;
  }

  private get openTabs(): string {
    return join(this.deps.dir, "library-tab.json");
  }
  /** Only where its button is, never which book. */
  private remember(open: OpenTab[]): void {
    mkdirSync(this.deps.dir, { recursive: true, mode: 0o700 });
    writeFileSync(this.openTabs, JSON.stringify(open) + "\n", { mode: 0o600 });
  }
  private remembered(): OpenTab[] {
    try {
      return (JSON.parse(readFileSync(this.openTabs, "utf8")) as OpenTab[]).filter(({ tabs, mine, at }) => typeof tabs === "string" && typeof mine === "string" && mine !== "" && typeof at === "number");
    } catch {
      return [];
    }
  }

  private list(command: string, request: Record<string, string> = {}): Promise<HelperReply> {
    return this.step(command, request, this.deps.searcher, "The search results could not be read");
  }

  private async step(command: string, request: Record<string, string> = {}, helper = this.deps.helper, trouble = "The book could not be read"): Promise<HelperReply> {
    const context = this.visitContext.getStore(), owner = context?.owner;
    if (owner && !owner.active()) throw new Stop("owner_input", "The Logos activity check ended. Inspect Logos before trying again.");
    const guard = ["open", "read", "headings", "results", "choose"].includes(command) ? context?.guard : undefined;
    guard?.();
    const reply = await helper(command, {
      ...request,
      ...(owner ? { ownerMarker: owner.marker } : {}),
      ...(guard?.until === undefined ? {} : { callDeadline: String(guard.until / 1000) }),
      ...(guard && context?.cancelled ? { cancelMarker: context.cancelled } : {}),
    });
    if (reply.outcome === "done") return reply;
    if (reply.outcome === "in_use") throw new Stop("in_use", "The owner is using Logos. Try again when they are done.");
    if (reply.outcome === "locked") throw new Stop("mac_locked", "The Mac is locked. Books can be read when it is unlocked.");
    if (reply.outcome === "owner_input") throw new Stop("owner_input", "Logos became the active app during the read. Check Logos for any remaining tab or Print/Export window before trying again.");
    if (reply.outcome === "cancelled") throw new Stop("cancelled", "The client no longer waits for this.");
    if (reply.outcome === "no_time") throw new Stop("no_time", "There was no time left to open this place in Logos.");
    if (reply.outcome === "version_not_checked") throw new Stop("version_not_checked", reply.detail);
    if (reply.outcome === "smart_search") throw new Stop("smart_search", "Set the Logos search panel to Precise and try again.");
    if (reply.outcome === "search_mode_unknown") throw new Stop("search_mode_unknown", "The search mode could not be verified as Precise.");
    if (reply.outcome === "elsewhere") throw new Stop("other_desktop", "Logos is not on the desktop (Space) in use. It can stay behind other windows there. Move it, or go to its desktop, and try again.");
    if (reply.outcome === "no_permission") throw new Stop("no_permission", "Searching, and reading by the name of a chapter, need the Screen Recording permission of macOS. Reading a passage, page or headword works without it.");
    throw new Stop("not_read", `${trouble}: ${reply.detail}.`);
  }

  /** A step that changes nothing yet, so it can wait for the owner to leave Logos. */
  private async patiently<T>(work: () => Promise<T>): Promise<T> {
    const until = this.deps.now() + OWNER_WAIT_MS;
    for (;;) {
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof Stop && error.code === "in_use") || this.deps.now() >= until) throw error;
      }
      await this.deps.sleep(1000);
    }
  }
}

const stateOf = (arrived: (boolean | "there")[]) => ({ moved: arrived.includes(true), there: arrived.includes("there") });

/** The first verse of a place, when it has one. */
function verseIn(place?: BookPlace): { chapter: number; verse: number } | null {
  if (place?.kind !== "bible") return null;
  const { chapter, verse = 1 } = parseShown(place.reference);
  return { chapter, verse };
}
const searchTarget = (query: string): HistoryTarget => ({ kind: "search", query, searchKind: SEARCH_HISTORY_KIND.books, exactQuery: true });
function plainQuery(query: string): string {
  const wanted = query.replace(/\s+/g, " ").trim();
  if (!wanted || wanted.length > 200) throw new Stop("bad_query", "A search needs between 1 and 200 characters.");
  return wanted;
}

/**
 * Logos can name a place and show the text of another. The verse numbers in the text itself settle it.
 *
 * @throws Stop when the text does not begin and end at the verses that were asked for.
 */
function checkVerses({ verses }: PageText, range: ParsedReference, cut: boolean): void {
  const first = verses[0], last = verses[verses.length - 1];
  if (!first) return;
  const wanted = range.verse ?? 1, ends = range.endVerse ?? range.verse, holds = (v: typeof first, verse: number) => v.verse <= verse && verse <= (v.to ?? v.verse);
  if (first.chapter !== range.chapter || !holds(first, wanted) || (!cut && ends !== undefined && (last.chapter !== (range.endChapter ?? range.chapter) || !holds(last, ends)))) {
    throw new Stop("wrong_text", `The text has the verses ${first.chapter}:${first.verse} to ${last.chapter}:${last.to ?? last.verse}, which are not the ones that were asked for.`);
  }
}

const STEP_TIMEOUT_MS = 60_000;

/** Runs a Swift helper, which answers with one line. Nothing it reads is logged or stored. */
export function createHelper(cache?: string, kind: "reader" | "search" = "reader"): Helper {
  return async (command, request = {}) => {
    const binary = await buildSwift(`logos-library-${kind}`, kind === "reader" ? READER_SOURCE : SEARCH_SOURCE, [], cache);
    return new Promise((resolve) => {
      const failed = (detail: string) => resolve({ outcome: "not_done", detail });
      const child = spawn(binary, [], { stdio: ["pipe", "pipe", "ignore"], timeout: STEP_TIMEOUT_MS, killSignal: "SIGKILL" });
      let out = "";
      child.stdout.setEncoding("utf8").on("data", (part: string) => (out += part));
      child.stdin.on("error", () => {});
      child.on("error", () => failed("the helper could not be started"));
      child.on("close", () => {
        try {
          resolve(JSON.parse(out) as HelperReply);
        } catch {
          failed("the helper stopped without an answer");
        }
      });
      child.stdin.end(JSON.stringify({ ...request, command, mode: "background" }));
    });
  };
}

/** Monitors Logos activation for the duration of a visit, including cleanup. */
async function observeOwner(): Promise<OwnerMonitor> {
  const binary = await buildSwift("logos-library-owner", OWNER_SOURCE);
  const dir = mkdtempSync(join(tmpdir(), "logos-library-owner-")), marker = join(dir, "active");
  const child = spawn(binary, [marker], { stdio: ["pipe", "pipe", "ignore"] });
  const ended = new Promise<void>((resolve) => child.once("close", () => resolve()));
  const close = async () => {
    child.stdin.end();
    await ended;
    rmSync(dir, { recursive: true, force: true });
  };
  child.stdin.on("error", () => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Stop("owner_input", "The Logos activity check did not start."));
      child.once("error", fail);
      child.once("exit", fail);
      child.stdout.once("data", () => resolve());
      timer = setTimeout(fail, 4_000);
    });
    return { marker, active: () => child.exitCode === null && child.signalCode === null, close };
  } catch (error) {
    child.kill();
    await close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** The reader for this Mac. */
export function createReader(dir: string): LibraryReader {
  const native = createHelper();
  return new LibraryReader({
    dir,
    helper: (command, request) => native(command, command === "open" ? { ...request, versions: (readSettings(dir)?.logosVersions ?? []).join("\n") } : request),
    observeOwner,
    searcher: createHelper(undefined, "search"),
    watch: (target) => {
      const before = snapshotHistory(target);
      return async (later) => {
        const { status } = await waitForHistoryVisit(target, before, { timeoutMs: later ? 0 : before?.alreadyShowing ? 800 : HISTORY_WAIT_MS, intervalMs: 100 });
        // Logos can switch to another existing tab without writing history.
        // The last stored location cannot prove what was active before the link.
        return status === "confirmed";
      };
    },
    library: () => new Map(findBooks({ limit: 100_000 }).map((book) => [book.resourceId, { title: book.title, type: book.type, authors: book.authors, headword: Boolean(book.opensAt.headword.length) }])),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
  });
}
