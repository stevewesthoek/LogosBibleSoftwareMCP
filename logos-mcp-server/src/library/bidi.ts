/**
 * Puts lines with Hebrew back in the order in which they are read.
 *
 * macOS takes such a line as it stands on the page, and orders it from right to
 * left by the Unicode rules. So words, numbers and commas around Hebrew trade
 * places. The fonts of the line do keep the order of the page. An order is only
 * accepted when the rules lead from it to exactly what macOS gave, and when the
 * Hebrew in it is where the Hebrew font is.
 *
 * Logos sets every Hebrew phrase by itself, one after the other from left to
 * right, and only the phrase itself runs from right to left.
 */

export const HEBREW = /[\u0590-\u05ff\ufb1d-\ufb4f]/;
const MARK = /^\p{Mn}$/u;
/** Accents that stand alone, such as in יˊ, have no direction, and can come from another font than the word. */
const ACCENT = /[\u02b9\u02ba\u02c2-\u02cf\u02d2-\u02df\u02e5-\u02ff]/;

/** A letter with the points that belong to it. */
type Unit<T> = T[];
type Kind = "L" | "R" | "EN" | "S" | "N";

function kindOf(c: string): Kind {
  if (HEBREW.test(c)) return "R";
  if (/[0-9]/.test(c)) return "EN";
  if (/\p{L}|\p{Nl}/u.test(c) && !ACCENT.test(c)) return "L";
  return /[.,:/+\-\u00a0]/.test(c) ? "S" : "N";
}

/** The level of each unit: even runs from left to right, and odd from right to left. */
function levels(kinds: Kind[], base: 0 | 1): number[] {
  const t: Kind[] = [...kinds], start = (base ? "R" : "L") as Kind;
  for (let i = 1; i < t.length - 1; i++) if (t[i] === "S" && t[i - 1] === "EN" && t[i + 1] === "EN") t[i] = "EN";
  let strong = start;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "S") t[i] = "N";
    if (t[i] === "L" || t[i] === "R") strong = t[i];
    else if (t[i] === "EN" && strong === "L") t[i] = "L";
  }
  const side = (k: Kind | undefined): Kind => (k === undefined ? start : k === "EN" ? "R" : k);
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== "N") continue;
    let to = i;
    while (to < t.length && t[to] === "N") to++;
    const before = side(t[i - 1]), after = side(t[to]);
    t.fill(before === after ? before : start, i, to);
    i = to - 1;
  }
  return t.map((k) => (base ? (k === "R" ? 1 : 2) : k === "L" ? 0 : k === "R" ? 1 : 2));
}

/** The order on the screen of what is read, as the places of the units. */
function shown(kinds: Kind[], base: 0 | 1): number[] {
  const level = levels(kinds, base), order = kinds.map((_, i) => i);
  for (let l = Math.max(0, ...level); l > 0; l--) {
    for (let i = 0; i < order.length; i++) {
      if (level[order[i]] < l) continue;
      let to = i;
      while (to < order.length && level[order[to]] >= l) to++;
      order.splice(i, to - i, ...order.slice(i, to).reverse());
      i = to;
    }
  }
  return order;
}

/** With more possible orders than this, a line is left uncertain. */
const MOST = 512;
/**
 * All orders that the rules turn into this one, as places in it.
 *
 * Between two letters of the main direction, one run goes the other way. It
 * holds all letters of the other direction there, and perhaps some of the signs
 * and numbers around them. Every such run is tried.
 */
