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
