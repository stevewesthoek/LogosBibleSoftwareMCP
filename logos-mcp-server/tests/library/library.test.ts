import type { AddressInfo } from "net";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { homedir, tmpdir } from "os";
import { join } from "path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundBook } from "../../src/library/books.js";
import { cut, Library, pickBook, refusal, type LibraryDeps } from "../../src/library/library.js";
import { countUse, librarySettingsPath, readLibrarySettings, saveLibrarySettings, usedToday, type LibrarySettings } from "../../src/library/limits.js";
import type { BookPlace } from "../../src/library/places.js";
import type { ReadText } from "../../src/library/reader.js";
import type { SearchResult } from "../../src/library/results.js";
import { grantAccess } from "../../src/writer/remote-access.js";
import { createRemoteReadOnlyMcpServer } from "../../src/tools/remote-profile.js";
import { startRemote } from "../../src/writer/remote.js";
import { createNotesServer } from "../../src/writer/server.js";
import type { ChangeRequests } from "../../src/writer/requests.js";
import { Stop } from "../../src/writer/types.js";

// Every text and most titles here are made up.
const book = (id: string, title: string, abbreviation: string, type: string, opensBy: string, authors = ""): FoundBook => ({
  kind: "metadata", resourceId: `LLS:${id}`, title, abbreviation, authors, type, languages: "en",
  opensAt: { passage: opensBy.includes("p"), page: opensBy.includes("#"), headword: opensBy.includes("h") ? ["en"] : [] },
});
const BOOKS = [
  book("ONE", "First Test Version", "FTV", "Bible", "p"),
  book("TWO", "Second Test Bible (2020)", "STB 2020", "Bible", "p"),
  book("THREE", "The Third Test Version", "TTV", "Bible", "p"),
  book("FOUR", "Fourth Test Version", "4TV", "Bible", "p"),
  book("NEWER", "New First Test Version", "", "Bible", "p"),
  book("AUDIO", "First Test Version Audio", "", "Media", "p"),
  book("COMM", "A Commentary on Ships: Sailing Through Romans", "", "Commentary", "p#", "Sailor, Ann"),
  book("ROM1", "Romans", "", "Commentary", "p#", "Baker, B."),
  book("ROM2", "Romans", "", "Commentary", "p#", "Carter, C."),
  book("DICT", "Harbour Dictionary", "HD", "Encyclopedia", "h"),
  { ...book("LEX", "Shipwords", "", "Lexicon", ""), opensAt: { passage: false, page: false, headword: ["he"] } },
  book("PLAIN", "Bread and Olives", "", "Book", "", "Miller, M."),
];
const result = (rank: number, id: string | null, heading: string, place?: BookPlace): SearchResult => ({
  rank, heading, snippet: { kind: "approximate_snippet", text: `snlppet ${rank}` }, source: "", hits: 1, resourceId: id && `LLS:${id}`, candidates: [], title: BOOKS.find((b) => b.resourceId === `LLS:${id}`)?.title ?? "Unclear",
  places: place ? [place] : [], link: place ? `logosres:${id}` : null, at: { screen: 0, from: 1, to: 2, line: "" },
});
const ALL_BOOKS = ["All Books", "All Text", "All Passages"];

let settings: LibrarySettings, used: number, clock: number, calls: string[], texts: Record<string, Partial<ReadText> | Stop>, list: { results: SearchResult[]; total: number | null }, headings: { title: string; level: number }[];
beforeEach(() => {
  settings = { chatgpt: false, answer: 12_000, comparison: 6, day: 500_000 };
  [used, clock, calls, texts, headings] = [0, 0, [], {}, []];
  list = { total: 3, results: [result(1, "PLAIN", "On bread", { kind: "page", page: "12" }), result(2, "DICT", "Bread"), result(3, null, "Bread again")] };
});

function library(change: Partial<LibraryDeps["reader"]> = {}): Library {
  const text = (id: string, place: string, own?: Partial<ReadText>): ReadText => ({
    kind: "source_text", resourceId: id, title: BOOKS.find((b) => b.resourceId === id)!.title, place, wider: false, section: "", above: [], under: [], stopsAt: null, from: 0, text: `Text of ${id}.`, verses: [], notes: [], citation: `Cited ${id}`, uncertain: [],
    identifiedBy: "citation", pages: { read: 1, total: 1 }, link: `link ${id}`, linkOpens: "place", tidied: true, ...own,
  });
  return new Library({
    books: ({ about, passage }) => BOOKS.filter((b) => (!about || b.title.toLowerCase().includes(about.toLowerCase())) && (!passage || b.opensAt.passage)),
    settings: () => settings, used: () => used, count: (n) => void (used += n), now: () => clock,
    reader: {
      read: async (id, place, options) => {
        const at = place.kind === "bible" ? place.reference : place.kind === "page" ? `Page ${place.page}` : place.headword;
        calls.push(`${id} ${at}${options?.scope === "section" ? " whole" : ""}`);
        clock += 5000;
        const own = texts[id];
        if (own instanceof Stop) throw own;
        return text(id, at, own);
      },
      search: async (query, options) => { calls.push(`search ${query} ${options?.screens}`); return { query, scope: ALL_BOOKS, endVerified: true, link: "", tidied: true, unread: 0, joined: true, ...list }; },
      readResult: async (query, found, options) => {
        calls.push(`result ${found.rank} of ${query}${options?.scope ? " whole" : ""}`);
        const own = text(found.resourceId ?? "LLS:PLAIN", "Page 12", { section: found.heading, ...texts.result as Partial<ReadText> });
        return { ...own, context: own.text.slice(own.text.length > 40 ? 20 : 0, 60), matched: true };
      },
      headings: async (id) => { calls.push(`headings ${id}`); return { list: headings, complete: true }; },
      ...change,
    },
  });
}
const failure = (work: () => unknown) => (async () => work())().then(() => { throw new Error("it was not refused"); }, (error: Stop & { choices?: { id?: string; result?: string }[]; link?: string }) => error);
type Answer = Record<string, any>;

describe("the name of a book", () => {
  const pick = (name: string) => pickBook(name, BOOKS).resourceId.slice(4);
  it.each([["FTV", "ONE"], ["ftv", "ONE"], ["stb2020", "TWO"], ["TTV", "THREE"], ["The Fourth Test Version", "FOUR"], ["Second Test Bible (2020)", "TWO"], ["First Test", "ONE"], ["Sailor", "COMM"], ["a commentary on ships", "COMM"], ["lls:rom2", "ROM2"], ["Romans Carter", "ROM2"], ["olives", "PLAIN"]])("%s is one book", (name, id) => {
    expect(pick(name)).toBe(id);
  });
  it("never takes an abbreviation for another edition, and lists what is close", async () => {
    const error = await failure(() => pick("STB"));
    expect(error).toMatchObject({ code: "not_certain", choices: [{ id: "LLS:TWO", abbreviation: "STB 2020" }] });
    expect(error.message).toContain("Nothing was read in its place");
  });
  it("does not drop an edition qualifier from a title, subtitle or parentheses", async () => {
    for (const suffix of [" (Study Notes)", ": Revised Edition", " (2020)", " (Anglicised)"]) {
      const only = book("EDITION", `Harbour Bible${suffix}`, "", "Bible", "p");
      expect(await failure(() => pickBook("Harbour Bible", [only]))).toMatchObject({ code: "not_certain" });
      expect(pickBook(only.title, [only])).toBe(only);
    }
  });
  it("does not substitute commentary, recent translations or generated initials for a missing edition", async () => {
    const shelf = [book("COMM", "The King James Bible Commentary", "", "Commentary", "p"), book("REV", "King James 21st Century Version", "", "Bible", "p"), book("NASBS", "New American Study Bible", "NASB-S", "Bible", "p")];
    for (const name of ["The King James", "NASB"]) expect(await failure(() => pickBook(name, shelf))).toMatchObject({ code: "not_certain" });
    const kjv = book("KJV1900", "King James Version", "KJV 1900", "Bible", "p");
    expect(pickBook("KJV", [...shelf, kjv])).toBe(kjv);
    const initialsOnly = [book("SIMPLIFIED", "English Simplified Version", "", "Bible", "p"), book("VICTORY", "Kings, Judges and Victory", "", "Book", "")];
    for (const name of ["ESV", "KJV"]) expect(await failure(() => pickBook(name, initialsOnly))).toMatchObject({ code: "not_certain" });
    const dictionary = book("HD2", "Harbour Dictionary (2nd ed.)", "", "Dictionary", "p");
    const commentary = book("STUDENT", "A Commentary on Romans: Student Version", "", "Commentary", "p");
    expect(await failure(() => pickBook("Harbour Dictionary", [dictionary]))).toMatchObject({ code: "not_certain" });
    expect(await failure(() => pickBook("A Commentary on Romans", [commentary]))).toMatchObject({ code: "not_certain" });
  });
  it("lets the assistant choose between books with one name", async () => {
    expect(await failure(() => pickBook("NIV", [...BOOKS, book("SHORT", "Letters", "NIVAC 1 Jn", "Commentary", "p")]))).toMatchObject({ code: "not_owned", choices: [] });
    expect(await failure(() => pick("Romans"))).toMatchObject({ code: "several_books", choices: [{ id: "LLS:ROM1" }, { id: "LLS:ROM2" }] });
    expect(await failure(() => pick("??"))).toMatchObject({ code: "not_owned" });
  });
  it("never takes one translation or edition for another, and lists it instead", async () => {
    const other = (name: string, ...titles: [string, string?][]) => failure(() => pickBook(name, titles.map(([title, abbreviation = ""], i) => book(`X${i}`, title, abbreviation, "Bible", "p"))));
    for (const [name, title, abbreviation] of [
      ["Revised Harbour Version", "New Revised Harbour Version", "NRHV"], ["King Olaf Version", "New King Olaf Version", "NKOV"], ["New Coastal Version", "New Coastal Version Study Bible Notes"],
      ["niv", "NIV Application Commentary"], ["Coastal Standard Bible", "New Coastal Standard Bible"], ["Harbour Dictionary", "Concise Harbour Dictionary"],
    ]) expect(await other(name, [title, abbreviation]), name).toMatchObject({ code: "not_certain", choices: [{ title }] });
    // The author, or words that make it no other book, are enough.
    const hall = book("HALL", "Romans (New Testament Studies)", "", "Commentary", "p", "Hall, H.");
    expect(pickBook("Hall Romans", [hall, ...BOOKS.slice(0, 3)]).resourceId).toBe("LLS:HALL");
  });
});

