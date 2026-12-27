import { describe, expect, it } from "vitest";
import { around, findSnippet, likeness, parseResults, readSource, type SeenLine } from "../../src/library/results.js";

const BOOKS = new Map([
  ["LLS:DICT", "The Test Dictionary"],
  ["LLS:COMM", "A Commentary on Everything, Old and New"],
  ["LLS:ONE", "Letters"],
  ["LLS:TWO", "Letters"],
  ["LLS:COURSE", "Walking Well: A First Course"],
  ["LLS:COURSEVIDEO", "Walking Well: A First Course (Videos)"],
  ["LLS:NAMED", "The Plain Bible (TPB)"],
]);
type Ink = SeenLine["ink"];
const BLUE: Ink = [71, 151, 255], WHITE: Ink = [240, 240, 243], GREY: Ink = [145, 156, 174];
const line = (text: string, y: number, ink: Ink = WHITE, x = 23): SeenLine => ({ text, box: [x, y, 200, 14], ink });
const head = (count: string) => [line("All Books", 10, WHITE, 10), line("Group by: Library", 49, WHITE, 12), line("Book Author Type", 49, BLUE, 134), line(`v Downloaded Books ${count}`, 85, WHITE, 9)];
/** A result as Logos draws it: 100 points high. */
const SAID = ["", "bread and olives on the table", "seven ships left the harbour", "nobody knew the old song", "a letter came in the winter"];
const result = (n: number, y: number, source = `The Test Dictionary, p ${n} (1 time)`) => [line(`Heading number ${n}`, y, BLUE), line(`${SAID[n]} that go on`, y + 23), line("and end on a second line...", y + 41), line(source, y + 65, GREY)];

describe("the list of search results", () => {
  it("takes a screen apart into results, with book, place and hits", () => {
    const list = parseResults([[...head("58 results"), ...result(1, 119), ...result(2, 219, "A Commentary on Everything, Old and New, Ex 24:1–8, pp 78-79 (1,204 times)")]], BOOKS);
    expect(list).toMatchObject({ total: 58, unread: 0, joined: true });
    expect(list.results).toHaveLength(2);
    expect(list.results[0]).toMatchObject({ rank: 1, heading: "Heading number 1", snippet: { kind: "approximate_snippet", text: "bread and olives on the table that go on and end on a second line..." }, resourceId: "LLS:DICT", hits: 1, places: [{ kind: "page", page: "1" }], link: "logosres:LLS%3ADICT;ref=page.p_1" });
    expect(list.results[1]).toMatchObject({ resourceId: "LLS:COMM", hits: 1204, places: [{ kind: "page", page: "78" }, { kind: "page", page: "79" }, { kind: "bible", reference: "Ex 24:1-8" }] });
    expect(list.results[1].at).toEqual({ screen: 0, from: 226, to: 291, line: "A Commentary on Everything, Old and New, Ex 24:1–8, pp 78-79 (1,204 times)" });
  });

  it("knows how many there are, that there are none, and when Logos does not say", () => {
    expect(parseResults([[...head("1,058 results"), ...result(1, 119)]], BOOKS).total).toBe(1058);
    expect(parseResults([[...head("Results 1-100"), ...result(1, 119)]], BOOKS).total).toBeNull();
    expect(parseResults([[...head("no results"), line("No results. Check your spelling.", 131)]], BOOKS)).toMatchObject({ total: 0, unread: 0, results: [] });
  });

  it("does not promote a visible group count to a verified overall result", () => {
    const first = [...head("2 results"), ...result(1, 119), ...result(2, 219)];
    expect(parseResults([first], BOOKS)).not.toHaveProperty("endVerified");
    const second = [...result(2, 40), line("v Cloud Books 1 result", 150, WHITE, 9), ...result(3, 179)];
    expect(parseResults([first, second], BOOKS, true)).toMatchObject({ total: null, joined: true, endVerified: true });
    const mixed = [...first, line("Cloud Books Results 1-100", 320, WHITE, 9), ...result(3, 350)];
    expect(parseResults([mixed], BOOKS, true)).toMatchObject({ total: null, endVerified: true });
  });

  it("joins screens by how far the list moved, and gives each result once", () => {
    const first = [...head("4 results"), ...result(1, 119), ...result(2, 219), ...result(3, 319).slice(0, 2)];
    const second = [...result(1, 0).slice(3), ...result(2, 40), ...result(3, 140), ...result(4, 240)];
    // The end of the first result stands where the list says: 119 + 65 = 184, and 219 became 40.
    second[0] = line(second[0].text, 5, GREY);
    const list = parseResults([first, second], BOOKS);
    expect(list.results.map((r) => [r.rank, r.heading, r.at.screen])).toEqual([[1, "Heading number 1", 0], [2, "Heading number 2", 0], [3, "Heading number 3", 1], [4, "Heading number 4", 1]]);
    expect(list).toMatchObject({ joined: true, unread: 0 });
  });

  it("stops at a screen that does not join the one before it", () => {
    const list = parseResults([[...head("90 results"), ...result(1, 119)], [line("Something else", 40, BLUE), line("that was never on the first screen", 63), line("The Test Dictionary, p 9 (1 time)", 105, GREY)]], BOOKS);
    expect(list.joined).toBe(false);
    expect(list.results).toHaveLength(1);
  });

  it("does not guess how far the list moved when its results are all alike", () => {
    const alike = (y: number) => [line("Bibliography", y, BLUE), line("the same words again", y + 23), line("The Test Dictionary (1 time)", y + 65, GREY)];
    const list = parseResults([[...head("9 results"), ...alike(119), ...alike(219), ...alike(319), ...alike(419)], [...alike(40), ...alike(140), ...alike(240)]], BOOKS);
    expect(list.joined).toBe(false);
    expect(list.results).toHaveLength(4);
  });

  it("counts the lines that belong to no result", () => {
    expect(parseResults([[...head("2 results"), line("A heading with nothing below", 119, BLUE), line("The Test Dictionary, p 4 (1 time)", 184, GREY), ...result(2, 219)]], BOOKS)).toMatchObject({ unread: 2, results: [{ heading: "Heading number 2" }] });
  });

  it("keeps the words in a picture out of the next result", () => {
    const list = parseResults([[...head("2 results"), line("A picture", 119, BLUE), line("words in it", 149, WHITE, 32), line("The Test Dictionary (4 times)", 149, GREY, 335), line("more words in it", 175, WHITE, 32), ...result(2, 219)]], BOOKS);
    expect(list.results.map((r) => r.heading)).toEqual(["A picture", "Heading number 2"]);
    expect(list.results[1].snippet.text).not.toContain("more words");
  });

  it("keeps a result whose heading was not recognised", () => {
    const list = parseResults([[...head("2 results"), ...result(1, 119), ...result(2, 219).slice(1)]], BOOKS);
    expect(list.results[1]).toMatchObject({ heading: "", source: "The Test Dictionary, p 2 (1 time)" });
  });
});

