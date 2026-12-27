import { HEBREW, mendSpaces, readings } from "./bidi.js";

/**
 * Puts the text of a book together from the pages of Logos's export preview.
 *
 * The preview is a set of printed pages. macOS says which letters stand where
 * and in which font, but not always in reading order. So the lines are put in
 * order by where they stand, and nothing is changed about the words themselves.
 */

/** Text, its size, and the name of its font. */
export type Run = [text: string, size: number, font: string];
/** A word of a piece: its place in the text, and where it stands. All 0 when macOS does not know. */
export type Word = [from: number, count: number, x: number, y: number, width: number, height: number];
export interface Piece {
  text: string;
  frame: [x: number, y: number, width: number, height: number];
  words: Word[];
}
export interface Sheet { runs: Run[]; pieces: Piece[] }

export interface PageText {
  text: string;
  /** Per verse, when the book numbers its verses. `to` is the last one, where the book prints verses together. */
  verses: { chapter: number; verse: number; to?: number; text: string }[];
  notes: string[];
  /** The citation that Logos puts under every page. */
  citation: string;
  /** Lines whose order or spacing cannot be proven, as they are given in the text. */
  uncertain: string[];
}

interface Letter { c: string; size: number; font: string; /** Begins a line on the page. */ starts?: boolean }
/** A line of a page. Without a location, only the order of the lines is known. */
interface Line { letters: Letter[]; x: number; y: number; right: number; height: number; /** Of the first word. */ word: number; located: boolean }

const EXPORTED = "Exported from Logos";
/** Fonts join letters such as ff and fi into one sign. The book has the letters. */
const JOINED: Record<string, string> = { "\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl", "\ufb03": "ffi", "\ufb04": "ffl", "\ufb06": "st", "\ufb20": "\u05e2" };
const apart = (text: string) => text.replace(/[\ufb00-\ufb04\ufb06\ufb20]/g, (c) => JOINED[c]);
const say = (letters: Letter[]) => letters.map((l) => l.c).join("");
const bold = (l: Letter) => /bold|black|heavy/i.test(l.font);