function origins(target: Kind[], base: 0 | 1): number[][] | null {
  const main: Kind = base ? "R" : "L", other: Kind = base ? "L" : "R", n = target.length;
  // For a line from right to left, everything is turned around first.
  const row = target.map((_, i) => (base ? n - 1 - i : i)), kinds = row.map((i) => target[i]);
  /** Turns a run around. Numbers in it keep their own order. */
  const turned = (list: number[]) => {
    const back = [...list].reverse();
    for (let i = 0; i < back.length; i++) {
      if (target[back[i]] !== "EN") continue;
      let to = i;
      while (to < back.length && (target[back[to]] === "EN" || (target[back[to]] === "S" && to + 1 < back.length && target[back[to + 1]] === "EN"))) to++;
      back.splice(i, to - i, ...back.slice(i, to).reverse());
      i = to;
    }
    return back;
  };
  let found: number[][] = [[]];
  for (let i = 0; i < n; ) {
    if (kinds[i] === main) { found.forEach((f) => f.push(row[i])); i++; continue; }
    let to = i;
    while (to < n && kinds[to] !== main) to++;
    const zone = row.slice(i, to), strong = zone.flatMap((at, k) => (target[at] === other ? [k] : []));
    const options: number[][] = [];
    if (!strong.length) {
      options.push(zone);
      const numbers = zone.flatMap((at, k) => (target[at] === "EN" ? [k] : []));
      if (base && numbers.length) options.push([...zone.slice(0, numbers[0]), ...turned(turned(zone.slice(numbers[0], numbers[numbers.length - 1] + 1)).reverse()).reverse(), ...zone.slice(numbers[numbers.length - 1] + 1)], numbersKept(zone, target));
      if (!base) options.push(turned(zone));
    } else {
      for (let a = 0; a <= strong[0]; a++) for (let b = strong[strong.length - 1]; b < zone.length; b++) {
        const rest = (part: number[]) => (base ? numbersKept(part, target) : part);
        const run = base ? zone.slice(a, b + 1).reverse() : turned(zone.slice(a, b + 1));
        options.push([...rest(zone.slice(0, a)), ...run, ...rest(zone.slice(b + 1))]);
      }
    }
    const next: number[][] = [], seen = new Set<string>();
    const start = i;
    for (const option of options) {
      if (seen.has(option.join())) continue;
      seen.add(option.join());
      // Only the letters on both sides count, so each stretch can be tested by itself.
      const from = start > 0 ? 1 : 0, after = to < n ? 1 : 0;
      const line: Kind[] = [...(from ? [main] : []), ...option.map((at) => target[at]), ...(after ? [main] : [])];
      const places = shown(line, base), inner = places.map((p) => p - from).filter((p) => p >= 0 && p < option.length).map((p) => option[p]);
      const wanted = [...zone].sort((x, y) => x - y);
      if (inner.join() === wanted.join()) next.push(option);
    }
    if (!next.length) return [];
    found = found.flatMap((f) => next.map((o) => [...f, ...o]));
    if (found.length > MOST) return null;
    i = to;
  }
  return found;
}

/** Numbers in a stretch that was turned around are read from left to right all the same. */
function numbersKept(zone: number[], target: Kind[]): number[] {
  const out = [...zone];
  for (let i = 0; i < out.length; i++) {
    if (target[out[i]] !== "EN") continue;
    let to = i;
    while (to < out.length && (target[out[to]] === "EN" || (target[out[to]] === "S" && to + 1 < out.length && target[out[to + 1]] === "EN"))) to++;
    out.splice(i, to - i, ...out.slice(i, to).reverse());
    i = to;
  }
  return out;
}

/** A letter and the font it is set in. */
interface Glyph { c: string; font: string }

/**
 * Every order in which a line with Hebrew can be read, given how macOS ordered it.
 *
 * @param line - The letters of one line as macOS gives them, each with the font that stands at its place on the page.
 * @returns The possible orders. The line is only certain when there is exactly one.
 */