describe("finding and searching", () => {
  it("lists books as metadata, with how each can be opened", () => {
    expect(library().find({ type: "dictionaries" })).toEqual({ kind: "metadata", found: 1, resources: [{ title: "Harbour Dictionary", abbreviation: "HD", id: "LLS:DICT", type: "Encyclopedia", languages: "en", opensBy: ["headword"] }] });
    expect(library().find({ about: "FTV" })).toMatchObject({ found: 1, resources: [{ id: "LLS:ONE" }] });
    expect(library().find({ type: "bible", limit: 1 })).toMatchObject({ found: 5, more: expect.stringContaining("first 1") });
    for (const language of ["he", "Hebrew", "hbo"]) expect(library().find({ type: "lexicon", language })).toMatchObject({ found: 1, resources: [{ id: "LLS:LEX", languages: "en he", opensBy: ["headword"] }] });
    expect(library().find({ language: "Greek" })).toMatchObject({ found: 0 });
    expect(() => library().find({ limit: 5 })).toThrow(/Say what/);
  });
  it("says that snippets are approximate, and when the book is not certain", async () => {
    const found = await library().search({ query: "bread" }) as Answer;
    expect(found).toMatchObject({ kind: "approximate_snippets", note: expect.stringContaining("must not be quoted"), found: 3, looked: 3 });
    expect(found.results).toMatchObject([{ title: "Bread and Olives", place: "page 12", heading: "On bread" }, { title: "Harbour Dictionary" }, { bookUncertain: true }]);
    expect(JSON.stringify(found)).not.toContain("source_text");
    expect(calls).toEqual(["search bread 2"]);
  });
  it("keeps to one book or type, and looks further for it", async () => {
    expect((await library().search({ query: "bread", type: "dictionary" }) as Answer).results).toMatchObject([{ title: "Harbour Dictionary" }]);
    expect(await library().search({ query: "bread", resource: "FTV" })).toMatchObject({ onlyIn: "First Test Version", results: [], hint: expect.stringContaining("verified as from this book"), unresolved: expect.any(String) });
    expect(calls).toEqual(["search bread 8", "search bread 8"]);
    expect(await failure(() => library().search({ query: "bread", type: "hymnal" }))).toMatchObject({ code: "not_owned" });
  });
});

describe("saying what was not looked at", () => {
  it("says when a search did not see every result, and never that there is nothing", async () => {
    list.total = 900;
    expect(await library().search({ query: "bread" })).toMatchObject({ found: 900, looked: 3, partial: expect.stringContaining("first results") });
    expect(await library().search({ query: "bread", resource: "FTV" })).toMatchObject({ fitting: 0, results: [], partial: expect.stringContaining("Do not say that this is all, or that there is nothing") });
    list.total = null;
    expect(await library().search({ query: "bread" })).toMatchObject({ found: "more than Logos counts", partial: expect.any(String) });
    list.total = 3;
    expect(await library().search({ query: "bread" })).not.toHaveProperty("partial");
    // A list with a gap is not the whole list, whatever its total says.
    expect(await library({ search: async (query) => ({ query, scope: ALL_BOOKS, endVerified: true, link: "", tidied: true, unread: 1, joined: true, ...list }) }).search({ query: "bread" })).toMatchObject({ partial: expect.any(String), incomplete: expect.any(String) });
  });
  it("counts only the snippets returned within the remaining budget", async () => {
    used = settings.day - 1;
    const shown = await library().search({ query: "bread" }) as Answer;
    expect(shown).toMatchObject({ partial: expect.stringContaining("book-text limit"), results: [{ snippet: "s" }] });
    expect(used).toBe(settings.day);
  });
  it("discloses a restricted Logos scope even when it parsed every row", async () => {
    const mine = library({ search: async (query) => ({ query, scope: ["My Collection"], link: "", tidied: true, unread: 0, joined: true, ...list }) });
    expect(await mine.search({ query: "bread" })).toMatchObject({ searched: ["My Collection"], partial: expect.any(String), scopeLimited: expect.any(String) });
  });
  it("finds the results of a book that shares its title, and says that the book is not certain", async () => {
    list = { total: 2, results: [{ ...result(1, null, "Peace"), title: "Romans", candidates: ["LLS:ROM1", "LLS:ROM2"] }, result(2, "PLAIN", "Peace")] };
    expect(await library().search({ query: "peace", resource: "Romans Carter" })).toMatchObject({ fitting: 1, results: [{ title: "Romans", bookUncertain: true }] });
    // Only the text says which one it is.
    texts.result = { resourceId: "LLS:ROM1", section: "Peace" };
    expect(await failure(() => library().read({ resource: "Romans Carter", section: "Peace" }))).toMatchObject({ code: "wrong_book" });
    const mine = library(), filtered = await mine.search({ query: "peace", resource: "Romans Carter" }) as Answer;
    const unfiltered = await mine.search({ query: "peace" }) as Answer;
    expect(await failure(() => mine.read({ result: filtered.results[0].result }))).toMatchObject({ code: "wrong_book" });
    expect(await failure(() => mine.read({ result: unfiltered.results[0].result, resource: "Romans Carter" }))).toMatchObject({ code: "wrong_book" });
    const attempts = calls.length;
    expect(await failure(() => mine.read({ result: unfiltered.results[1].result, resource: "Romans Carter" }))).toMatchObject({ code: "wrong_book" });
    expect(calls).toHaveLength(attempts);
    expect(await mine.read({ result: unfiltered.results[0].result, resource: "Romans Baker" })).toMatchObject({ id: "LLS:ROM1" });
  });
  it("says the same of each book in a comparison as of one that is read", async () => {
    texts["LLS:ONE"] = { stopsAt: 11, pages: { read: 3, total: 9 } };
    texts["LLS:TWO"] = { under: null };
    texts["LLS:THREE"] = { section: "Romans 8", under: ["Of wind", "Of sails"] };
    const mine = library(), { texts: compared } = await mine.compare({ passage: "Romans 8", resources: ["FTV", "STB 2020", "TTV"] }) as Answer;
    const said = ["stopsAt", "unread", "partsUnknown", "onlyTheStart", "parts"], of = (answer: Answer) => said.filter((key) => key in answer);
    expect(of(compared[0])).toEqual(["stopsAt", "unread"]);
    expect(of(compared[1])).toEqual(["partsUnknown"]);
    expect(of(compared[2])).toEqual(["onlyTheStart", "parts"]);
    for (const [i, resource] of ["FTV", "STB 2020", "TTV"].entries()) expect(of(await mine.read({ resource, passage: "Romans 8" }))).toEqual(of(compared[i]));
  });
});