/** The size that most letters have. */
function mainSize(letters: Letter[]): number {
  const count = new Map<number, number>();
  for (const l of letters) if (l.c.trim()) count.set(Math.round(l.size * 10) / 10, (count.get(Math.round(l.size * 10) / 10) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

const letters = (runs: Run[]): Letter[] => runs.flatMap(([text, size, font]) => text.split("").map((c) => ({ c, size, font })));

/** A word, or another stretch of letters that stands together on the page. */
interface Chunk { letters: Letter[]; piece: number; from: number; to: number; x: number; y: number; width: number; height: number }

const CLOSING = /^[.,;:!?)\]’”]/;
const spaces = (text: string) => text.replace(/\s/g, " ");

/**
 * Where each piece is in the text of its page.
 *
 * The pieces say where text stands, but they can lack a full stop or even a few
 * words. The text of the page has everything, and so it decides what there is.
 */
function placesOf(sheet: Sheet, all: string): number[] {
  const taken = new Array<boolean>(all.length).fill(false), found = new Array<number>(sheet.pieces.length).fill(-1);
  const isFree = (at: number, text: string) => { for (let i = at; i < at + text.length; i++) if (taken[i] && all[i] !== " ") return false; return true; };
  const stands = (at: number, text: string) => !/[\p{L}\p{N}]/u.test(all[at - 1] ?? " ") && !/[\p{L}\p{N}]/u.test(all[at + text.length] ?? " ");
  // Long pieces first, so that a number such as 10 is not taken for one in the middle of a text.
  for (const p of sheet.pieces.map((_, i) => i).sort((a, b) => sheet.pieces[b].text.length - sheet.pieces[a].text.length)) {
    const text = spaces(sheet.pieces[p].text), places: number[] = [];
    for (let at = all.indexOf(text); at >= 0; at = all.indexOf(text, at + 1)) if (isFree(at, text)) places.push(at);
    // A piece whose text is taken already repeats another one.
    found[p] = places.find((at) => stands(at, text)) ?? places[0] ?? -1;
    if (found[p] >= 0) taken.fill(true, found[p], found[p] + text.length);
  }
  return found;
}

/** The lines of a page from top to bottom, each word where it stands. */
function linesByPlace(sheet: Sheet, page: Letter[], places: number[], skip: Set<number>, end: number): Line[] {
  const owner = new Array<Chunk | null>(page.length).fill(null), chunks: Chunk[] = [];
  sheet.pieces.forEach((piece, p) => {
    if (places[p] < 0) return;
    let last: Chunk | null = null;
    for (const [at, count, x, y, width, height] of piece.words) {
      const from = places[p] + at, to = from + count;
      if (height > 0 || !last) { last = { letters: [], piece: p, from, to, x, y, width, height }; chunks.push(last); } else { last.letters.push({ ...page[from], c: " " }); last.to = to; }
      last.letters.push(...page.slice(from, to));
      owner.fill(last, from, to);
    }
  });
  // What no piece has stands behind the letters that it follows on the page.
  for (let i = 0; i < end; i++) {
    if (owner[i] || !page[i].c.trim()) continue;
    let to = i, before = i - 1;
    while (to < end && !owner[to]) to++;
    while (before >= 0 && !owner[before]) before--;
    const lost = page.slice(i, to).map((l) => (l.c.trim() ? l : { ...l, c: " " }));
    while (!lost[lost.length - 1].c.trim()) lost.pop();
    const chunk = before >= 0 ? owner[before] : null, next = owner[to] ?? null;
    if (chunk && !skip.has(chunk.piece)) chunk.letters.push(...(i - before > 1 && !CLOSING.test(say(lost)) ? [{ ...lost[0], c: " " }] : []), ...lost);
    else if (next) next.letters.unshift(...lost, { ...lost[0], c: " " });
    i = to - 1;
  }
  const lines: Chunk[][] = [];
  /** How high a line stands, by the size that most of its words have. */
  const band = (line: Chunk[]) => [...line].sort((a, b) => line.filter((c) => Math.abs(c.height - b.height) < 1).length - line.filter((c) => Math.abs(c.height - a.height) < 1).length || a.x - b.x)[0];
  for (const chunk of chunks.filter((c) => !skip.has(c.piece)).sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2) || a.x - b.x)) {
    const line = [...lines].reverse().slice(0, 4).find((l) => {
      const b = band(l);
      return Math.min(b.y + b.height, chunk.y + chunk.height) - Math.max(b.y, chunk.y) > Math.min(b.height, chunk.height) * 0.5 && l.every((c) => c.x + c.width <= chunk.x + 1.5 || chunk.x + chunk.width <= c.x + 1.5);
    });
    if (line) line.push(chunk); else lines.push([chunk]);
  }
  return lines.map((line) => {
    line.sort((a, b) => a.x - b.x);
    const all = line.flatMap((chunk, i) => (i && apartFrom(line[i - 1], chunk, say(line[i + 1]?.letters ?? []), page) ? [{ ...chunk.letters[0], c: " " }, ...chunk.letters] : chunk.letters));
    const { y, height } = band(line);
    return { letters: all, x: line[0].x, y, height, right: Math.max(...line.map((c) => c.x + c.width)), word: line[0].width, located: true };
  }).sort((a, b) => a.y - b.y);
}

/** Whether there is a space between two words that stand next to each other. */
function apartFrom(a: Chunk, b: Chunk, next: string, page: Letter[]): boolean {
  if (/\s$/.test(say(a.letters)) || /^\s/.test(say(b.letters))) return false;
  const gap = (b.x - a.x - a.width) / Math.min(a.height, b.height);
  // The mark of a note can stand between a word and its comma or dash. Three dots with spaces are something else.
  const text = say(b.letters);
  if ((CLOSING.test(text) && next !== "." && !say(a.letters).endsWith(".")) || /^—\S/.test(text)) return false;
  return gap > (a.piece === b.piece && b.from === a.to + 1 && page[a.to].c === " " ? 0.05 : 0.12);
}

/**
 * The lines of a page with Hebrew on it. macOS does not say where the words of
 * such a page stand, so their order comes from the page itself.
 */