export function readings<T extends Glyph>(line: T[]): T[][] {
  const units: Unit<T>[] = [], fonts = line.map((l) => l.font);
  for (const letter of line) {
    if (units.length && MARK.test(letter.c)) units[units.length - 1].push(letter); else units.push([letter]);
  }
  const kinds = units.map((u) => kindOf(u[0].c)), found = new Map<string, T[]>();
  for (const base of [0, 1] as const) {
    const pages = origins(kinds, base);
    if (!pages) return [];
    for (const page of pages) {
      if (shown(page.map((i) => kinds[i]), base).some((p, i) => page[p] !== i)) continue;
      // Which fonts are for Hebrew, and is there no other letter in them?
      const hebrew = new Set<string>(), other = new Set<string>(), starts: number[] = [];
      let at = 0;
      for (const i of page) {
        starts.push(at);
        for (const { c } of units[i]) { if (kinds[i] === "R") hebrew.add(fonts[at]); else if (/\p{L}/u.test(c) && kinds[i] === "L") other.add(fonts[at]); at++; }
      }
      if ([...hebrew].some((font) => other.has(font))) continue;
      const read: number[] = [];
      for (let i = 0; i < page.length; ) {
        let to = i;
        const within = (k: number) => k < page.length && (hebrew.has(fonts[starts[k]]) || (ACCENT.test(units[page[k]][0].c) && (hebrew.has(fonts[starts[k] - 1]) || hebrew.has(fonts[starts[k] + 1]))));
        while (within(to)) to++;
        read.push(...(to > i ? numbersKept(page.slice(i, to).reverse(), kinds) : [page[i]]));
        i = Math.max(to, i + 1);
      }
      const letters = read.flatMap((i) => units[i]).map((l, i) => ({ ...l, font: fonts[i] }));
      found.set(letters.map((l) => l.c).join(""), letters);
    }
  }
  // No line has a comma that sticks to the word behind it, or a space inside its brackets.
  const odd = (text: string) => (text.match(/(?:^|\s)[.,;:!?)\]](?=[^\s.,;:!?)\]])|[(\[]\s|\s[)\]]/g) ?? []).length;
  const least = Math.min(...[...found.keys()].map(odd));
  return [...found].filter(([text]) => odd(text) === least).map(([, letters]) => letters);
}

/**
 * Takes out the spaces that macOS sees inside a Hebrew word, where a letter and its vowel leave a gap.
 *
 * A Hebrew word cannot end in most letters with a vowel under them, or be one
 * letter with a vowel. Such a space is never real. After the few letters that a
 * word can end in this way, only a word that is known can tell.
 *
 * @param known - How a word is written, such as the headword of an article.
 */
export function mendSpaces<T extends { c: string }>(line: T[], known = ""): { line: T[]; sure: boolean } {
  const bare = (text: string) => text.normalize("NFKC").replace(/ /g, "");
  const text = line.map((l) => l.c).join(""), out = new Set<number>();
  let sure = true;
  for (const match of text.matchAll(/(?<=[(\[]) (?=[\u05d0-\u05ea])|(?<=[\u0591-\u05f4]) (?=[)\]])/g)) out.add(match.index);
  for (const match of text.matchAll(/[\u0591-\u05f4\ufb1d-\ufb4f]+(?: [\u0591-\u05f4\ufb1d-\ufb4f]+)+/g)) {
    const [run] = match, from = match.index;
    const spaces = [...run.matchAll(/[\u05b0-\u05bc\u05c7\ufb2a-\ufb4e] /g)].map((m) => m.index + 1);
    if (known.trim() && bare(run) === bare(known)) {
      if (!known.trim().includes(" ")) spaces.forEach((i) => out.add(from + i));
      continue;
    }
    for (const i of spaces) {
      const word = run.slice(run.lastIndexOf(" ", i - 1) + 1, i).normalize("NFKD"), [last] = word.match(/[\u05d0-\u05ea][^\u05d0-\u05ea]*$/) ?? [""];
      if (!/[\u05b0-\u05bb\u05c7]/.test(last)) continue;
      const ends = word !== last && (/^[ךת][\u05bc]?[\u05b0\u05b8]|^[ךת][\u05b0\u05b8]\u05bc?|^[חעה][\u05bc]?\u05b7|^[^\u05b0-\u05bb]\u05bc?\u05b0/.test(last));
      if (ends) sure = false; else out.add(from + i);
    }
  }
  return { line: line.filter((_, i) => !out.has(i)), sure };
}