describe("parts of a chapter", () => {
  const under = (rank: number, place: number) => result(rank, "PLAIN", "Conclusion", { kind: "page", page: String(place) });
  const shelf = (above: Record<number, string[] | null>) => library({ readResult: async (query, found) => {
    calls.push(`part ${found.rank}`);
    return { kind: "source_text", resourceId: "LLS:PLAIN", title: "Bread and Olives", place: "Page 12", wider: false, section: "Conclusion", above: above[found.rank], under: [], stopsAt: null, from: 0, text: `Conclusion ${found.rank}.`, verses: [], notes: [], citation: "Cited", uncertain: [], identifiedBy: "citation", pages: { read: 1, total: 1 }, link: "", linkOpens: "place", tidied: true, context: "", matched: true };
  } });
  beforeEach(() => {
    headings = [{ title: "Chapter 8: Oil", level: 0 }, { title: "Chapter 9: Salt", level: 0 }, { title: "Chapter 10: Fish", level: 0 }];
    list = { total: 3, results: [under(1, 80), under(2, 90), under(3, 100)] };
  });
  it("opens the part that the book itself puts under this chapter", async () => {
    const mine = shelf({ 1: ["Chapter 8: Oil"], 2: ["Chapter 9: Salt"], 3: ["Chapter 10: Fish"] });
    expect(await mine.read({ resource: "olives", section: "Chapter 9 > Conclusion" })).toMatchObject({ text: "Conclusion 2.", within: "Chapter 9: Salt" });
    // Where the chapter starts is found by its title too, when the book prints its number on a line of its own. Then the first try is right.
    calls = [];
    const parts = list, start = { ...list, results: [result(1, "PLAIN", "Salt", { kind: "page", page: "88" })] };
    const next = shelf({ 1: ["Chapter 8: Oil"], 2: ["Chapter 9: Salt"], 3: ["Chapter 10: Fish"] }), { reader } = (next as unknown as { deps: LibraryDeps }).deps;
    reader.search = async (query) => ({ query, scope: ALL_BOOKS, endVerified: true, link: "", tidied: true, unread: 0, joined: true, ...(query.includes("Conclusion") ? parts : query === 'heading:Salt' ? start : { results: [], total: 0 }) });
    expect(await next.read({ resource: "olives", section: "Chapter 9 > Conclusion" })).toMatchObject({ text: "Conclusion 2." });
    expect(calls.filter((call) => call.startsWith("part"))[0]).toBe("part 2");
  });
  it("keeps a verified path and discloses remaining candidates when the next visit cannot finish", async () => {
    const mine = shelf({ 1: ["Chapter 9: Salt"], 2: ["Chapter 9: Salt"], 3: ["Chapter 10: Fish"] });
    const { reader } = (mine as unknown as { deps: LibraryDeps }).deps;
    const read = reader.readResult;
    reader.readResult = async (...args) => {
      clock += 17_000;
      return read(...args);
    };
    const answer = await mine.serve(() => mine.read({ resource: "olives", section: "Chapter 9 > Conclusion" }));
    expect(answer).toMatchObject({ text: "Conclusion 1.", within: "Chapter 9: Salt", uncertain: [expect.stringContaining("another part")] });
    expect(calls.filter((call) => call.startsWith("part"))).toEqual(["part 1"]);
  });
  it("discloses incomplete disambiguation when one competing hit could not be verified", async () => {
    const mine = shelf({ 1: ["Chapter 9: Salt"], 2: ["Chapter 9: Salt"], 3: ["Chapter 10: Fish"] });
    const { reader } = (mine as unknown as { deps: LibraryDeps }).deps;
    const read = reader.readResult;
    reader.readResult = async (...args) => {
      if (args[1].rank === 2) throw new Stop("wrong_place", "The preview did not verify the heading.");
      return read(...args);
    };
    expect(await mine.read({ resource: "olives", section: "Chapter 9 > Conclusion" })).toMatchObject({
      text: "Conclusion 1.", uncertain: [expect.stringContaining("another part")],
    });
  });
  it("refuses, with the parts of that name, when none is certainly under it", async () => {
    for (const above of [{ 1: ["Chapter 8: Oil"], 2: ["Chapter 19: Salt"], 3: ["Chapter 10: Fish"] }, { 1: null, 2: null, 3: null }]) {
      expect(await failure(() => shelf(above).read({ resource: "olives", section: "Chapter 9 > Conclusion" }))).toMatchObject({ code: "no_section", choices: [{ heading: "Conclusion" }, {}, {}] });
    }
  });
  it("does not pass one part off as the only one when not all headings were seen", async () => {
    list = { total: 700, results: [under(1, 80)] };
    const mine = shelf({ 1: ["Chapter 8: Oil"] });
    expect(await failure(() => mine.read({ resource: "olives", section: "Conclusion" }))).toMatchObject({ code: "several_sections", choices: [{ place: "page 80" }] });
    list.total = 1;
    expect(await shelf({ 1: ["Chapter 8: Oil"] }).read({ resource: "olives", section: "Conclusion" })).not.toHaveProperty("uncertain");
  });
  it("gives headings that chapters share with the chapter in front, and says how many are left out", async () => {
    headings = Array.from({ length: 12 }, (_, i) => [{ title: `Chapter ${i + 1}: Bread`, level: 0 }, { title: "Conclusion", level: 1 }]).flat();
    list = { total: 0, results: [] };
    const error = await failure(() => library().read({ resource: "olives", section: "Conclusion" }));
    expect(error).toMatchObject({ code: "several_sections", message: expect.stringMatching(/Only the first \d+ of 12/) });
    expect(error.choices!.slice(0, 2)).toEqual([{ section: "Chapter 1 > Conclusion" }, { section: "Chapter 2 > Conclusion" }]);
  });
});

describe("one request at a time", () => {
  it("releases the slots of cancelled followers while the shared read is still active", async () => {
    let finish!: () => void;
    const hold = new Promise<void>((resolve) => { finish = resolve; });
    const mine = library({ read: async (_id, place) => {
      if (place.kind === "bible") calls.push(place.reference);
      await hold;
      throw new Stop("wrong_place", "Fixture stopped.");
    } });
    const read = (passage: string, signal?: AbortSignal) =>
      failure(() => mine.serve(() => mine.read({ resource: "FTV", passage }), signal));
    const first = read("John 1");
    try {
      await vi.waitFor(() => expect(calls).toEqual(["John 1"]));
      const controllers = Array.from({ length: 3 }, () => new AbortController());
      const followers = controllers.map(({ signal }) => read("John 1", signal));
      for (const controller of controllers) controller.abort();
      expect((await Promise.all(followers)).map(({ code }) => code)).toEqual(Array(3).fill("cancelled"));
      const next = read("John 2");
      finish();
      expect((await next).code).toBe("wrong_place");
    } finally {
      finish();
      await first;
    }
  });
  const served = (mine: Library, passage: string, signal?: AbortSignal) => mine.serve(() => mine.read({ resource: "FTV", passage }), signal);
  it("starts nothing for a request that came too long ago, and keeps what was read for the next", async () => {
    const mine = library(), { reader } = (mine as unknown as { deps: LibraryDeps }).deps, own = reader.read;
    reader.read = (...args) => { clock += 25_000; return own(...args); };
    const answers = await Promise.allSettled([served(mine, "John 1"), served(mine, "John 2")]);
    expect(answers).toMatchObject([{ status: "fulfilled" }, { status: "rejected", reason: { code: "no_time", message: expect.stringContaining("is kept") } }]);
    expect(calls).toHaveLength(1);
    await served(mine, "John 1");
    expect(calls).toHaveLength(1);
    expect(await served(mine, "John 2")).toMatchObject({ kind: "source_text" });
  });
  it("starts nothing for a client that has left, and does not count what nobody gets", async () => {
    const mine = library(), left = new AbortController();
    const [first, second] = [served(mine, "John 1"), served(mine, "John 2", left.signal)];
    left.abort();
    expect(await failure(() => second)).toMatchObject({ code: "cancelled" });
    await first;
    expect(calls).toEqual(["LLS:ONE John 1"]);
    const before = used, late = new AbortController(), { reader } = (mine as unknown as { deps: LibraryDeps }).deps, own = reader.read;
    reader.read = (...args) => { late.abort(); return own(...args); };
    expect(await failure(() => served(mine, "John 3", late.signal))).toMatchObject({ code: "cancelled" });
    expect(used).toBe(before);
  });
  it("never gives more than the day has left, also to requests that wait together, and counts snippets", async () => {
    settings.day = 25;
    const mine = library(), answers = await Promise.all(["John 1", "John 2"].map((passage) => served(mine, passage))) as Answer[];
    expect(answers.map(({ text }) => text.length).reduce((a, b) => a + b)).toBeLessThanOrEqual(25);
    expect(used).toBeGreaterThan(16);
    settings.day = used;
    for (const work of [() => mine.search({ query: "bread" }), () => mine.read({ resource: "FTV", passage: "John 1" })]) expect(await failure(work)).toMatchObject({ code: "daily_limit" });
    [settings.day, used] = [500, 0];
    await mine.search({ query: "bread" });
    expect(used).toBeGreaterThan(20);
  });
  it("gets ready for a search during the first request, once, and again when that failed", async () => {
    let ready = 0;
    const mine = library({ prepare: async () => { if (++ready === 1) throw new Stop("no_permission", "not yet"); } });
    for (let i = 0; i < 4; i++) { mine.find({ about: "bread" }); await new Promise((done) => setTimeout(done, 1)); }
    expect(ready).toBe(2);
  });
  it("uses the same list for the same search, until it can have changed", async () => {
    const mine = library(), one = await mine.search({ query: "bread" }) as Answer, two = await mine.search({ query: "bread" }) as Answer;
    expect(two.results[0].result).toBe(one.results[0].result);
    expect(calls).toHaveLength(1);
    clock += 700_000;
    await mine.search({ query: "bread" });
    expect(calls).toHaveLength(2);
  });
  it("lets the active read finish cleanup and declines queued work on shutdown", async () => {
    let finish = () => {};
    const mine = library({ read: () => new Promise((_done, stop) => { finish = () => stop(new Stop("not_read", "ended")); }) });
    const reading = failure(() => mine.read({ resource: "FTV", passage: "John 1" })), waiting = failure(() => mine.read({ resource: "FTV", passage: "John 2" }));
    await new Promise((done) => setTimeout(done, 1));
    const closing = mine.close();
    finish();
    await Promise.all([closing, reading]);
    expect(await waiting).toMatchObject({ code: "closing" });
  });
});