function linesByOrder(sheet: Sheet, page: Letter[], places: number[], skip: Set<number>, end: number, known: string, uncertain: string[]): Line[] {
  const all = spaces(say(page)), ends = new Set<number>(), height = mainSize(page) * 1.4;
  page.forEach((l, i) => { if (l.c === "\n") ends.add(i); });
  const starts: { at: number; piece: Piece; lines: number }[] = [];
  sheet.pieces.forEach((piece, p) => {
    const lines = piece.text.split("\n");
    let at = places[p];
    if (at >= 0) starts.push({ at, piece, lines: lines.length });
    // A piece that skips words is not in the page as a whole, but its lines are.
    for (const line of lines) {
      const from = places[p] >= 0 ? at : line.length > 8 ? all.indexOf(spaces(line)) : -1;
      if (from > 0 && places[p] < 0) ends.add(from - 1);
      if (from >= 0) ends.add(from + line.length);
      at += line.length + 1;
    }
    if (skip.has(p) || places[p] < 0) return;
    const tall = Math.round(piece.frame[3] / height), inside = sheet.pieces.some((other, o) => o !== p && !skip.has(o) && other.frame[1] > piece.frame[1] + height * 0.7 && other.frame[1] + other.frame[3] < piece.frame[1] + piece.frame[3] - height * 0.7);
    if (inside || tall > lines.length * 1.8) uncertain.push(piece.text.replace(/\s+/g, " ").trim());
  });
  starts.sort((a, b) => a.at - b.at).forEach(({ at, piece }, i) => {
    const before = starts[i - 1];
    if (!before) return;
    const step = before.piece.frame[3] / before.lines;
    if (Math.abs(piece.frame[1] - before.piece.frame[1] - (before.lines - 1) * step) > step / 2) ends.add(at - 1);
  });
  const gone = new Set<number>(page.flatMap((_, i) => (i >= end ? [i] : [])));
  for (const p of skip) if (places[p] >= 0) for (let i = 0; i < sheet.pieces[p].text.length; i++) gone.add(places[p] + i);
  const lines: Line[] = [];
  let line: Letter[] = [], y = 0;
  const close = () => {
    if (say(line).trim()) {
      while (!line[line.length - 1].c.trim()) line.pop();
      while (!line[0].c.trim()) line.shift();
      let letters = line;
      if (line.some((l) => HEBREW.test(l.c))) {
        const read = readings(line), mended = mendSpaces(read[0] ?? line, known);
        letters = mended.line;
        if (read.length !== 1 || !mended.sure) uncertain.push(say(letters));
      }
      lines.push({ letters, x: 0, y: y++, right: 0, height: 0, word: 0, located: false });
    }
    line = [];
  };
  page.forEach((letter, i) => {
    if (ends.has(i) && !letter.c.trim()) return close();
    if (!gone.has(i)) line.push(letter);
  });
  close();
  return lines;
}

/** The lines of a page, without its citation and page number. */
function linesOf(sheet: Sheet, foot: Piece[], known: string, uncertain: string[]): Line[] {
  const page = letters(sheet.runs), places = placesOf(sheet, spaces(say(page)));
  const skip = new Set(sheet.pieces.flatMap((piece, p) => (foot.includes(piece) || (/^\d+$/.test(piece.text.trim()) && piece.frame[1] >= foot[0].frame[1]) ? [p] : [])));
  const words = sheet.pieces.flatMap((piece, p) => (skip.has(p) ? [] : piece.words));
  const end = citationIn(page, foot)?.from ?? Math.min(page.length, ...foot.map((piece) => places[sheet.pieces.indexOf(piece)]).filter((at) => at >= 0));
  const lines = words.some((word) => word[5] > 0) ? linesByPlace(sheet, page, places, skip, end) : linesByOrder(sheet, page, places, skip, end, known, uncertain);
  // Every letter above the citation has to be there once.
  const count = (list: Letter[]) => list.filter((l) => /[\p{L}\p{N}]/u.test(l.c)).length;
  if (count(lines.flatMap((line) => line.letters)) !== count(page.slice(0, end))) uncertain.push("A part of a page could not be placed, or came twice.");
  return lines;
}

/** The citation as the text of the page has it. Its pieces can lack words. */
function citationIn(page: Letter[], foot: Piece[]): { from: number; text: string } | null {
  const all = spaces(say(page)), to = all.lastIndexOf(EXPORTED);
  // A piece can lack a full stop here too, so only letters and numbers are compared.
  const places: number[] = [], solid = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, ""), start = solid(foot[0].text).slice(0, 30);
  for (let i = 0; i < to; i++) if (solid(all[i])) places.push(i);
  const at = solid(all.slice(0, Math.max(to, 0))).lastIndexOf(start);
  const from = to < 0 || foot[0].text.startsWith(EXPORTED) ? to : at < 0 ? -1 : places[at];
  if (from < 0) return null;
  const text = all.slice(from, to), bare = (t: string) => t.replace(/\s/g, "").length, pieces = foot.map((piece) => piece.text).join("");
  return bare(text) >= bare(pieces.slice(0, pieces.indexOf(EXPORTED))) ? { from, text } : null;
}

