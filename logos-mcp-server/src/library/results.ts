import { parseReference } from "../services/reference-parser.js";
import { bookLink, type BookPlace } from "./places.js";

/** One line of the result list, as it was recognised from the picture. */
export interface SeenLine { text: string; box: [number, number, number, number]; ink: [number, number, number] }

export interface SearchResult {
  /** Its position in the list. Logos puts the best results first. */
  rank: number;
  /** Recognised from the screen, like the snippet. */
  heading: string;
  /** Recognised from the screen. It shows where to read, and is never to be quoted. */
  snippet: { kind: "approximate_snippet"; text: string };
  /** The line below the snippet: the book, the place and the number of hits, as recognised. */
  source: string;
  hits: number;
  /** Null when no book in the library, or more than one, has this title. */
  resourceId: string | null;
  /** The books it can be from: one, none, or several with the same title. */
  candidates: string[];
  title: string;
  /** Where the hits are, the best way in first. Empty when Logos shows no page or passage. */
  places: BookPlace[];
  /** Opens the book at the first of those places. */
  link: string | null;
  /** Where it stands on the screens, to find it again: the height of its first line, and its last line. */
  at: { screen: number; from: number; to: number; line: string };
}

export interface ResultList {
  results: SearchResult[];
  /** How many results Logos found, or null when it only says that there are more than it lists. */
  total: number | null;
  /** Lines on the screens that belong to no complete result, apart from those cut off at an edge. */
  unread: number;
  /** False when a screen did not join the one before it, so that later ones were left out. */
  joined: boolean;
  /** Whether the last captured screen was verified to reach the end. */
  endVerified?: boolean;
}

const HITS = /\s*\((\d[\d,.]*) times?\)$/;
const COUNT = /(?:(\d[\d,.]*) results?|no results|Results \d.*)$/i;
const letters = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const colored = ({ ink }: SeenLine) => Math.max(...ink) - Math.min(...ink) > 60;
const alike = (a: SeenLine, b: SeenLine) => a.ink.every((part, i) => Math.abs(part - b.ink[i]) < 30);

/** How much two texts are the same, from 0 to 1, by the threes of letters they share. */
export function likeness(a: string, b: string): number {
  const threes = (text: string) => { const all = letters(text); return all.length < 3 ? [all] : Array.from({ length: all.length - 2 }, (_, i) => all.slice(i, i + 3)); };
  const first = threes(a), rest = threes(b), size = first.length + rest.length;
  let shared = 0;
  for (const three of first) { const at = rest.indexOf(three); if (at >= 0) { shared++; rest.splice(at, 1); } }
  return (2 * shared) / size;
}

const middle = ({ box }: SeenLine) => box[1] + box[3] / 2;

/** Text on the same height is one line, also when it was recognised in parts. */
function rows(lines: SeenLine[]): SeenLine[] {
  const out: SeenLine[] = [];
  for (const line of [...lines].sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0])) {
    const last = out[out.length - 1];
    if (last && alike(last, line) && Math.abs(middle(last) - middle(line)) < 6) {
      const [a, b] = last.box[0] <= line.box[0] ? [last, line] : [line, last];
      out[out.length - 1] = { ...a, text: `${a.text} ${b.text}`, box: [a.box[0], a.box[1], b.box[0] + b.box[2] - a.box[0], a.box[3]] };
    } else out.push(line);
  }
  return out;
}

type Block = { heading: string; snippet: string; source: string; from: number; to: number; line: string };