describe("reading", () => {
  it("gives source text with its citation and link", async () => {
    expect(await library().read({ resource: "FTV", passage: "Romans 8:28" })).toEqual({ kind: "source_text", title: "First Test Version", id: "LLS:ONE", place: "Romans 8:28", citation: "Cited LLS:ONE", link: "link LLS:ONE", text: "Text of LLS:ONE." });
    await library().read({ resource: "Romans Baker", page: "p. 12", whole: true });
    await library().read({ resource: "HD", headword: "Anchor" });
    expect(calls.slice(1)).toEqual(["LLS:ROM1 Page 12 whole", "LLS:DICT Anchor"]);
  });
  it("says which Bible it took when none was named", async () => {
    expect(await library().read({ passage: "John 3:16" })).toMatchObject({ title: "First Test Version", chosen: expect.stringContaining("most used Bible: First Test Version") });
  });
  it("refuses what is unclear or cannot be, before anything is opened", async () => {
    const code = async (request: object) => (await failure(() => library().read(request))).code;
    expect(await code({ resource: "FTV" })).toBe("unclear_place");
    expect(await code({ resource: "FTV", passage: "John 1", page: "2" })).toBe("unclear_place");
    expect(await code({ page: "2" })).toBe("unclear_book");
    expect(await code({ resource: "FTV", page: "2" })).toBe("no_such_index");
    expect(await code({ resource: "FTV", passage: "Nowhere 8" })).toBe("bad_passage");
    expect(await code({ result: "abc123-1" })).toBe("unknown_result");
    expect(await code({ resource: "PLAIN BOOK", section: "::" })).toBe("not_owned");
    expect(calls).toEqual([]);
  });
  it("cuts a long text at the limit, and goes on from there without reading again", async () => {
    texts["LLS:ONE"] = { text: "A short line.\n".repeat(200) };
    settings.answer = 1000;
    const mine = library(), first = await mine.read({ resource: "FTV", passage: "Romans 8" }) as Answer;
    expect(first.text.length).toBeLessThanOrEqual(1000);
    expect(first).toMatchObject({ part: { from: 0, to: first.text.length, of: 2800 }, next: expect.stringContaining(`offset ${first.text.length}`) });
    let all = first.text;
    for (let part = first; part.next;) { part = await mine.read({ resource: "FTV", passage: "Romans 8", offset: part.part.to }) as Answer; all += part.text; }
    expect(all).toBe("A short line.\n".repeat(200));
    expect(calls).toHaveLength(1);
    expect(used).toBe(2800);
    expect((await mine.read({ resource: "FTV", passage: "Romans 8", maxCharacters: 300 }) as Answer).text.length).toBeLessThanOrEqual(300);
  });
  it("reads once when it is asked twice at the same time, and again after a failure", async () => {
    const mine = library();
    await Promise.all([mine.read({ resource: "FTV", passage: "Romans 8" }), mine.read({ resource: "FTV", passage: "Romans 8" })]);
    expect(calls).toHaveLength(1);
    texts["LLS:TWO"] = new Stop("in_use", "The owner is using Logos.");
    expect(await failure(() => mine.read({ resource: "STB 2020", passage: "John 1" }))).toMatchObject({ code: "in_use", link: "logosres:LLS%3ATWO;ref=bible.Jn1" });
    delete texts["LLS:TWO"];
    await mine.read({ resource: "STB 2020", passage: "John 1" });
    expect(calls).toHaveLength(3);
  });
  it("tries once more when Logos did not answer, and not more often", async () => {
    let failures = 1;
    const mine = library(), { reader } = (mine as unknown as { deps: LibraryDeps }).deps, own = reader.read;
    reader.read = (...args) => (failures-- > 0 ? (calls.push("failed"), Promise.reject(new Stop("not_read", "no answer"))) : own(...args));
    expect(await mine.read({ resource: "FTV", passage: "John 1" })).toMatchObject({ kind: "source_text" });
    failures = 5;
    expect(await failure(() => mine.read({ resource: "FTV", passage: "John 2" }))).toMatchObject({ code: "not_read", link: expect.any(String) });
    expect(calls).toEqual(["failed", "LLS:ONE John 1", "failed", "failed"]);
  });
  it("says what is uncertain, left out, unread or treated more widely", async () => {
    texts["LLS:COMM"] = { place: "Romans 8:26–30", wider: true, notes: ["1 A note."], uncertain: ["odd line"], pages: { read: 25, total: 40 }, tidied: false, linkOpens: "book" };
    expect(await library().read({ resource: "Sailor", passage: "Romans 8:28" })).toMatchObject({
      askedFor: "Romans 8:28", place: "Romans 8:26–30", note: expect.stringContaining("verses around it"), footnotesLeftOut: 1, uncertain: [expect.stringContaining("could not verify")], unread: expect.stringContaining("25 of 40"), notice: expect.any(String), linkOpens: "the book, not this place",
    });
    expect((await library().read({ resource: "Sailor", passage: "Romans 8:28", footnotes: true }) as Answer).text).toBe("Text of LLS:COMM.\n\n[Footnotes]\n1 A note.");
  });
  it("gives the part of a search result around its words, and the rest when asked", async () => {
    texts.result = { text: "0123456789".repeat(10) };
    const mine = library(), found = await mine.search({ query: "bread" }) as Answer, handle = found.results[0].result;
    expect(await mine.read({ result: handle })).toMatchObject({ part: { from: 0, of: 100 }, text: expect.stringMatching(/^\d{40}$/) });
    expect((await mine.read({ result: handle, whole: true }) as Answer).text).toHaveLength(100);
    expect(calls).toEqual(["search bread 2", "result 1 of bread", "result 1 of bread whole"]);
  });
  it("says when a text is only the start of an article or chapter, and names the parts", async () => {
    texts["LLS:DICT"] = { section: "Anchor", under: ["Anchors of stone", "Anchors of iron"] };
    expect(await library().read({ resource: "HD", headword: "Anchor" })).toMatchObject({ onlyTheStart: expect.stringContaining("not in it"), parts: ["Anchors of stone", "Anchors of iron"] });
    texts["LLS:DICT"] = { section: "Anchor", under: Array.from({ length: 50 }, (_, i) => `Part ${i}`) };
    expect((await library().read({ resource: "HD", headword: "Anchor" }) as Answer).parts.slice(-2)).toEqual(["Part 39", "And 10 more."]);
    texts["LLS:DICT"] = { section: "Anchor", under: [] };
    expect(await library().read({ resource: "HD", headword: "Anchor" })).not.toHaveProperty("onlyTheStart");
  });
  it("finds a chapter by its number in the list of headings of the book", async () => {
    headings = [["Contents", 0], ["Part One: Shore", 0], ["Chapter 1: Nets", 1], ["11. Of Ropes and Knots", 1], ["Psalm 9", 1], ["Chapter 9: Oars", 1]].map(([title, level]) => ({ title: String(title), level: Number(level) }));
    list = { total: 1, results: [result(1, "PLAIN", "Chapter 9: Oars")] };
    texts.result = { above: ["Part One: Shore"] };
    const shelf = library();
    await shelf.read({ resource: "olives", section: "chapter 9" });
    expect(calls).toEqual(["headings LLS:PLAIN", 'search heading:"Chapter 9 Oars" 8', 'result 1 of heading:"Chapter 9 Oars" whole']);
    // The list is kept, and a number is only that of a chapter.
    calls.length = 0;
    list = { total: 1, results: [result(1, "PLAIN", "11. Of Ropes and Knots")] };
    await shelf.read({ resource: "olives", section: "11" });
    expect(calls[0]).toBe('search heading:"11 Of Ropes and Knots" 8');
    list = { total: 0, results: [] };
    expect(await failure(() => shelf.read({ resource: "olives", section: "Chapter 4" }))).toMatchObject({ code: "no_section", choices: [{ section: "Contents" }, { section: "Part One: Shore" }, { section: "Chapter 1: Nets" }, {}, {}, {}] });
  });
  it("does not use a searched title from an incomplete catalogue to prove a chapter number is unique", async () => {
    const catalogue = [{ title: "Part One", level: 0 }, { title: "Chapter 9: Oars", level: 1 }, { title: "Part Two", level: 0 }];
    list = { total: 1, results: [result(1, "PLAIN", "Chapter 9: Oars")] };
    const shelf = library({ headings: async () => ({ list: catalogue, complete: false }) });
    expect(await failure(() => shelf.read({ resource: "olives", section: "Chapter 9" }))).toMatchObject({
      code: "several_sections", choices: [{ heading: "Chapter 9: Oars" }],
    });
  });
  it("verifies the parent of a nested numbered chapter when its search is incomplete", async () => {
    headings = [{ title: "Part One: Shore", level: 0 }, { title: "Chapter 9: Oars, Tides, and Nets (A. Sailor)", level: 1 }];
    const search: LibraryDeps["reader"]["search"] = async (query) => ({
      query, scope: ALL_BOOKS, endVerified: false, link: "", tidied: true, unread: 0, joined: true, total: 1,
      results: [result(1, "PLAIN", "Chapter 9: Oars, Tides, and Nets")],
    });
    texts.result = { above: ["Part One: Shore"] };
    expect(await library({ search }).read({ resource: "olives", section: "Chapter 9" })).toMatchObject({ within: "Part One: Shore" });
    texts.result = { above: ["Part Two: Sea"] };
    expect(await failure(() => library({ search }).read({ resource: "olives", section: "Chapter 9" }))).toMatchObject({ code: "wrong_place" });
  });
  it("discloses failed native cleanup even when the read refuses", async () => {
    const shelf = library({ read: async (_id, _place, options) => {
      options?.beforeOpen?.cleanupUnverified?.();
      throw new Stop("wrong_place", "The page could not be verified.");
    } });
    expect(await failure(() => shelf.serve(() => shelf.read({ resource: "FTV", passage: "Romans 8:28" })))).toMatchObject({
      code: "wrong_place", message: expect.stringContaining("position or window state could not be verified"),
    });
  });
  it("discloses an unverified cleanup from the chapter catalogue even when the final read tidies", async () => {
    list = { total: 1, results: [result(1, "PLAIN", "Chapter 9: Salt")] };
    const catalogue = [{ title: "Chapter 9: Salt", level: 0 }];
    const shelf = library({ headings: async () => ({ list: catalogue, complete: true, tidied: false }) });
    expect(await shelf.read({ resource: "olives", section: "Chapter 9" })).toHaveProperty("notice");
  });
  it("does not take a number inside a heading for that of the part", async () => {
    headings = [{ title: "Part 2: Storms (1:3–2:21)", level: 0 }, { title: "Part 3: Calm (3:1–4:31)", level: 0 }];
    list = { total: 1, results: [result(1, "PLAIN", "Part 3: Calm")] };
    await library().read({ resource: "olives", section: "part three" });
    expect(calls[1]).toBe('search heading:"Part 3 Calm" 8');
  });
  it("looks for the rest of a title when the book prints the number on a line of its own", async () => {
    headings = [{ title: "Chapter Nineteen: Sails", level: 0 }, { title: "Chapter Nine: Oars (A. Sailor)", level: 0 }];
    const search = async (query: string) => { calls.push(query); return { query, scope: ALL_BOOKS, endVerified: true, link: "", tidied: true, unread: 0, joined: true, total: 1, results: query.includes("Nine") ? [] : [result(1, "PLAIN", "Oars")] }; };
    texts.result = { above: ["Chapter Nine"] };
    await library({ search }).read({ resource: "olives", section: "Chapter 9" });
    expect(calls.slice(1)).toEqual(['heading:"Chapter Nine Oars"', 'heading:Oars', 'result 1 of heading:Oars whole']);
  });
  it("lets the assistant choose when several headings fit, and searches when there is no list", async () => {
    headings = [{ title: "Of Oars", level: 0 }, { title: "Oars Again", level: 0 }];
    expect(await failure(() => library().read({ resource: "olives", section: "oars" }))).toMatchObject({ code: "several_sections", choices: [{ section: "Of Oars" }, { section: "Oars Again" }] });
    list = { total: 1, results: [result(1, "PLAIN", "Oars")] };
    const none = async () => { calls.push("headings"); throw new Stop("not_read", "Logos did not answer"); };
    calls.length = 0;
    expect(await library({ headings: none }).read({ resource: "olives", section: "oars" })).toMatchObject({ kind: "source_text" });
    expect(calls).toEqual(["headings", "headings", 'search heading:oars 8', 'result 1 of heading:oars whole']);
  });
  it("tells the headings that every chapter has apart by their pages", async () => {
    headings = [{ title: "Chapter 1: Nets", level: 0 }];
    list = { total: 3, results: [result(1, "PLAIN", "Conclusions", { kind: "page", page: "90" }), result(2, "DICT", "Conclusions"), result(3, "PLAIN", "Conclusions", { kind: "page", page: "12" })] };
    expect(await failure(() => library().read({ resource: "olives", section: "Conclusions" }))).toMatchObject({ code: "several_sections", choices: [{ place: "page 12" }, { place: "page 90" }] });
  });
  it("does not let more reads wait than a client will wait for", async () => {
    let go = () => {};
    const gate = new Promise<void>((resolve) => { go = resolve; });
    const shelf = library({ read: async () => { await gate; throw new Stop("wrong_place", "elsewhere"); } });
    const reads = [1, 2, 3, 4].map((n) => failure(() => shelf.read({ resource: "FTV", passage: `Romans ${n}` })));
    expect(await failure(() => shelf.read({ resource: "FTV", passage: "Romans 5" }))).toMatchObject({ code: "busy", message: expect.stringContaining("already waiting") });
    go();
    await Promise.all(reads);
    expect(await failure(() => shelf.read({ resource: "FTV", passage: "Romans 5" }))).toMatchObject({ code: "wrong_place" });
  });
  it("starts a longer section where the part with the passage starts", async () => {
    texts["LLS:COMM"] = { place: "Romans 8:18–30", wider: true, section: "8:1–30 Fair winds", from: 7, text: "Before.The part itself." };
    expect(await library().read({ resource: "Sailor", passage: "Romans 8:28" })).toMatchObject({ section: "8:1–30 Fair winds", text: "The part itself.", part: { from: 7, to: 23, of: 23 } });
    expect(await library().read({ resource: "Sailor", passage: "Romans 8:28", offset: 0 })).toMatchObject({ text: "Before.The part itself." });
    expect(await library().compare({ passage: "Romans 8:28", resources: ["Sailor"] })).toMatchObject({ texts: [{ text: "The part itself.", part: { from: 7 } }] });
  });
  it("finds a chapter by its heading, and lets the assistant choose between several", async () => {
    list = { total: 3, results: [result(1, "DICT", "Bread"), result(2, "PLAIN", "Chapter 2: Bread"), result(3, "PLAIN", "Chapter 3: Bread and Oil")] };
    expect(await library().read({ resource: "olives", section: "Chapter 2: Bread" })).toMatchObject({ kind: "source_text", title: "Bread and Olives" });
    expect(calls).toEqual(['search heading:"Chapter 2 Bread" 8', 'result 2 of heading:"Chapter 2 Bread" whole']);
    expect(await failure(() => library().read({ resource: "olives", section: "bread" }))).toMatchObject({ code: "several_sections", choices: [{ heading: "Chapter 2: Bread" }, { heading: "Chapter 3: Bread and Oil" }] });
    list = { total: 0, results: [] };
    expect(await failure(() => library().read({ resource: "olives", section: "ships" }))).toMatchObject({ code: "no_section" });
  });
});