/** Whether the text goes on after this line only because the line was full. */
function runsOn(row: Line, next: Line, edge: number, longest: number): boolean {
  if (row.located && next.located && next.word > 0) return row.right + row.height * 0.2 + next.word > edge;
  return say(row.letters).trim().length + 1 + (say(next.letters).trim().split(" ")[0]?.length ?? 0) > longest * 0.9;
}

/** The small raised marks in these lines. */
const raised = (rows: Line[], size: number) => rows.flatMap((row) => row.letters.map((l) => (small(l, size) ? l.c : " ")).join("").split(/\s+/)).filter(Boolean);
/** A number or sign at the start of a line that is as large as the words behind it. */
const fullMark = (row: Line) => /^(\d+|[*†‡])\s/.exec(say(row.letters))?.[1] ?? "";

/**
 * The size of the text, when its footnotes are longer than the text itself. Then most letters are those of the notes.
 * A larger heading above a text looks the same, so the first note has to start with a mark that is in the larger text too.
 */
function sizeAboveNotes(pages: Line[][]): number | null {
  const common = mainSize(pages.flat().flatMap((row) => row.letters));
  for (const rows of pages) {
    let from = rows.length;
    while (from > 0 && Math.abs(mainSize(rows[from - 1].letters) - common) < 0.2) from--;
    if (!from || from === rows.length) continue;
    const above = rows.slice(0, from).flatMap((row) => row.letters), size = mainSize(above), first = rows[from].letters;
    if (common < size * 0.7 || common > size * 0.94) continue;
    const mark = say(first.slice(0, Math.max(0, first.findIndex((l) => l.size >= common * 0.9)))).trim() || fullMark(rows[from]);
    const marks = raised(rows.slice(0, from), size);
    // The first verse under a heading can start with a small number as well.
    if (mark && marks.includes(mark) && (!/\d/.test(mark) || above.length >= 60)) return size;
  }
  return null;
}

const SUPER: Record<string, string> = Object.fromEntries([..."0123456789"].map((c, i) => [c, "⁰¹²³⁴⁵⁶⁷⁸⁹"[i]]));
const small = (l: Letter, size: number) => l.size > 0 && l.size <= size * 0.78;

export interface AssembleOptions {
  bible: boolean;
  /** The headword, when it is known. */
  known?: string;
  /** Where the text starts. */
  chapter?: number;
  verse?: number;
  /** For a section or a page of a Bible, which starts at a verse that is not known: a verse that is in it, or null. */
  within?: { chapter: number; verse: number } | null;
}

