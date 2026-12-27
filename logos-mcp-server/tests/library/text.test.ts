import { describe, expect, it } from "vitest";
import { mendSpaces, readings } from "../../src/library/bidi.js";
import { assemble } from "../../src/library/text.js";
import { sheet } from "./sheets.js";

// All texts here are made up.
const CITATION = "Writer, A. (2020). The Test Bible. Press.";
type Lines = Parameters<typeof sheet>[0];
const bible = (lines: Lines, start: { chapter?: number; verse?: number } = {}) => assemble([sheet(lines, CITATION)], { bible: true, ...start });
const book = (lines: Lines, known = "") => assemble([sheet(lines, CITATION)], { bible: false, known });

describe("the text of a page", () => {
  it("has the citation apart from the text", () => {
    expect(book([[["One line.", 12]]])).toMatchObject({ text: "One line.", citation: CITATION, notes: [], verses: [], uncertain: [] });
  });
  it("writes joined letters as the book has them, and leaves everything else alone", () => {
    expect(book([[["The ﬁrst oﬀer, eﬃcient; ‘naïve’ — 1–2 𝔓", 12]]]).text).toBe("The first offer, efficient; ‘naïve’ — 1–2 𝔓");
  });
  it("writes the other form of the Hebrew ayin as the letter itself", () => {
    expect(book([[["The word \ufb20\u05dd here", 12]]]).text).toBe("The word \u05e2\u05dd here");
  });
  it("puts back what the pieces lack", () => {
    const page = sheet([[["It was so. And", 12]], [["then it ended.", 12]]], CITATION, { lost: "." });
    expect(page.pieces[0].text).not.toContain(".");
    expect(assemble([page], { bible: false }).text.replace(/\s+/g, " ")).toBe("It was so. And then it ended.");
  });
  it("orders words by where they stand, and not by when they come", () => {
    const page = sheet([[["alpha beta gamma delta", 12]]], CITATION), [first] = page.pieces;
    const [a, b, c, d] = first.words, texts = (w: typeof a) => first.text.slice(w[0], w[0] + w[1]);
    // The page gives "gamma delta" before "alpha beta".
    page.pieces.splice(0, 1, ...[[c, d], [a, b]].map(([p, q]) => ({ text: `${texts(p)} ${texts(q)}`, frame: first.frame, words: [[0, p[1], ...p.slice(2)], [p[1] + 1, q[1], ...q.slice(2)]] as typeof first.words })));
    page.runs[0][0] = "gamma delta alpha beta";
    expect(assemble([page], { bible: false })).toMatchObject({ text: "alpha beta gamma delta", uncertain: [] });
  });
  it("keeps raised numbers in a book, and says so when something could not be placed", () => {
    expect(book([[["The witness 𝔓", 12], ["46", 7], [" has it, as it should be.", 12]]]).text).toBe("The witness 𝔓⁴⁶ has it, as it should be.");
    const page = sheet([[["Some text", 12]]], CITATION);
    page.pieces[0].words = page.pieces[0].words.slice(0, 1).concat([[0, 4, 200, 100, 24, 12]]);
    expect(assemble([page], { bible: false }).uncertain).not.toEqual([]);
  });
  it("sets commas and dots next to the Greek word they belong to", () => {
    expect(book([[["λόγος , καὶ θεοῦ · ὅτι", 12]]]).text).toBe("λόγος, καὶ θεοῦ· ὅτι");
  });
});