describe("comparing", () => {
  it("gives each book by its own name, and never another for one that is missing", async () => {
    texts["LLS:FOUR"] = new Stop("wrong_place", "It opened somewhere else.");
    const found = await library().compare({ passage: "Romans 8:28", resources: ["FTV", "STB", "4TV", "olives", "First Test Version"] }) as Answer;
    expect(found.texts.map((t: Answer) => [t.title, t.text])).toEqual([["First Test Version", "Text of LLS:ONE."]]);
    expect(found.unavailable).toMatchObject([{ asked: "STB", reason: "not_certain" }, { asked: "olives", reason: "no_such_index" }, { asked: "Fourth Test Version", reason: "wrong_place", link: expect.stringContaining("LLS%3AFOUR") }]);
  });
  it("takes the most used books when none is named, and says so", async () => {
    expect(await library().compare({ passage: "Romans 8:28", type: "commentary" })).toMatchObject({ chosen: expect.stringContaining("uses most"), texts: [{ id: "LLS:COMM" }, { id: "LLS:ROM1" }, { id: "LLS:ROM2" }] });
  });
  it("shares the room, so that short texts leave theirs to long ones", async () => {
    texts["LLS:ONE"] = { text: "x ".repeat(5000) };
    settings.answer = 1000;
    const { texts: [long, short] } = await library().compare({ passage: "Romans 8", resources: ["FTV", "TTV"] }) as Answer;
    expect(short.text).toBe("Text of LLS:THREE.");
    expect(long.text.length).toBeGreaterThan(950);
    expect(long.text.length + short.text.length).toBeLessThanOrEqual(1000);
    expect(long.next).toContain(`offset ${long.text.length}`);
  });
  it("stops in time, and goes on with the rest the next time", async () => {
    const slow = library(), wanted = { passage: "Romans 8", resources: ["FTV", "TTV", "4TV"] };
    const read = (slow as unknown as { deps: LibraryDeps }).deps.reader, own = read.read;
    read.read = (...args) => { clock += 15_000; return own(...args); };
    expect(await slow.compare(wanted)).toMatchObject({ texts: [{ id: "LLS:ONE" }, { id: "LLS:THREE" }], notYetRead: ["Fourth Test Version"] });
    expect(((await slow.compare(wanted)) as Answer).texts).toHaveLength(3);
    expect(calls).toHaveLength(3);
  });
  it("does not go on against an owner who is using Logos, and keeps to the number of books", async () => {
    texts["LLS:THREE"] = new Stop("in_use", "The owner is using Logos.");
    expect(await library().compare({ passage: "Romans 8", resources: ["FTV", "TTV", "4TV"] })).toMatchObject({ texts: [{ id: "LLS:ONE" }], unavailable: [{ reason: "in_use" }], notYetRead: ["Fourth Test Version"] });
    // With nothing read, it is a refusal: an answer without texts looks as if the books had none.
    expect(await failure(() => library().compare({ passage: "Romans 8", resources: ["TTV", "4TV"] }))).toMatchObject({ code: "in_use" });
    settings.comparison = 2;
    expect(await failure(() => library().compare({ passage: "Romans 8", resources: ["FTV", "TTV", "4TV"] }))).toMatchObject({ code: "too_many" });
  });
});