/** The complete results on one screen. Each ends with its book and the number of hits, in a color of its own. */
function blocks(page: SeenLine[], first: boolean): { found: Block[]; unread: number; total: number | null; groups: string[] } {
  const lines = rows(page), found: Block[] = [], groups: string[] = [];
  let uncounted = false;
  let total: number | null = null, unread = 0, top = 0, open: SeenLine[] = [], started = !first;
  for (const line of lines) {
    const count = COUNT.exec(line.text);
    // The heading of a group stands further to the left than its results.
    if (count && !HITS.test(line.text) && line.box[0] < 18) {
      groups.push(line.text);
      if (started) unread += open.length;
      if (count[1]) total = (total ?? 0) + Number(count[1].replace(/[,.]/g, ""));
      else if (/^no/i.test(count[0])) total ??= 0;
      else uncounted = true;
      [open, started] = [[], true];
      continue;
    }
    if (!started) continue;
    open.push(line);
    if (!HITS.test(line.text)) continue;
    // Words in a picture can stand below the source of the result before this one.
    open = open.slice(Math.max(0, open.findIndex(colored)));
    let from = open.length - 1;
    while (from > 0 && alike(open[from - 1], line)) from--;
    let head = 0;
    while (head < from && colored(open[head])) head++;
    const text = (part: SeenLine[]) => part.map((l) => l.text).join(" ").replace(/\s+/g, " ").trim();
    // A heading in Hebrew alone can stay unrecognised. But at the top of a later screen, a result lacks its beginning, and the screen before has it.
    if (head < from && (head > 0 || first || found.length || top++)) found.push({ heading: text(open.slice(0, head)), snippet: text(open.slice(head, from)), source: text(open.slice(from)), from: middle(open[0]), to: middle(line), line: line.text });
    else if (first || found.length) unread += open.length;
    open = [];
  }
  if (total === 0) unread = 0;
  return { found, unread, total: uncounted ? null : total, groups };
}

/**
 * How far the list moved between two screens: the distance at which the lines
 * that both show are the same. Many results share a heading or a book, so all of
 * those lines count. Null when no distance fits, or more than one does.
 */
function moved(before: SeenLine[], after: SeenLine[]): number | null {
  const bottom = Math.max(...before.map(middle)), fits: { step: number; fit: number }[] = [];
  for (const a of before) {
    for (const b of after) {
      const step = middle(a) - middle(b);
      if (step <= 0 || likeness(a.text, b.text) < 0.85) continue;
      const shared = after.filter((line) => middle(line) + step <= bottom + 2);
      const fit = shared.reduce((sum, line) => sum + Math.max(0, ...before.filter((other) => Math.abs(middle(other) - middle(line) - step) < 4).map((other) => likeness(other.text, line.text))), 0) / shared.length;
      if (shared.length >= 4 && fit > 0.6) fits.push({ step, fit });
    }
  }
  const [best] = fits.sort((a, b) => b.fit - a.fit);
  return !best || fits.some((other) => Math.abs(other.step - best.step) > 8 && other.fit > best.fit - 0.05) ? null : best.step;
}

/**
 * The results on the screens, each once and in order.
 *
 * @param books - The titles in the library, by resource ID.
 */
export function parseResults(pages: SeenLine[][], books: Map<string, string>, endVerified = false): ResultList {
  const all: (Block & { screen: number; down: number })[] = [];
  let total: number | null = null, unread = 0, joined = true;
  let offset = 0;
  let firstGroups: string[] = [];
  for (const [i, page] of pages.entries()) {
    const seen = blocks(page, i === 0);
    if (i === 0) { total = seen.total; firstGroups = seen.groups; }
    else {
      if (seen.groups.some((group) => !firstGroups.includes(group))) total = null;
      const step = moved(pages[i - 1], page);
      if (step === null) { joined = false; break; }
      offset += step;
    }
    unread += seen.unread;
    const last = all[all.length - 1]?.down ?? -Infinity;
    all.push(...seen.found.map((block) => ({ ...block, screen: i, down: block.to + offset })).filter((block) => block.down > last + 10));
  }
  const empty = total === 0 && firstGroups.length === 1 && /^no results$/i.test(firstGroups[0]);
  return { total, unread, joined, ...(endVerified || empty ? { endVerified: true } : {}), results: all.map((block, i) => ({ rank: i + 1, heading: block.heading, snippet: { kind: "approximate_snippet", text: block.snippet }, ...readSource(block.source, books), at: { screen: block.screen, from: block.from, to: block.to, line: block.line } })) };
}