describe("Bible text", () => {
  it("is cut at its verse numbers, without the marks of notes", () => {
    const found = bible([[["1 ", 9], ["In a", 12], ["a", 7], [" garden, 40 trees stood.", 12]], [["2 ", 9], ["The LORD", 12], [" saw 3 of them.", 12]]], { chapter: 4 });
    expect(found.verses).toEqual([{ chapter: 4, verse: 1, text: "In a garden, 40 trees stood." }, { chapter: 4, verse: 2, text: "The LORD saw 3 of them." }]);
    expect(found.uncertain).toEqual([]);
  });
  it("tells notes from the text, also when they are longer than the text", () => {
    const notes: Lines = [[["a ", 7.5], ["See the long note on gardens, and all that was said of them there.", 10.5]], [["b ", 7.5], ["Or trees, as older books have it in more places than one can count.", 10.5]]];
    const found = bible([[["1 ", 9], ["In ", 12], ["a", 8.5], ["a garden stood ", 12], ["b", 8.5], ["oaks.", 12]], ...notes], { chapter: 4 });
    expect(found.verses).toEqual([{ chapter: 4, verse: 1, text: "In a garden stood oaks." }]);
    expect(found.notes.join(" ")).toMatch(/^a See .* there\. b Or trees/);
    // In another book, a number needs more text above it, because verses under a heading have numbers too.
    const plain = "Of gardens much was written in the old days, and little of it is still read by anyone now.";
    expect(book([[[plain, 12], ["1", 8.5]], ...notes.map((line, i): Lines[number] => (i ? line : [["1 ", 7.5], line[1]]))])).toMatchObject({ text: `${plain}¹`, notes: [expect.stringMatching(/^1 See/)] });
  });
  it("does not count the marks of notes as verses, however many there are", () => {
    const mark = (n: number): Lines[number][number] => [String(n), 9, "Serif-Italic"];
    const lines: Lines = [[["1 ", 9, "Serif-Bold"], ["First ", 12], mark(1), ["words ", 12], mark(2), ["here.", 12]], [["2 ", 9, "Serif-Bold"], ["Second ", 12], mark(3), ["words.", 12]]];
    const notes: Lines = [1, 2, 3].map((n) => [[`${n} `, 8, "Serif-Italic"], ["Or so", 10.5]]);
    const found = bible([...lines, ...notes], { chapter: 4 });
    expect(found.verses).toEqual([{ chapter: 4, verse: 1, text: "First words here." }, { chapter: 4, verse: 2, text: "Second words." }]);
    expect(found.notes.join(" ")).toBe("1 Or so 2 Or so 3 Or so");
    // Where both look the same, the numbers of the verses still count.
    const alike = bible([...lines.map((line) => line.map(([text, size]): Lines[number][number] => [text, size]).filter(([text]) => !/^\d$/.test(text))), [["1 ", 8], ["Or so", 10.5]]], { chapter: 4 });
    expect(alike.verses.map((v) => v.verse)).toEqual([1, 2]);
  });
  it("never takes the text under a larger heading for its notes", () => {
    const verses: Lines = [[["1 ", 8], ["First words of a verse that is long enough.", 12]], [["2 ", 8], ["Second words of a verse that is long enough.", 12]]];
    for (const heading of [[["A garden", 14]], [["A garden", 14], ["1", 9]], [["A garden", 14], ["a", 9]]] as Lines) {
      const found = bible([heading, ...verses], { chapter: 4 });
      expect(found.verses.map((v) => v.text)).toEqual(["First words of a verse that is long enough.", "Second words of a verse that is long enough."]);
      expect(found.notes).toEqual([]);
    }
  });
  it("keeps words in small capitals", () => {
    expect(bible([[["1 ", 9], ["The L", 12], ["ORD", 9], [" is good.", 12]]]).verses[0].text).toBe("The LORD is good.");
  });
  it.each([["4", 24], ["4.1", 9], ["4:1", 9]])("knows the first verse by “%s”", (number, size) => {
    const found = bible([[[`${number} `, size], ["First words.", 12]], [["2 ", 9], ["Second words.", 12]]], { chapter: 4 });
    expect(found.verses.map((v) => [v.chapter, v.verse, v.text])).toEqual([[4, 1, "First words."], [4, 2, "Second words."]]);
  });
  it("knows numbers that look like the text, but only at the start of a line", () => {
    const found = bible([[["1 There were 2 trees", 12]], [["2 and 3 men.", 12]]], { chapter: 4 });
    expect(found.verses.map((v) => [v.verse, v.text])).toEqual([[1, "There were 2 trees"], [2, "and 3 men."]]);
  });
  it("goes on into the next chapter", () => {
    const found = bible([[["31 ", 9], ["The end.", 12]], [["2 ", 24], ["A start.", 12]], [["2 ", 9], ["More.", 12]]], { chapter: 1, verse: 31 });
    expect(found.verses.map((v) => `${v.chapter}:${v.verse}`)).toEqual(["1:31", "2:1", "2:2"]);
  });
  it("knows a first number that is bold, unlike the others", () => {
    const found = bible([[["5.1 ", 9, "Serif-Bold"], ["First.", 12]], [["2 ", 9], ["Second.", 12]], [["3 ", 9], ["Third.", 12]]], { chapter: 5 });
    expect(found.verses).toEqual([{ chapter: 5, verse: 1, text: "First." }, { chapter: 5, verse: 2, text: "Second." }, { chapter: 5, verse: 3, text: "Third." }]);
  });
  it("does not take a reference in a heading for a verse", () => {
    const found = bible([[["7 ", 9], ["First.", 12]], [["A New Day (6:1-11)", 12, "Serif-Bold"]], [["8 ", 9], ["Second.", 12]]], { chapter: 5, verse: 7 });
    expect(found.verses.map((v) => [v.chapter, v.verse, v.text])).toEqual([[5, 7, "First."], [5, 8, "Second."]]);
  });
  it.each(["1 Th 1:1 ", "Ge 1:1 "])("leaves out the name of the book in “%s”", (name) => {
    const found = bible([[[name, 12, "Serif-Bold"], ["First.", 14]], [["2 ", 12, "Serif-Bold"], ["Second.", 14]]]);
    expect(found.verses.map((v) => [v.chapter, v.verse, v.text])).toEqual([[1, 1, "First."], [1, 2, "Second."]]);
    expect(found.text).toBe("1\u00a0First.\n2\u00a0Second.");
  });

  describe("of a section, which starts at a verse that is not known", () => {
    const section = (lines: Lines, within: { chapter: number; verse: number } | null) => assemble([sheet(lines, CITATION)], { bible: true, within }), at = (found: ReturnType<typeof section>) => found.verses.map((v) => `${v.chapter}:${v.verse}`);
    const small = (number: number): Lines[number] => [[`${number} `, 9], ["Some words.", 12]];
    it("counts from the numbers that are there to the verse that is known", () => {
      expect(at(section([small(28), small(29), small(30)], { chapter: 8, verse: 30 }))).toEqual(["8:28", "8:29", "8:30"]);
      const crossing: Lines = [small(38), small(39), [["9 ", 24], ["Some words.", 12]], small(2)];
      for (const within of [{ chapter: 8, verse: 39 }, { chapter: 9, verse: 2 }]) expect(at(section(crossing, within))).toEqual(["8:38", "8:39", "9:1", "9:2"]);
    });
    it("believes a chapter that the book names", () => {
      const lines: Lines = [[["33:1 ", 9], ["Some words.", 12]], small(2), small(3)];
      for (const within of [null, { chapter: 33, verse: 2 }, { chapter: 33, verse: 20 }]) expect(at(section(lines, within))).toEqual(["33:1", "33:2", "33:3"]);
    });
    it("counts back from the next chapter, for a page that starts in the middle of one", () => {
      expect(at(section([small(24), small(25), [["137 ", 24], ["Some words.", 12]], small(2)], null))).toEqual(["136:24", "136:25", "137:1", "137:2"]);
    });
    it("gives no numbers when it cannot be certain", () => {
      for (const within of [null, { chapter: 8, verse: 50 }]) {
        const found = section([small(28), small(29), small(30)], within);
        expect(found.verses).toEqual([]);
        expect(found.uncertain).toEqual(["Which verses these are is not certain, so they have no numbers."]);
      }
    });
  });
  it("says so when there are no verse numbers", () => {
    const found = bible([[["Jesus wept.", 12]]], { chapter: 11, verse: 35 });
    expect(found.verses).toEqual([]);
    expect(found.uncertain).toHaveLength(1);
  });
});