describe("limits", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "logos-limits-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("stops at the ceiling of the day, and gives what is left before it", async () => {
    settings.day = 10_000;
    used = 9_995;
    expect((await library().read({ resource: "FTV", passage: "Romans 8:28" }) as Answer).text).toBe("Text ");
    expect(await failure(() => library().read({ resource: "FTV", passage: "Romans 8:28" }))).toMatchObject({ code: "daily_limit" });
    expect(await failure(() => library().compare({ passage: "Romans 8:28" }))).toMatchObject({ code: "daily_limit" });
  });
  it("counts per day, and keeps nothing but the number", async () => {
    const noon = new Date(2026, 0, 5, 12).getTime();
    await countUse(dir, 100, 200, () => noon);
    await countUse(dir, 50, 200, () => noon);
    expect(usedToday(dir, noon)).toBe(150);
    expect(usedToday(dir, noon + 86_400_000)).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "library-usage.json"), "utf8"))).toEqual({ day: "2026-01-05", characters: 150 });
  });
  it("serializes competing charges and refuses unreadable usage data", async () => {
    const charges = await Promise.allSettled([countUse(dir, 75, 100), countUse(dir, 75, 100)]);
    expect(charges.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(charges.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "daily_limit" } });
    expect(usedToday(dir)).toBe(75);
    writeFileSync(join(dir, "library-usage.json"), "{}");
    expect(await failure(() => countUse(dir, 1, 100))).toMatchObject({ code: "usage_unavailable" });
  });
  it("has settings of its own, with ChatGPT off until the owner turns it on", () => {
    expect(readLibrarySettings(dir)).toEqual({ chatgpt: false, answer: 12_000, comparison: 6, day: 500_000 });
    saveLibrarySettings(dir, { chatgpt: true, answer: 5000, comparison: 3, day: 20_000 });
    expect(readLibrarySettings(dir)).toMatchObject({ chatgpt: true, answer: 5000 });
    chmodSync(librarySettingsPath(dir), 0o666);
    expect(() => readLibrarySettings(dir)).toThrow(/Other users/);
    chmodSync(librarySettingsPath(dir), 0o600);
    writeFileSync(librarySettingsPath(dir), '{"answer":9999999}');
    expect(() => readLibrarySettings(dir)).toThrow(/not valid/);
  });
  it("cuts between sentences or words, and never inside a letter", () => {
    expect(cut("One two. Three four five.", 0, 12)).toEqual({ text: "One two. ", to: 9 });
    expect(cut("One two three", 4, 100)).toEqual({ text: "two three", to: 13 });
    expect(cut("𝔓𝔓𝔓", 0, 3)).toEqual({ text: "𝔓", to: 2 });
  });
});