describe("the line that names the book", () => {
  it("never chooses between books with the same title", () => {
    expect(readSource("Letters, Ro 1:16-32, p 58 (1 time)", BOOKS)).toMatchObject({ resourceId: null, candidates: ["LLS:ONE", "LLS:TWO"], title: "Letters", link: null });
  });
  it("prefers the title that is the same to the letter", () => {
    expect(readSource("Walking Well: A First Course (3 times)", BOOKS)).toMatchObject({ resourceId: "LLS:COURSE", places: [] });
    expect(readSource("Walking Well: A First Course (Videos) (3 times)", BOOKS).resourceId).toBe("LLS:COURSEVIDEO");
    expect(readSource("The Plain Bible, 1 Jn 4:17 (4 times)", BOOKS)).toMatchObject({ resourceId: "LLS:NAMED", places: [{ kind: "bible", reference: "1 Jn 4:17" }] });
  });
  it("allows for one letter that was recognised wrongly, and for no other book", () => {
    expect(readSource("A Commentary on Everyth1ng, Old and New, p 3 (1 time)", BOOKS).resourceId).toBe("LLS:COMM");
    expect(readSource("The Best Lexicon, p 3 (1 time)", BOOKS)).toMatchObject({ resourceId: null, candidates: [], title: "The Best Lexicon" });
  });
  it("uses the passage where page numbers begin again in every volume", () => {
    for (const volume of ["V2", "V 2", "Vol. 2"]) expect(readSource(`The Test Dictionary, Heb 7:1-3; ${volume}, pp 797-798 (11 times)`, BOOKS).places).toEqual([{ kind: "bible", reference: "Heb 7:1-3" }]);
  });
  it("leaves out what is too much or unknown", () => {
    expect(readSource("The Test Dictionary, 1 Ki, p xiv (1 time)", BOOKS).places).toEqual([{ kind: "page", page: "xiv" }]);
    expect(readSource("The Test Dictionary, TD 338.2 (6 times)", BOOKS).places).toEqual([]);
  });
});

describe("the text at a result", () => {
  const text = "First words that say nothing.\nHere the quick brown fox jumps over the lazy dog, twice.\nLast words that say nothing.";
  it("is found, also when a letter was recognised wrongly", () => {
    expect(findSnippet(text, "quick brown f0x jumps over the lazy dog, twice...")).toBe(text.indexOf("quick"));
    expect(findSnippet(text, "a quick answer that is not over there")).toBeNull();
    expect(findSnippet(text, "")).toBeNull();
  });
  it("is given with what stands around it", () => {
    const long = `${"before it all. ".repeat(200)}\n${text}\n${"after it all. ".repeat(200)}`, part = around(long, long.indexOf("quick"), 600);
    expect(part.length).toBeLessThanOrEqual(600);
    expect(part).toContain("quick brown fox jumps over the lazy dog, twice.");
    expect(around(text, 30, 600)).toBe(text);
  });
  it("compares letters only", () => {
    expect(likeness("God’s Glory—Now", "God's Glory-Now")).toBe(1);
    expect(likeness("one thing", "quite another")).toBeLessThan(0.3);
  });
});
