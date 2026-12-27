import { execFileSync } from "child_process";
import { existsSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LibraryReader, type HelperReply, type ReaderDeps } from "../../src/library/reader.js";
import { LIBRARY_CONTROL, READER_SOURCE } from "../../src/library/reader-helper.js";
import { SEARCH_SOURCE } from "../../src/library/search-helper.js";
import type { SeenLine } from "../../src/library/results.js";
import { buildSwift } from "../../src/writer/swift-build.js";
import type { HistoryTarget } from "../../src/types.js";
import { sheet } from "./sheets.js";

const canBuild = process.platform === "darwin" && existsSync("/usr/bin/swiftc");
const OWN = "10,43;150,43", SEARCH = "290,43", BOOK = "500,43", WITH_SEARCH = `${OWN};${SEARCH}`;
const line = (text: string, y: number, ink: SeenLine["ink"] = [240, 240, 243], x = 23): SeenLine => ({ text, box: [x, y, 200, 14], ink });
const row = (y: number, heading: string, snippet: string, source: string) => [line(heading, y, [71, 151, 255]), line(snippet, y + 23), line(source, y + 65, [145, 156, 174])];
const LIST = [[
  line("v Downloaded Books 3 results", 85, undefined, 9),
  ...row(119, "On bread", "bread and olives on the table", "The Test Handbook, p 12 (1 time)"),
  ...row(219, "On ships", "seven ships left the harbour", "The Test Dictionary (2 times)"),
  ...row(319, "On songs", "nobody knew the old song", "Letters, p 5 (1 time)"),
]];
const page = (text: string, citation: string) => sheet([[[text, 12]]], citation);
const BREAD = page("They set bread and olives on the table that night.", "The Test Handbook. (2020). Press.");
const SHIPS = page("Of ships. At dawn seven ships left the harbour again.", "The Test Dictionary. (2020). Press.");

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "logos-search-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fakeLogos(change: { answers?: Record<string, HelperReply[]>; text?: ReturnType<typeof page>; place?: string; opened?: string[]; contents?: object } = {}) {
  const steps: string[] = [], asked: Record<string, string>[] = [], links: string[] = [];
  let clock = 0, followed = false;
  const special = (command: string) => change.answers?.[command]?.shift();
  const done = { outcome: "done", detail: "" };
  const deps: ReaderDeps = {
    dir,
    helper: async (command, request = {}) => {
      steps.push(command === "close" ? `close all but ${request.mine ? `not ${request.mine}` : request.tabs}` : command);
      const answer = special(command);
      if (answer) return answer;
      if (command === "open") { links.push(request.link); followed = false; return { ...done, tabs: OWN, away: "", epoch: "0:0:0:0" }; }
      if (command === "tab") return { ...done, added: 1, mine: followed ? BOOK : SEARCH };
      if (command === "read") return { ...done, ...(request.contents ? change.contents : {}), place: change.place ?? "", pages: 1, sheets: [change.text ?? SHIPS] };
      return done;
    },
    searcher: async (command, request = {}) => {
      steps.push(command);
      asked.push(request);
      const answer = special(command);
      if (answer) return answer;
      if (command === "results") return { ...done, scope: ["All Books"], mode: "Precise", pages: LIST, endVerified: true };
      if (command === "choose") { followed = true; return { ...done, tabs: WITH_SEARCH, epoch: "0:0:0:0" }; }
      return done;
    },
    watch: (target: HistoryTarget) => async () => target.kind === "search" || (target.kind === "resource" && (change.opened ?? ["LLS:DICT"]).includes(target.resourceId)),
    library: () => new Map([
      ["LLS:HAND", { title: "The Test Handbook", type: "text.monograph", authors: "" }],
      ["LLS:DICT", { title: "The Test Dictionary", type: "text.monograph.dictionary", authors: "", headword: true }],
      ["LLS:BIBLE", { title: "The Test Bible", type: "text.monograph.bible", authors: "" }],
      ["LLS:ONE", { title: "Letters", type: "text.monograph", authors: "" }],
      ["LLS:TWO", { title: "Letters", type: "text.monograph", authors: "" }],
    ]),
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
  };
  return { reader: new LibraryReader(deps), steps, asked, links };
}
const IN_USE = { outcome: "in_use", detail: "Logos is being used" };
const failing = (work: Promise<unknown>) => work.then(() => "done", (error: { code?: string }) => error.code);