describe("the library tools", () => {
  async function connect(remote: boolean, mine: Library | undefined = library()): Promise<Client> {
    const [near, far] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "test", version: "1" });
    await Promise.all([createNotesServer({ requests: {} as ChangeRequests, library: mine, remote }).connect(far), client.connect(near)]);
    return client;
  }
  const call = async (client: Client, name: string, args: object) => {
    const answer = await client.callTool({ name, arguments: args as Record<string, unknown> }), [{ text }] = answer.content as { text: string }[];
    return { isError: answer.isError ?? false, structured: answer.structuredContent, text, value: JSON.parse(text) as Answer };
  };

  it("adds four tools that only read, and leaves the others as they are", async () => {
    const [near, far] = InMemoryTransport.createLinkedPair(), before = new Client({ name: "test", version: "1" });
    await Promise.all([createNotesServer({ requests: {} as ChangeRequests, remote: false }).connect(far), before.connect(near)]);
    const plain = await before.listTools(), full = await (await connect(false)).listTools();
    expect(full.tools.filter((tool) => plain.tools.some((other) => other.name === tool.name))).toEqual(plain.tools);
    const added = full.tools.filter((tool) => /library|resources|compare/.test(tool.name));
    expect(added.map((tool) => tool.name)).toEqual(["find_resources", "search_library", "read_library", "compare_library_passage"]);
    expect(added.every((tool) => tool.annotations?.readOnlyHint && !tool.annotations.destructiveHint)).toBe(true);
    expect(full.tools).toHaveLength(20);
  });
  it("answers once and compactly, and explains a refusal", async () => {
    const client = await connect(false), read = await call(client, "read_library", { resource: "FTV", passage: "John 1:1" });
    expect(read).toMatchObject({ isError: false, structured: undefined, value: { kind: "source_text" } });
    expect(read.text).not.toContain("\n");
    expect(await call(client, "read_library", { resource: "Romans", page: "1" })).toMatchObject({ isError: true, value: { kind: "refused", reason: "several_books", choices: [{}, {}] } });
    expect((await client.callTool({ name: "compare_library_passage", arguments: { passage: "" } })).isError).toBe(true);
    // An empty list means the same as none.
    expect(await call(client, "compare_library_passage", { passage: "John 1", resources: [] })).toMatchObject({ isError: false, value: { chosen: expect.any(String) } });
  });
  it("brings a number that is too large or too small into its range", async () => {
    const client = await connect(false);
    expect(await call(client, "find_resources", { type: "bible", limit: 500 })).toMatchObject({ isError: false, value: { found: 5 } });
    expect(await call(client, "find_resources", { type: "bible", limit: 0 })).toMatchObject({ isError: false, value: { resources: [{ id: "LLS:ONE" }] } });
    expect(await call(client, "read_library", { passage: "John 1:1", maxCharacters: 900_000 })).toMatchObject({ isError: false });
  });
  it("tells an assistant nothing about this Mac when something breaks", async () => {
    const client = await connect(false), broken = async () => { throw new Error("ENOENT: /Users/someone/secret"); };
    calls = [];
    const failing = library({ read: broken });
    expect(refusal(await failure(() => failing.read({ resource: "FTV", passage: "John 1" })))).toMatchObject({ reason: "error", message: expect.not.stringContaining("/Users") });
    expect(refusal(new Stop("settings", `Damaged: ${homedir()}/x.json`)).message).toBe("Damaged: ~/x.json");
    for (const type of ["constructor", "__proto__", "toString"]) expect(await call(client, "find_resources", { type })).toMatchObject({ isError: false, value: { found: 0 } });
  });
  it("names itself apart from the other Logos tools, and says when to use which", async () => {
    const client = await connect(false), names = (await client.listTools()).tools.map(({ name }) => name);
    expect(names).toEqual(expect.arrayContaining(["find_resources", "search_library", "read_library", "compare_library_passage"]));
    expect(names).toHaveLength(20);
    // These are of the study server, which can be connected at the same time.
    const others = ["get_bible_text", "compare_passages", "read_resource_at", "get_library_catalog"];
    // Some clients show the model only this much of it.
    expect(client.getInstructions()!.slice(0, 120)).toMatch(/Reads and searches .*books: Bibles, commentaries, dictionaries.*notes/);
    for (const other of others) { expect(names).not.toContain(other); expect(client.getInstructions()).toContain(other); }
  });
  it("keeps the books from ChatGPT until the owner allows it", async () => {
    const client = await connect(true);
    for (const [name, args] of [["find_resources", { about: "bread" }], ["search_library", { query: "bread" }], ["read_library", { passage: "John 1" }], ["compare_library_passage", { passage: "John 1" }]] as const) {
      expect(await call(client, name, args)).toMatchObject({ isError: true, value: { reason: "chatgpt_off" } });
    }
    expect(calls).toEqual([]);
    settings.chatgpt = true;
    expect(await call(client, "read_library", { passage: "John 1" })).toMatchObject({ isError: false });
  });
  it("checks the lock before answering from a cached read", async () => {
    let locked = false;
    const mine = library({ checkSession: async () => { if (locked) throw new Stop("mac_locked", "Locked"); } });
    const request = { resource: "FTV", passage: "John 1" };
    await mine.read(request);
    locked = true;
    expect(await failure(() => mine.read(request))).toMatchObject({ code: "mac_locked" });
    expect(calls).toHaveLength(1);
  });
  it("does not deliver or charge book text after the owner turns off remote access", async () => {
    settings.chatgpt = true;
    const mine = library(), deps = (mine as unknown as { deps: LibraryDeps }).deps;
    const read = deps.reader.read;
    let finish!: () => void, entered = false;
    const wait = new Promise<void>((resolve) => { finish = resolve; });
    deps.reader.read = async (...args) => { entered = true; await wait; return read(...args); };
    const client = await connect(true, mine);
    try {
      const active = call(client, "read_library", { passage: "John 1" });
      await vi.waitFor(() => expect(entered).toBe(true));
      settings.chatgpt = false;
      finish();
      expect(await active).toMatchObject({ isError: true, value: { reason: "chatgpt_off" } });
      expect(used).toBe(0);
    } finally {
      finish();
      await client.close();
    }
  });
  it("does not disclose private section choices in a refusal after remote access is revoked", async () => {
    settings.chatgpt = true;
    let finish!: () => void, entered = false;
    const wait = new Promise<void>((resolve) => { finish = resolve; });
    const mine = library({ headings: async () => {
      entered = true;
      await wait;
      return { list: [{ title: "Hidden Heading One", level: 0 }, { title: "Hidden Heading Two", level: 0 }], complete: true };
    } });
    const client = await connect(true, mine);
    try {
      const active = call(client, "read_library", { resource: "olives", section: "Hidden Heading" });
      await vi.waitFor(() => expect(entered).toBe(true));
      settings.chatgpt = false;
      finish();
      const response = await active;
      expect(response).toMatchObject({ isError: true, value: { reason: "chatgpt_off" } });
      expect(response.value).not.toHaveProperty("choices");
    } finally {
      finish();
      await client.close();
    }
  });
  it("answers the endpoint of ChatGPT only with its secret, and knows a search in the next request", async () => {
    const dir = mkdtempSync(join(tmpdir(), "logos-remote-")), http = await startRemote(dir, {} as ChangeRequests, 0, library());
    try {
      const url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`), authorization = readFileSync(grantAccess(dir, "business"), "utf8").trim();
      const open = async (headers: Record<string, string>) => { const client = new Client({ name: "test", version: "1" }); await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } })); return client; };
      await expect(open({})).rejects.toThrow();
      settings.chatgpt = true;
      const found = await call(await open({ authorization }), "search_library", { query: "bread" });
      expect(await call(await open({ authorization }), "read_library", { result: found.value.results[0].result })).toMatchObject({ isError: false, value: { kind: "source_text" } });
    } finally {
      http.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("finishes what is under way when the program ends, and starts nothing more", async () => {
    let finish = () => {};
    const mine = library({ read: () => new Promise((_done, stop) => { finish = () => stop(new Stop("not_read", "ended")); }) });
    const reading = failure(() => mine.read({ resource: "FTV", passage: "John 1" }));
    // Until it has started.
    await new Promise((done) => setTimeout(done, 1));
    let closed = false;
    const closing = mine.close().then(() => { closed = true; });
    await new Promise((done) => setTimeout(done, 10));
    expect(closed).toBe(false);
    finish();
    await Promise.all([closing, reading]);
    expect(await failure(() => mine.read({ resource: "FTV", passage: "John 2" }))).toMatchObject({ code: "closing" });
  });
  it("exposes all read-only study tools through the authenticated Business endpoint", async () => {
    const dir = mkdtempSync(join(tmpdir(), "logos-unified-"));
    const http = await startRemote(dir, {} as ChangeRequests, 0, library());
    const [near, far] = InMemoryTransport.createLinkedPair();
    const legacy = new Client({ name: "test", version: "1" });
    const unified = new Client({ name: "test", version: "1" });
    try {
      const url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`);
      const authorization = readFileSync(grantAccess(dir, "business"), "utf8").trim();
      await Promise.all([
        createRemoteReadOnlyMcpServer().connect(far),
        legacy.connect(near),
        unified.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization } } })),
      ]);
      const expected = (await legacy.listTools()).tools;
      const actual = (await unified.listTools()).tools;
      expect(actual).toHaveLength(23);
      expect(expected.map(({ name }) => name)).toEqual(["get_study_context", "search_personal_studies", "health"]);
      expect(actual.filter(({ name }) => expected.some((tool) => tool.name === name))).toEqual(expected);
      expect(await call(unified, "get_study_context", { passage: "Romans 8:28", include: [] })).toMatchObject({
        isError: false, value: { items: [] },
      });
      expect(await call(unified, "search_personal_studies", { query: " " })).toMatchObject({ isError: true });
    } finally {
      await Promise.all([unified.close(), legacy.close()]);
      http.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("cancels a queued HTTP tool call in the same authenticated MCP session", async () => {
    settings.chatgpt = true;
    const dir = mkdtempSync(join(tmpdir(), "logos-remote-cancel-")), entered: string[] = [];
    let finish!: () => void;
    const hold = new Promise<void>((resolve) => { finish = resolve; });
    const mine = library({ read: async (_id, place) => {
      entered.push(place.kind === "bible" ? place.reference : "");
      await hold;
      throw new Stop("wrong_place", "Fixture stopped.");
    } });
    const http = await startRemote(dir, {} as ChangeRequests, 0, mine);
    let client: Client | undefined;
    try {
      const url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`);
      const authorization = readFileSync(grantAccess(dir, "business"), "utf8").trim();
      const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization } } });
      client = new Client({ name: "test", version: "1" });
      await client.connect(transport);
      expect(transport.sessionId).toBeTruthy();
      const crossConnection = readFileSync(grantAccess(dir, "personal"), "utf8").trim();
      const response = await fetch(url, { method: "DELETE", headers: { authorization: crossConnection, "mcp-session-id": transport.sessionId! } });
      expect(response.status).toBe(404);
      const active = call(client, "read_library", { resource: "FTV", passage: "John 1" });
      await vi.waitFor(() => expect(entered).toEqual(["John 1"]));
      const controller = new AbortController();
      const queued = client.callTool({ name: "read_library", arguments: { resource: "FTV", passage: "John 2" } }, undefined, { signal: controller.signal }).catch(() => undefined);
      const state = mine as unknown as { working: Set<unknown> };
      await vi.waitFor(() => expect(state.working.size).toBe(2));
      controller.abort();
      await queued;
      await vi.waitFor(() => expect(state.working.size).toBe(1));
      finish();
      await active;
      expect(entered).toEqual(["John 1"]);
      expect(used).toBe(0);
      await transport.terminateSession();
    } finally {
      finish();
      await client?.close();
      http.closeAllConnections();
      http.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("what the second review found", () => {
  const PART = { resource: "olives", section: "Chapter 9 > Conclusions" };
  /** Parts with the same heading, and what the book says that each is under. */
  const under = (...above: (string[] | null)[]) => {
    list = { total: above.length, results: above.map((_, i) => result(i + 1, "PLAIN", "Conclusions", { kind: "page", page: String(10 * (i + 1)) })) };
    return library({ readResult: async (_query, found) => ({ kind: "source_text", resourceId: "LLS:PLAIN", title: "Bread and Olives", place: `Page ${10 * found.rank}`, wider: false, section: "Conclusions", above: above[found.rank - 1], under: [], stopsAt: null, from: 0, text: `Part ${found.rank}.`, verses: [], notes: [], citation: "Cited", uncertain: [], identifiedBy: "citation", pages: { read: 1, total: 1 }, link: "", linkOpens: "place", tidied: true, context: "", matched: true }) });
  };
  it("never takes a part of another chapter that only has the same words or number in its title", async () => {
    for (const other of ["Chapter 5: Romans 9–11", "Chapter 12: The 9 Gifts", "Notes to Chapter 9", "Part 9: Oil", "9:1–33 The potter", "Chapter 19: Salt"]) expect(await failure(() => under([other]).read(PART)), other).toMatchObject({ code: "no_section", choices: [{ place: "page 10" }] });
    // Also when the book does not say what the right one is under.
    expect(await failure(() => under(null, ["Chapter 5: Romans 9–11"]).read(PART))).toMatchObject({ code: "no_section" });
    expect(await failure(() => under(["Common Grace"]).read({ ...PART, section: "Grace > Conclusions" }))).toMatchObject({ code: "no_section" });
  });
  it("knows its chapter by number or title, however it is written", async () => {
    for (const own of ["Chapter 9: Salt", "Chapter Nine", "9. Salt", "Chapter 9"]) expect(await under(["Chapter 5: Romans 9–11"], [own]).read(PART), own).toMatchObject({ text: "Part 2.", within: own });
    for (const wanted of ["Common Grace", "Common Grace: Bread for all", "9 > Common Grace"]) expect(await under(["Chapter 9: Salt", "Common Grace: Bread for All (A. Writer)"]).read({ ...PART, section: `${wanted} > Conclusions` }), wanted).toMatchObject({ text: "Part 1." });
    expect(await failure(() => under(["Common Grace", "Chapter 9"]).read({ ...PART, section: "9 > Common Grace > Conclusions" }))).toMatchObject({ code: "no_section" });
    const shelf = under(["Chapter Twenty-Two"], ["Chapter Twenty-One"], ["Chapter Twenty"]);
    for (const [chapter, number] of [[20, 3], [21, 2], [22, 1]]) {
      expect(await shelf.read({ ...PART, section: `Chapter ${chapter} > Conclusions` })).toMatchObject({ text: `Part ${number}.` });
    }
  });
  it("requires the consecutive path to the immediate parent", async () => {
    expect(await under(["Chapter 9", "Oil"], ["Chapter 9"]).read(PART)).toHaveProperty("uncertain");
    expect(await under(["Chapter 9", "Oil"], ["Chapter 9"]).read(PART)).toMatchObject({ text: "Part 2." });
    expect(await failure(() => under(["Chapter 9", "Oil"]).read(PART))).toMatchObject({ code: "no_section" });
    expect(await failure(() => under(["Chapter 9", "Appendix", "Methods"]).read({ ...PART, section: "Chapter 9 > Methods > Conclusions" }))).toMatchObject({ code: "no_section" });
  });
  it("does not take another section of the chapter for the part, and names a part with what it is under", async () => {
    texts.result = { section: "The Argument So Far", above: ["Chapter 9: Salt"] };
    list = { total: 1, results: [result(1, "PLAIN", "Conclusions")] };
    expect(await failure(() => library().read(PART))).toMatchObject({ code: "no_section" });
    texts.result = { section: "Preliminaries", above: ["Chapter 9: Salt"], under: ["Oil"] };
    list = { total: 1, results: [result(1, "PLAIN", "Preliminaries")] };
    expect(await library().read({ resource: "olives", section: "Chapter 9 > Preliminaries" })).toMatchObject({ onlyTheStart: expect.stringContaining("“Chapter 9 > Preliminaries > its heading”"), parts: ["Oil"] });
    texts.result = { section: "Preliminaries", above: ["Chapter 9: Salt", "Methods"], under: ["Oil"] };
    expect(await library().read({ resource: "olives", section: "Chapter 9 > Methods > Preliminaries" })).toMatchObject({ onlyTheStart: expect.stringContaining("“Chapter 9 > Methods > Preliminaries > its heading”") });
    expect(await failure(() => under(["Chapter 9: Salt"], ["Chapter 9: Salt"]).read(PART))).toMatchObject({ code: "several_sections", choices: [{ place: "Page 10" }, { place: "Page 20" }] });
  });
  it("refuses when the section that opened has another heading", async () => {
    list = { total: 1, results: [result(1, "PLAIN", "The bread of life")] };
    texts.result = { section: "Olive oil and lamps" };
    expect(await failure(() => library().read({ resource: "olives", section: "The bread of life" }))).toMatchObject({ code: "wrong_place" });
    texts.result = { section: "3. The Bread of Life" };
    expect(await library().read({ resource: "olives", section: "The bread of life" })).not.toHaveProperty("uncertain");
    const appendix = "Appendix I: The chronology of the kings of Judah";
    list = { total: 1, results: [result(1, "PLAIN", appendix)] };
    texts.result = { section: appendix.replace(" I:", " II:"), above: ["Chapter 9"] };
    expect(await failure(() => library().read({ resource: "olives", section: appendix }))).toMatchObject({ code: "wrong_place" });
    expect(await failure(() => library().read({ resource: "olives", section: `Chapter 9 > ${appendix}` }))).toMatchObject({ code: "no_section" });
    list = { total: 1, results: [result(1, "PLAIN", appendix.replace(" I:", " II:"))] };
    expect(await failure(() => library().read({ resource: "olives", section: appendix }))).toMatchObject({ code: "wrong_place" });
    list = { total: 1, results: [result(1, "PLAIN", "Case for mercy")] };
    texts.result = { section: "Case against mercy for sinners" };
    expect(await failure(() => library().read({ resource: "olives", section: "Case for mercy" }))).toMatchObject({ code: "wrong_place" });
    headings = [{ title: "Chapter 5: Romans 9–11", level: 0 }];
    list = { total: 1, results: [result(1, "PLAIN", "Chapter 5: Romans 9–11")] };
    expect(await failure(() => library().read({ resource: "olives", section: "Chapter 9" }))).toMatchObject({ code: "no_section" });
  });
  it("does not discover an opposite heading by reordering the words in the TOC", async () => {
    headings = [{ title: "Case against mercy for sinners", level: 0 }];
    list = { total: 0, results: [] };
    expect(await failure(() => library().read({ resource: "olives", section: "Case for mercy" }))).toMatchObject({ code: "no_section" });
    expect(calls.some((call) => call.includes("against"))).toBe(false);
  });
  it("does not use numbered biblical book headings as chapter ordinals", async () => {
    headings = [{ title: "1 Corinthians", level: 0 }, { title: "2 Kings", level: 0 }];
    list = { total: 0, results: [] };
    for (const chapter of [1, 2]) {
      expect(await failure(() => library().read({ resource: "olives", section: `Chapter ${chapter}` }))).toMatchObject({ code: "no_section" });
    }
    expect(await failure(() => under(["1 Corinthians"]).read({ ...PART, section: "Chapter 1 > Conclusions" }))).toMatchObject({ code: "no_section" });
  });
  it("says how many results it leaves out, also of a list that was read to its end", async () => {
    list = { total: 9, results: Array.from({ length: 9 }, (_, i) => result(i + 1, "PLAIN", `Bread ${i}`)) };
    expect(await library().search({ query: "bread" })).toMatchObject({ found: 9, partial: expect.stringContaining("3 more results fit") });
    expect(await library().search({ query: "bread", resource: "olives", limit: 8 })).toMatchObject({ fitting: 9, partial: expect.stringContaining("1 more result fits") });
    expect(await library().search({ query: "bread", limit: 9 })).not.toHaveProperty("partial");
  });
  it("says that a long section stops before the verse that was asked for", async () => {
    texts["LLS:COMM"] = { wider: true, cutShort: true };
    expect(await library().read({ resource: "LLS:COMM", passage: "Romans 8:28" })).toMatchObject({ stopsEarly: expect.stringContaining("too long to read at once") });
  });
  it("answers a client that is still there when another one, with the same question, has left", async () => {
    let go = () => {};
    const shelf = library({ read: async (id, place) => { calls.push(id); if (calls.length === 1) await new Promise<void>((done) => (go = done)); return { kind: "source_text", resourceId: id, title: "T", place: (place as { reference: string }).reference, wider: false, section: "", above: [], under: [], stopsAt: null, from: 0, text: "Text.", verses: [], notes: [], citation: "C", uncertain: [], identifiedBy: "citation", pages: { read: 1, total: 1 }, link: "", linkOpens: "place", tidied: true }; } });
    const left = new AbortController(), ask = (passage: string, signal?: AbortSignal) => shelf.serve(() => shelf.read({ resource: "FTV", passage }), signal);
    const first = ask("John 1:1"), gone = failure(() => ask("John 2:1", left.signal));
    await new Promise((done) => setTimeout(done, 5));
    left.abort();
    const stays = ask("John 2:1");
    await new Promise((done) => setTimeout(done, 5));
    go();
    expect([(await gone).code, await first, await stays]).toMatchObject(["cancelled", { place: "John 1:1" }, { place: "John 2:1" }]);
  });
  it("lets the reader ask whether there is time to look further for a result", async () => {
    let asked: boolean[] = [];
    const shelf = library({ readResult: async (_query, _found, options) => { asked.push(options!.goOn!()); clock += 60_000; asked.push(options!.goOn!()); throw new Stop("no_time", "Late."); } });
    const { results: [{ result: handle }] } = await shelf.search({ query: "bread" }) as Answer;
    expect((await failure(() => shelf.serve(() => shelf.read({ result: handle })))).code).toBe("no_time");
    expect(asked).toEqual([true, false]);
  });
});