/** @throws When the pages are not an export of Logos, or not of one book. */
export function assemble(sheets: Sheet[], options: AssembleOptions): PageText {
  const uncertain: string[] = [], citations = new Set<string>(), pages: Line[][] = [];
  for (const sheet of sheets) {
    const exported = [...sheet.pieces].reverse().find((piece) => piece.text.includes(EXPORTED));
    if (!exported) throw new Error("a page has no citation");
    // The citation can come in several pieces, close above each other.
    const foot = [exported];
    for (;;) {
      const above = sheet.pieces.find((piece) => !foot.includes(piece) && Math.abs(piece.frame[1] + piece.frame[3] - foot[0].frame[1]) < 5);
      if (!above) break;
      foot.unshift(above);
    }
    const pieces = foot.map((piece) => piece.text).join("\n"), cited = citationIn(letters(sheet.runs), foot)?.text ?? pieces.slice(0, pieces.indexOf(EXPORTED));
    citations.add(cited.replace(/-\n/g, "-").replace(/\s+/g, " ").trim());
    pages.push(linesOf(sheet, foot, options.known ?? "", uncertain));
  }
  if (citations.size !== 1) throw new Error("the pages are not from one book");

  const size = sizeAboveNotes(pages) ?? mainSize(pages.flat().flatMap((row) => row.letters));
  const isNote = (row: Line) => { const own = mainSize(row.letters); return own >= size * 0.7 && own <= size * 0.94; };
  const texts: Line[][] = [], notes: Line[][] = [];
  /** The start of some lines, to say which ones are meant. */
  const quote = (rows: Line[]) => `“${apart(rows.map((row) => say(row.letters)).join(" ")).replace(/\s+/g, " ").trim().slice(0, 80)}…”`;
  for (const rows of pages) {
    // Footnotes are at the bottom, in smaller letters.
    let from = rows.length;
    while (from > 0 && isNote(rows[from - 1])) from--;
    const block = rows.slice(from), goesOn = !!notes.at(-1)?.length;
    // They start at a line with a mark. A mark as large as its words counts only when the text above has it too.
    const above = raised(rows.slice(0, from), size);
    const first = block.findIndex((row, i) => row.letters[0].size < mainSize(row.letters) * 0.9 || (i === 0 && above.includes(fullMark(row))));
    // Small lines before that can be a quotation, or the rest of a note from the page before.
    const unsure = first < 0 ? block : block.slice(0, first);
    if (unsure.length && goesOn) uncertain.push(`These small lines above the footnotes of a page were taken for the rest of a note: ${quote(unsure)}.`);
    else if (unsure.length && fullMark(unsure[0])) uncertain.push(`Small lines at the foot of a page can be footnotes: ${quote(unsure)}.`);
    if (!goesOn) from += unsure.length;
    texts.push(rows.slice(0, from));
    notes.push(rows.slice(from));
  }

  /** Joins lines into paragraphs. Only the ends of full lines are taken away. */
  const join = (parts: Line[][]): Letter[] => {
    const rows = parts.flatMap((page) => {
      const located = page.filter((row) => row.located), edge = Math.max(0, ...located.map((row) => row.right)), left = Math.min(...located.map((row) => row.x));
      const longest = Math.max(0, ...page.map((row) => say(row.letters).trim().length));
      return page.map((row, i) => {
        // A quotation that is set narrower has an edge of its own.
        const same = (other: Line) => Math.abs(other.x - row.x) < 2;
        let a = i, b = i;
        while (a > 0 && same(page[a - 1])) a--;
        while (b + 1 < page.length && same(page[b + 1])) b++;
        const block = page.slice(a, b + 1), own = Math.max(...block.map((r) => r.right));
        const narrow = row.x > left + 8 && own < edge - 8 && block.filter((r) => r.right > own - r.height * 1.5).length > 1;
        return { row, edge: narrow ? own : edge, longest };
      });
    });
    return rows.flatMap(({ row, edge, longest }, i) => {
      const next = rows[i + 1]?.row, own = [{ ...row.letters[0], starts: true }, ...row.letters.slice(1)];
      if (!next) return own;
      const text = say(own), heading = mainSize(own) > size * 1.1 && mainSize(next.letters) <= size * 1.1;
      const c = heading || !runsOn(row, next, edge, longest) ? "\n" : /[\p{L}\p{N}][-–—/]$|[\s—][“‘(\[⌊]$/u.test(text) && !/^(and|or|to|und|en|of)\b/.test(say(next.letters)) ? "" : " ";
      return c && !(c === " " && text.endsWith(" ")) ? [...own, { ...own[own.length - 1], c, size: 0 }] : own;
    });
  };
  // Greek editions set some commas and dots apart from their word, and even on the next line.
  const clean = (text: string) => apart(text).normalize("NFC").replace(/([\u0370-\u03ff\u1f00-\u1fff])\s+(?=[.,;\u00b7\u0387\u02bc](?:\s|$))/g, "$1").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();

  const all = join(texts), marks = options.bible ? versesOnly(marksIn(all, size), notes.flat()) : [];
  const verses = !options.bible ? null : options.within !== undefined ? splitSection(all, size, marks, options.within) : splitVerses(all, size, marks, options.chapter ?? 1, options.verse ?? 1);
  /** Small raised letters: marks of notes in a Bible, and otherwise part of the text, such as in 𝔓⁴⁶. */
  const plain = (list: Letter[], bible: boolean) => {
    let out = "";
    for (let i = 0; i < list.length; i++) {
      if (!small(list[i], size)) { out += list[i].c; continue; }
      let to = i;
      while (to < list.length && list[to].size === list[i].size) to++;
      const mark = say(list.slice(i, to));
      // Capitals together are a word in small capitals, such as LORD.
      if (!(bible && /^\s*[a-z0-9*†‡§|‖#,\s]{1,8}\s*$/i.test(mark) && !/[A-Z]{2}/.test(mark))) out += /^\s*[\d,–-]+\s*$/.test(mark) ? [...mark].map((c) => SUPER[c] ?? c).join("") : mark;
      else {
        // The space around a mark belongs to the mark when a comma or full stop follows.
        const closes = /^[\s]*[.,;:!?)\]’”]/.test(say(list.slice(to, to + 3)));
        if (closes) { out = out.trimEnd(); while (list[to]?.c === " ") to++; }
        else if (/^\s|\s$/.test(mark)) out += " ";
      }
      i = to - 1;
    }
    return clean(out);
  };
  if (options.bible && !verses) uncertain.push(options.within !== undefined ? "Which verses these are is not certain, so they have no numbers." : "This book prints no verse numbers here, so the verses could not be checked.");
  // A number that looks like those of the verses, but does not count on, can be that of a verse all the same.
  if (verses) {
    const inText = new Set(verses.flatMap((v) => v.letters)), looks = new Set(marks.filter(({ at }) => !inText.has(all[at])).map(({ look }) => look));
    const left = marks.filter(({ at, look }) => look && look !== ANY && look !== "line" && looks.has(look) && inText.has(all[at]));
    if (left.length) uncertain.unshift(`Some numbers in the text do not count on from the verse before (${left.slice(0, 3).map(({ verse }) => verse).join(", ")}), so other verses can be joined to that one.`);
  }
  const noteText = clean(say(join(notes)));
  return {
    text: verses ? verses.map((v) => `${v.heading ? `${plain(v.heading, true)}\n` : ""}${v.verse}${v.to ? `–${v.to}` : ""}\u00a0${plain(v.letters, true)}`).join("\n") : plain(all, options.bible),
    verses: verses?.map((v) => ({ chapter: v.chapter, verse: v.verse, ...(v.to ? { to: v.to } : {}), text: plain(v.letters, true) })) ?? [],
    notes: noteText ? noteText.split("\n") : [],
    citation: [...citations][0],
    uncertain,
  };
}

/** Says where verses in a row have no number. */
export function gaps(verses: PageText["verses"]): string[] {
  return verses.flatMap((v, i) => {
    const before = verses[i - 1];
    const from = before?.chapter === v.chapter ? (before.to ?? before.verse) + 1 : v.verse;
    return from < v.verse ? [`This book gives no number to verse ${v.chapter}:${from}${from < v.verse - 1 ? ` to ${v.verse - 1}` : ""}. It can be left out, or in the text of the verse before.`] : [];
  });
}

const ANY = "any";
/** The most verses that a Bible leaves out in one place, such as John 7:53 to 8:11. */
const LEFT_OUT = 13;
interface Verse { chapter: number; verse: number; to?: number; heading: Letter[] | null; letters: Letter[] }
/** A number in the text, from `at` up to `end`. */
interface Mark { at: number; end: number; chapter: number | null; verse: number; to?: number; look: string }
/** The numbers in Bible text that can be those of verses. */
function marksIn(all: Letter[], size: number): Mark[] {
  const found: Mark[] = [];
  for (let i = 0; i < all.length; i++) {
    const { size: own, font } = all[i];
    if (!own || !/\d/.test(all[i].c) || (i > 0 && all[i - 1].size === own && all[i - 1].font === font && /[\p{L}\p{N}:.]/u.test(all[i - 1].c))) continue;
    const alike = (at: number, what: RegExp) => at < all.length && all[at].size === own && all[at].font === font && what.test(all[at].c);
    let end = i;
    while (alike(end, /[\d:.]/)) end++;
    while (all[end - 1].c === ".") end--;
    // Verses that are printed together have one number, such as "2–3". In brackets it is a reference.
    if (alike(end, /[-–]/) && alike(end + 1, /\d/) && !/[([]/.test(all[i - 1]?.c ?? "")) {
      let last = end + 1;
      while (alike(last, /\d/)) last++;
      const [from, upTo] = [say(all.slice(i, end)), say(all.slice(end + 1, last))];
      // A large number without a verse is that of a chapter.
      if (Number(upTo) > Number(from.split(/[:.]/).pop()) && !(alike(last, /[:.]/) && alike(last + 1, /\d/)) && !/[)\]]/.test(all[last]?.c ?? "") && (/[:.]/.test(from) || own <= size * 1.2)) end = last;
    }
    const number = /^(?:(\d+)[:.])?(\d+)(?:[-–](\d+))?$/.exec(say(all.slice(i, end)));
    const add = (chapter: number | null, verse: number, look: string) => found.push({ at: i, end, chapter, verse, ...(number![3] ? { to: Number(number![3]) } : {}), look });
    // A large number is that of a chapter, and stands in for its first verse.
    if (number && !number[1] && own > size * 1.2) add(Number(number[2]), 1, "");
    // Some books print "5.1" bold, and the other numbers not. It counts for any look, unless it is a reference such as "(5:1-11)" or a heading such as "5:1–11 A title".
    else if (number?.[1] && number[2] === "1" && bold(all[i]) && /\s/.test(all[end]?.c ?? "") && !/[^\s]/.test(all[i - 1]?.c ?? "") && !(number[3] && all[end + 1] && bold(all[end + 1]))) add(Number(number[1]), 1, ANY);
    else if (number && (own < size * 0.95 || bold(all[i]))) add(number[1] ? Number(number[1]) : null, Number(number[2]), `${Math.round(own * 10)} ${font}`);
    // Some books print the numbers like the text, each at the start of a line.
    else if (number && all[i].starts && all[end]?.c === " ") add(null, Number(number[2]), "line");
    // Some books print their own name in front of it, as in "1 Th 1:1". The "1" of the name is no verse then.
    if (number?.[1]) {
      let from = i;
      while (from > 0 && all[from - 1].font === font && all[from - 1].size === own && all[from - 1].c !== "\n") from--;
      const mark = found[found.length - 1];
      if (mark && /^(?:[1-4] ?)?\p{Lu}\p{L}{0,5}\.? $/u.test(say(all.slice(from, i)))) {
        if (mark.end === end) mark.at = from;
        while (found.length > 1 && found[found.length - 2].at >= from) found.splice(found.length - 2, 1);
      }
    }
    i = end - 1;
  }
  return found;
}

/** Leaves out the numbers that look like those in front of the notes, if others can be the verses. There can be more notes than verses. */
function versesOnly(found: Mark[], notes: Line[]): Mark[] {
  const fonts = new Set(notes.filter(({ letters: [first, ...rest] }) => /\d/.test(first.c) && first.size < mainSize([first, ...rest]) * 0.9).map(({ letters: [first] }) => first.font));
  const others = found.filter((mark) => !fonts.has(mark.look.replace(/^\d+ /, "")));
  return others.some(({ look }) => look && look !== ANY) ? others : found;
}

/**
 * Cuts a section or a page of a Bible at its verse numbers. Nothing says where it starts, so its own numbers have to: they must
 * count on from the first one to the verse that is known to be in it, or name the chapter themselves. Null when they do not.
 */
function splitSection(all: Letter[], size: number, found: Mark[], within: { chapter: number; verse: number } | null): Verse[] | null {
  const starts = new Map<string, { chapter: number; verse: number; named: boolean }>();
  for (const look of new Set(found.map((n) => n.look))) {
    const first = found.find((n) => n.look === look)!;
    // Some books print no number at the first verse of a chapter.
    for (const verse of first.verse === 2 ? [2, 1] : [first.verse]) {
      const add = (chapter: number, named: boolean) => { if (chapter > 0) starts.set(`${chapter}:${verse}`, { chapter, verse, named }); };
      if (within && first.chapter === null) for (const back of [0, 1, 2]) add(within.chapter - back, false);
      // The numbers before the start of chapter 9 are those of chapter 8.
      const next = found.find((n) => n.at > first.at && n.chapter !== null && n.verse === 1);
      if (first.chapter !== null) add(first.chapter, true);
      else if (next) add(next.chapter! - 1, true);
    }
  }
  const lists = [...starts.values()].map(({ chapter, verse, named }) => ({ named, verses: splitVerses(all, size, found, chapter, verse) ?? [], chapter, verse }))
    .filter(({ verses: [first], chapter, verse }) => first?.chapter === chapter && first.verse === verse).sort((a, b) => b.verses.length - a.verses.length);
  const holds = ({ verses }: { verses: Verse[] }) => within !== null && verses.some((v) => v.chapter === within.chapter && v.verse <= within.verse && within.verse <= (v.to ?? v.verse));
  // A long section is not read to its end, and then the known verse can be further on.
  return (lists.find(holds) ?? lists.find((list) => list.named && list.verses.length > 2))?.verses ?? null;
}

/** Cuts Bible text at its verse numbers: numbers that look alike and count on from the first verse. Null when the book has none. */
function splitVerses(all: Letter[], size: number, found: Mark[], chapter: number, verse: number): Verse[] | null {
  // Marks of notes are numbers too. The verses are the look that counts on for longest.
  const count = (look: string) => {
    const list: Mark[] = [];
    let now = { chapter, verse: verse - 1 };
    const alike = found.filter((n) => !n.look || n.look === ANY || n.look === look);
    // Some Bibles leave verses out. The numbers after that have to count on again, and the missing one may not come later.
    const jumps = (i: number) => {
      const n = alike[i], next = alike[i + 1];
      return look !== "line" && n.look === look && (n.chapter ?? now.chapter) === now.chapter && n.verse > now.verse + 2 && n.verse <= now.verse + LEFT_OUT
        && !!next && next.look === look && next.chapter === null && next.verse === (n.to ?? n.verse) + 1 && !alike.slice(i).some((other) => other.look === look && other.chapter === null && other.verse > now.verse && other.verse < n.verse);
    };
    for (const [i, n] of alike.entries()) {
      // The number of the first verse can still follow, behind the title of a psalm.
      const last = list[list.length - 1];
      if (last && !last.look && n.look && n.verse === 1 && (n.chapter ?? last.chapter) === last.chapter) { list[list.length - 1] = { ...n, chapter: last.chapter }; continue; }
      // Some books print no number at the first verse of a chapter.
      if (!last && n.look && n.verse === verse + 1 && verse === 1 && /\p{L}/u.test(say(all.slice(0, n.at)))) { list.push({ at: 0, end: 0, chapter, verse, look: "" }); now = { chapter, verse }; }
      const next = n.chapter === null || n.chapter === now.chapter ? now.chapter : n.chapter;
      // The text can start in the middle of verses that are printed together.
      const holds = !list.length && n.verse < verse && verse <= (n.to ?? 0);
      if (next === now.chapter ? holds || n.verse === now.verse + 1 || (list.length > 0 && (n.verse === now.verse + 2 || jumps(i))) : next === now.chapter + 1 && n.verse === 1) { list.push(n); now = { chapter: next, verse: n.to ?? n.verse }; }
    }
    return list;
  };
  const best = [...new Set(found.map((n) => n.look))].sort((a, b) => Number(a === "line") - Number(b === "line")).map(count).sort((a, b) => b.length - a.length)[0];
  // An export can end with the heading of the next chapter, without any of its text.
  while (best?.length > 1 && !best[best.length - 1].look && !/\p{L}/u.test(say(all.slice(best[best.length - 1].end)))) all = all.slice(0, all.lastIndexOf(all[best.pop()!.at]));
  if (!best?.length) {
    // The number at the very start tells which verse this is instead.
    const other = found.find((n) => n.look && !say(all.slice(0, n.at)).trim());
    return other ? [{ chapter: other.chapter ?? chapter, verse: other.verse, ...(other.to ? { to: other.to } : {}), heading: null, letters: all.slice(other.end) }] : null;
  }
  let now = chapter;
  const list = best.map((n, i) => {
    now = n.chapter ?? now;
    return { chapter: now, verse: n.verse, to: n.to, heading: null as Letter[] | null, letters: all.slice(n.end, best[i + 1]?.at) };
  });
  // A heading above a verse stands at the end of the verse before it.
  const cut = (part: Letter[]): [Letter[], Letter[]] => {
    let at = part.length;
    for (;;) {
      const text = say(part.slice(0, at)).replace(/\s+$/, ""), from = text.lastIndexOf("\n") + 1, line = part.slice(from, text.length);
      if (!line.length || (from === 0 && part !== lead) || !(mainSize(line) > size * 1.1 || line.every((l) => bold(l) || !l.c.trim()))) return [part.slice(0, at), part.slice(at)];
      at = from;
      if (from === 0) return [[], part];
    }
  };
  const lead = all.slice(0, best[0].at);
  if (say(lead).trim()) list[0].heading = lead;
  list.forEach((v, i) => {
    const [own, heading] = cut(v.letters);
    v.letters = own;
    if (heading.length && list[i + 1]) list[i + 1].heading = heading;
  });
  return list;
}