describe("searching the library", () => {
  it("opens the search in a tab of its own, reads the list, and closes the tab", async () => {
    const { reader, steps, links } = fakeLogos();
    const found = await reader.search("  old   bread ");
    expect(found).toMatchObject({ query: "old bread", total: 3, scope: ["All Books"], joined: true, unread: 0, tidied: true });
    expect(found.results.map((r) => r.resourceId)).toEqual(["LLS:HAND", "LLS:DICT", null]);
    expect(links).toEqual(["logos4:Search;kind=Books;q=old%20bread"]);
    expect(steps).toEqual(["prepare", "open", "tab", "results", `close all but not ${SEARCH}`]);
    await reader.search("again");
    expect(steps.filter((step) => step === "prepare")).toHaveLength(1);
  });

  it("opens nothing when it may not see the window, or has nothing to look for", async () => {
    const { reader, steps } = fakeLogos({ answers: { prepare: [{ outcome: "no_permission", detail: "" }] } });
    expect(await failing(reader.search("bread"))).toBe("no_permission");
    expect(steps).toEqual(["prepare"]);
    expect(() => reader.search("  ")).toThrow(/between 1 and 200/);
    expect(() => reader.search("x".repeat(201))).toThrow(/between 1 and 200/);
  });

  it("does not take part in a search that adds text made by AI", async () => {
    const { reader, steps } = fakeLogos({ answers: { results: [{ outcome: "done", detail: "", scope: [], mode: "fi! Smart v", pages: LIST }] } });
    expect(await failing(reader.search("bread"))).toBe("smart_search");
    expect(steps.at(-1)).toBe(`close all but not ${SEARCH}`);
  });

  it("closes its tab when the list cannot be read", async () => {
    const { reader, steps } = fakeLogos({ answers: { results: [{ outcome: "not_done", detail: "Logos did not finish this search" }] } });
    expect(await failing(reader.search("bread"))).toBe("not_read");
    expect(steps.at(-1)).toBe(`close all but not ${SEARCH}`);
  });
});

describe("the source text at a result", () => {
  it("comes from the page that the result names, with the words around it", async () => {
    const { reader, steps } = fakeLogos({ text: BREAD, place: "Page 12", opened: ["LLS:HAND"] });
    const [first] = (await reader.search("bread")).results;
    expect(await reader.readResult("bread", first)).toMatchObject({ resourceId: "LLS:HAND", place: "Page 12", matched: true, context: "They set bread and olives on the table that night.", tidied: true });
    expect(steps).not.toContain("choose");
  });

  it("is reached from the list when the result names no place, and closes both tabs, the book first", async () => {
    const { reader, steps, asked } = fakeLogos();
    const second = (await reader.search("ships")).results[1];
    steps.length = 0;
    expect(await reader.readResult("ships", second)).toMatchObject({ resourceId: "LLS:DICT", kind: "source_text", place: "", matched: true, identifiedBy: "citation", tidied: true });
    expect(steps).toEqual(["open", "tab", "choose", "tab", "read", `close all but not ${BOOK}`, `close all but not ${SEARCH}`]);
    expect(asked.at(-1)).toEqual({ query: "ships", pages: "1", from: "226", to: "291", line: "The Test Dictionary (2 times)", heading: "On ships", historyConfirmed: "yes" });
  });

  it("is named by its own heading, and never by the one that was recognised", async () => {
    const text = sheet([[["On Ships", 14]], [["Seven ships left the harbour.", 12]]], "The Test Dictionary. (2020). Press.");
    const { reader } = fakeLogos({ text });
    expect(await reader.readResult("ships", (await reader.search("ships")).results[1])).toMatchObject({ place: "On Ships", link: "logosres:LLS%3ADICT", linkOpens: "book" });
  });

  it("is the section with the heading that was found, also when its page starts in the section before", async () => {
    const at = async (section: string) => {
      const { reader, steps } = fakeLogos({ text: BREAD, place: "Page 12", opened: ["LLS:HAND"], contents: { section, under: ["More bread"] } });
      const [first] = (await reader.search("bread")).results;
      steps.length = 0;
      return { text: await reader.readResult("bread", first, { scope: "section" }).catch((error) => ({ code: error.code })), followed: steps.includes("choose") };
    };
    const [{ heading }] = (await fakeLogos().reader.search("bread")).results;
    expect(await at(heading)).toMatchObject({ followed: false, text: { section: heading, under: ["More bread"] } });
    expect(await at("Of something else entirely")).toMatchObject({ followed: true, text: { code: "wrong_place" } });
  });

  it("comes with a link to the place that Logos named, and not to the search", async () => {
    for (const [place, link] of [["Page 7", "ref=page.p_7"], ["Ezra 3:4", "ref=bible.Ezr3.4"], ["Ship", "hw=Ship"]]) {
      const { reader } = fakeLogos({ place });
      expect(await reader.readResult("ships", (await reader.search("ships")).results[1])).toMatchObject({ place, link: `logosres:LLS%3ADICT;${link}`, linkOpens: "place" });
    }
  });
  it("uses a book-only link for an unsupported search location", async () => {
    const place = "Volume 2, Page 7", { reader } = fakeLogos({ place });
    const [, result] = (await reader.search("ships")).results;
    expect(await reader.readResult("ships", result)).toMatchObject({ place, link: "logosres:LLS%3ADICT", linkOpens: "book" });
  });

  it("keeps the place of the list when Logos names the verse before a chapter, and numbers the verses by it", async () => {
    const { reader } = fakeLogos({ place: "Exodus 32:35", opened: ["LLS:BIBLE"], text: sheet([[["33 ", 24], ["Bread was baked.", 12]], [["2 ", 9], ["Olives were picked.", 12]]], "The Test Bible. (2020). Press.") });
    const [first] = (await reader.search("bread")).results;
    const result = { ...first, title: "The Test Bible", resourceId: "LLS:BIBLE", candidates: ["LLS:BIBLE"], snippet: { ...first.snippet, text: "Olives were picked" }, places: [{ kind: "bible" as const, reference: "Ex 33:2" }] };
    expect(await reader.readResult("bread", result)).toMatchObject({ place: "Ex 33:2", matched: true, verses: [{ chapter: 33, verse: 1, text: "Bread was baked." }, { chapter: 33, verse: 2, text: "Olives were picked." }] });
  });

  it("does not promote a page inferred from the search list to an exact citation", async () => {
    const { reader } = fakeLogos({ place: "Page 12", opened: ["LLS:HAND"], text: BREAD }), [first] = (await reader.search("bread")).results;
    // A 3 that was recognised as an 8.
    for (const page of ["18", "13"]) expect(await reader.readResult("bread", { ...first, resourceId: null, candidates: ["LLS:HAND"], places: [{ kind: "page", page }] })).toMatchObject({ place: "Page 12", link: "logosres:LLS%3AHAND;ref=page.p_12" });
  });

  it("follows the result to its own section, and never gives the one before it instead", async () => {
    const { reader } = fakeLogos({ text: BREAD, place: "Page 12", opened: ["LLS:HAND"], contents: { section: "Chapter 8", under: [] } }), [first] = (await reader.search("bread")).results;
    let texts = 0;
    const { deps } = reader as unknown as { deps: ReaderDeps }, own = deps.helper;
    deps.helper = async (command, request) => { const answer = await own(command, request); return command === "read" && ++texts > 1 ? { ...answer, section: "Chapter 9" } : answer; };
    expect(await reader.readResult("bread", { ...first, heading: "Chapter 9" }, { scope: "section" })).toMatchObject({ section: "Chapter 9" });
  });

  it("tells books with the same title apart by what Logos opened, or refuses", async () => {
    const text = page("And nobody knew the old song.", "Letters. (2020). Press.");
    for (const [opened, outcome] of [[["LLS:TWO"], "LLS:TWO"], [[], "wrong_book"], [["LLS:ONE", "LLS:TWO"], "wrong_book"]] as const) {
      const { reader } = fakeLogos({ text, opened: [...opened] });
      const third = (await reader.search("song")).results[2];
      expect(await reader.readResult("song", third).then((r) => r.resourceId, (e) => e.code)).toBe(outcome);
    }
  });

  it("is refused when the text is from another book", async () => {
    const { reader } = fakeLogos({ text: BREAD });
    expect(await failing(reader.readResult("ships", (await reader.search("ships")).results[1]))).toBe("wrong_book");
  });

  it("refuses the result when its words are not in the opened text", async () => {
    const { reader } = fakeLogos({ text: page("Something else.", "The Test Dictionary. (2020). Press.") });
    expect(await failing(reader.readResult("ships", (await reader.search("ships")).results[1]))).toBe("wrong_place");
  });

  it("leaves both interrupted tabs alone when the owner comes to Logos halfway", async () => {
    const answers: Record<string, HelperReply[]> = {}, { reader, steps } = fakeLogos({ answers });
    const { results } = await reader.search("ships");
    Object.assign(answers, { read: [IN_USE], close: Array(200).fill(IN_USE) });
    expect(await failing(reader.readResult("ships", results[1]))).toBe("in_use");
    delete answers.close;
    steps.length = 0;
    expect(await reader.search("ships")).toMatchObject({ tidied: false });
    expect(steps.slice(0, 3)).toEqual(["open", "tab", "results"]);
  });
});