/** What macOS gives: these letters, with the fonts as they stand on the page (h is Hebrew). */
const given = (text: string, fonts: string) => [...text].map((c, i) => ({ c, font: fonts[i] }));
const read = (text: string, fonts: string) => readings(given(text, fonts)).map((line) => line.map((l) => l.c).join(""));

describe("lines with Hebrew", () => {
  it.each([
    [".עבר ברית", "hhhhhhhh.", ["עבר ברית."]],
    ["see (|| 2 .)סוד. more", "........hhh..........", ["see (|| סוד). 2. more"]],
    ["ab (vid. אות). c. de", ".........hhh........", ["ab (vid. אות). c. de"]],
    ["one הגביר ;באו בברית. two", "....hhhhhhhhh..hhhhh.....", ["one באו בברית; הגביר. two"]],
  ])("are read in the order of the book: %s", (text, fonts, expected) => {
    expect(read(text, fonts)).toEqual(expected);
  });
  it("have no reading when the fonts contradict it", () => {
    expect(read("one ברית two", "hhhh........")).toEqual([]);
  });
  const mend = (text: string, known = "") => { const { line, sure } = mendSpaces([...text].map((c) => ({ c })), known); return [line.map((l) => l.c).join(""), sure]; };
  it("lose the gaps inside a word, but never one that may be real", () => {
    expect(mend("בְּ רִ ית", "בְּרִית")).toEqual(["בְּרִית", true]);
    expect(mend("נַ חֲ מוּ עַם")).toEqual(["נַחֲמוּ עַם", true]);
    expect(mend("כָּרַתָּ בְּרִית")).toEqual(["כָּרַתָּ בְּרִית", false]);
    expect(mend("כרת ברית")).toEqual(["כרת ברית", true]);
  });
  it("are marked as uncertain when the page leaves room for doubt", () => {
    const page = sheet([[["one ", 12], ["ברית", 12, "Serif"], [" two", 12]]], CITATION, { blind: true });
    expect(assemble([page], { bible: false }).uncertain).toHaveLength(1);
  });
});