/** Takes the line below a snippet apart: “Title, Ex 24:1–8, p 784 (1 time)”. */
export function readSource(source: string, books: Map<string, string>): Pick<SearchResult, "source" | "hits" | "resourceId" | "candidates" | "title" | "places" | "link"> {
  const hits = Number((HITS.exec(source)?.[1] ?? "1").replace(/[,.]/g, "")), line = source.replace(HITS, "");
  // A title can have commas too, so every one is tried, from the last to the first.
  const ends = [line.length, ...[...line.matchAll(/,\s/g)].map((comma) => comma.index).reverse()];
  const cut = (end: number, ids: string[], title: string) => {
    const places = placesIn(line.slice(end)), resourceId = ids.length === 1 ? ids[0] : null;
    return { source, hits, resourceId, candidates: ids, title, places, link: resourceId && places.length ? bookLink(resourceId, places[0]) : null };
  };
  const short = (title: string) => title.replace(/\s*\([^)]*\)/g, "");
  // Exactly first, then without what stands in brackets, and then with room for a letter that was recognised wrongly.
  for (const fits of [
    (title: string, seen: string) => Number(letters(title) === letters(seen)),
    (title: string, seen: string) => Number(letters(short(title)) === letters(short(seen))),
    (title: string, seen: string) => { const fit = Math.max(likeness(title, seen), likeness(short(title), seen)); return fit >= 0.9 ? fit : 0; },
  ]) {
    for (const end of ends) {
      const seen = [...books].map(([id, title]) => ({ id, title, fit: fits(title, line.slice(0, end)) })), best = Math.max(0, ...seen.map((book) => book.fit));
      if (best > 0) { const left = seen.filter((book) => book.fit === best); return cut(end, left.map((book) => book.id), left[0].title); }
    }
  }
  const [end] = ends.slice(-1);
  return cut(end, [], line.slice(0, end));
}

function placesIn(text: string): BookPlace[] {
  const pages: BookPlace[] = [], passages: BookPlace[] = [];
  let inPages = false, volume = false;
  for (const part of text.split(/[,;]\s*/).map((p) => p.trim()).filter(Boolean)) {
    const page = /^(?:pp?\.? )?([ivxlcdm]+|\d+)(?:\s*[-–—]\s*([ivxlcdm]+|\d+))?$/i.exec(part);
    if (/^V(?:ol\.?)? ?\d+$/i.test(part)) volume = true;
    else if (page && (inPages || /^pp? /.test(part))) {
      inPages = true;
      pages.push({ kind: "page", page: page[1] });
      if (page[2]) pages.push({ kind: "page", page: page[2] });
    } else {
      const reference = part.replace(/[–—]/g, "-");
      // A book alone, such as “1 Ki”, is too much to read for one result.
      try { if (/\d$/.test(reference) && /\s\d/.test(reference)) { parseReference(reference); passages.push({ kind: "bible", reference }); } } catch { /* Not a place in the Bible. */ }
    }
  }
  // Page numbers begin again in every volume, so there the passage is the better way in.
  return volume ? passages : [...pages, ...passages];
}

const words = (text: string) => [...text.matchAll(/\p{L}+/gu)].map((word) => ({ word: word[0].normalize("NFKC").toLowerCase(), at: word.index }));

/**
 * Where a text has the words of a snippet, although some letters of it may be
 * recognised wrongly. Null when they are not there.
 */
export function findSnippet(text: string, snippet: string): number | null {
  const pairs = (value: string) => { const all = words(value); return all.slice(1).map((next, i) => ({ pair: `${all[i].word} ${next.word}`, at: all[i].at })); };
  const wanted = new Set(pairs(snippet).map(({ pair }) => pair)), there = pairs(text), size = wanted.size;
  let best = 0, at: number | null = null;
  for (let i = 0; i < there.length; i++) {
    if (!wanted.has(there[i].pair)) continue;
    const seen = new Set(there.slice(i, i + size + 10).map(({ pair }) => pair).filter((pair) => wanted.has(pair))).size;
    if (seen > best) [best, at] = [seen, there[i].at];
  }
  return best >= size * 0.6 ? at : null;
}

/** The part of a text around a spot, in whole paragraphs where that fits. */
export function around(text: string, at: number, most: number): string {
  if (text.length <= most) return text;
  let from = Math.max(0, Math.min(at - Math.floor(most / 3), text.length - most)), to = from + most;
  const start = text.indexOf("\n", from), end = text.lastIndexOf("\n", to);
  if (from > 0) from = start >= 0 && start < at ? start + 1 : text.indexOf(" ", from) + 1;
  if (to < text.length) to = end > at + most / 4 ? end : text.lastIndexOf(" ", to);
  return text.slice(from, to).trim();
}