describe.runIf(canBuild)("the helper that searches", () => {
  it("compiles, and refuses what it does not know", async () => {
    const [search, reader] = await Promise.all([buildSwift("search", SEARCH_SOURCE, [], dir), buildSwift("reader", READER_SOURCE, [], dir)]);
    const ask = (binary: string, input: object) => JSON.parse(execFileSync(binary, { input: JSON.stringify(input), encoding: "utf8" })).outcome;
    for (const request of [{}, { command: "results" }, { command: "results", mode: "foreground" }, { command: "print", mode: "background" }]) expect(["not_done", "in_use"]).toContain(ask(search, request));
    // Only searches in books, and nothing after the words.
    for (const link of ["logos4:Search;q=x", "logos4:Search;kind=Bible;q=x", "logos4:Search;kind=Books;q=x;more=y", "https://example.com"]) expect(["not_done", "in_use"]).toContain(ask(reader, { command: "open", mode: "background", link }));
  }, 60_000);

  it("keeps the picture in memory, and has no way to print, save or copy", () => {
    expect(SEARCH_SOURCE.replace(LIBRARY_CONTROL, "")).not.toMatch(/NSPasteboard|screencapture|write\(to|activate\(|createFile|postToPid|\.post\(/);
    expect(SEARCH_SOURCE).not.toMatch(/NSPasteboard|screencapture|createFile/);
  });
});
