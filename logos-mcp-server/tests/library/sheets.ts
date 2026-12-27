import type { Piece, Run, Sheet, Word } from "../../src/library/text.js";

type Part = [text: string, size: number, font?: string];
export interface Look { /** Leaves the places of the words out, as macOS does on a page with Hebrew. */ blind?: boolean; /** What the pieces lack, although the page has it. */ lost?: string }

/** A page of an export as the helper gives it: each line is a list of parts with their size. A letter is half as wide as high. */
export function sheet(lines: Part[][], citation: string, { blind = false, lost = "" }: Look = {}): Sheet {
  const runs: Run[] = [], pieces: Piece[] = [];
  let y = 100;
  const add = (parts: Part[]) => {
    const high = Math.max(...parts.map((p) => p[1])), words: Word[] = [];
    let text = "", x = 50;
    for (const [part, size, font = "Serif"] of parts) {
      runs.push([part, size, font]);
      for (const [word] of part.matchAll(/ |[^ ]+/g)) {
        const own = lost && word.endsWith(lost) ? word.slice(0, -lost.length) : word;
        if (word !== " " && own) words.push([text.length, own.length, x, y, own.length * size * 0.5, blind ? 0 : high]);
        text += own;
        x += word.length * size * 0.5;
      }
    }
    runs.push(["\n", high, "Serif"]);
    pieces.push({ text: text.trimEnd(), frame: [50, y, x - 50, high], words: words.map((w) => (blind ? [w[0], w[1], 0, 0, 0, 0] : w)) });
    y += high * 1.5;
  };
  lines.forEach(add);
  y = 700;
  add([[citation, 8]]);
  y = 700 + 8;
  add([["Exported from Logos Bible Study, today.", 8]]);
  return { runs, pieces };
}
