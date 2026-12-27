import { execFileSync } from "child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bookLink, citesBook, coversPlace, isPlace, mayBeBook, shownPlace } from "../../src/library/places.js";
import { LibraryReader, type HelperReply, type ReaderDeps } from "../../src/library/reader.js";
import { OWNER_SOURCE, READER_SOURCE } from "../../src/library/reader-helper.js";
import type { Sheet } from "../../src/library/text.js";
import { acquireForChange, acquireLock, Journal, READING_LOCK } from "../../src/writer/journal.js";
import { buildSwift } from "../../src/writer/swift-build.js";
import { Stop } from "../../src/writer/types.js";
import { sheet } from "./sheets.js";

const canBuild = process.platform === "darwin" && existsSync("/usr/bin/swiftc");
const PASSAGE = { kind: "bible", reference: "Romans 8:28" } as const;
const CITATION = "The Test Bible. (2020). Press.";
const VERSE: Parameters<typeof sheet>[0] = [[["28 ", 9], ["And we know", 12]]];
const PAGE = sheet(VERSE, CITATION);
const TABS = "10,43;150,43", MINE = "290,43";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "logos-reader-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A Logos that answers like the helper, and remembers what it was asked. */
function fakeLogos(change: Partial<{ place: string; sheets: Sheet[]; whole: Sheet[]; contents: object; newTab: boolean; confirmed: boolean | "there"; away: string; late: boolean; type: string; answers: Record<string, HelperReply[]> }> = {}) {
  const logos = { place: "Romans 8:28", sheets: [PAGE], newTab: true, confirmed: true, away: "", late: false, answers: {} as Record<string, HelperReply[]>, ...change };
  const steps: string[] = [], reads: object[] = [], closes: object[] = [];
  let clock = 0;
  const deps: ReaderDeps = {
    dir,
    helper: async (command, request = {}) => {
      steps.push(command === "close" ? [`close ${request.tabs}`, request.away].filter(Boolean).join(" ") : command);
      if (command === "close") closes.push(request);
      const special = logos.answers[command]?.shift();
      if (special) return special;
      const done = { outcome: "done", detail: "" };
      if (command === "open") return { ...done, tabs: TABS, away: logos.away, epoch: "0:0:0:0" };
      if (command === "tab") return { ...done, added: logos.newTab ? 1 : 0, mine: logos.newTab ? MINE : "" };
      if (command === "read") { reads.push({ scope: request.scope, contents: request.contents }); return { ...done, place: logos.place, pages: 1, sheets: request.scope === "section" ? logos.whole ?? logos.sheets : logos.sheets, ...(request.contents ? logos.contents : {}) }; }
      return done;
    },
    searcher: async () => ({ outcome: "not_done", detail: "no search here" }),
    watch: () => async (later) => (later && logos.late) || logos.confirmed,
    library: () => new Map([
      ["LLS:TEST", { title: "The Test Bible (TB)", type: change.type ?? "text.monograph.bible", authors: "" }],
      ["LLS:TEST2", { title: "The Second Test Bible", type: "text.monograph.bible", authors: "" }],
      ["LLS:DICT", { title: "Smith’s Dictionary", type: "text.monograph.encyclopedia", authors: "Smith, A. B." }],
    ]),
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
  };
  return { reader: new LibraryReader(deps), steps, reads, closes };
}
const ELSEWHERE = { outcome: "elsewhere", detail: "Logos has no window on the desktop in use" };
const IN_USE = { outcome: "in_use", detail: "Logos is being used" };
const code = (work: () => Promise<unknown>) => (async () => work())().then(() => "read", (error: { code?: string }) => error.code);

it.skipIf(!canBuild)("compiles the Logos activation monitor without running it", async () => {
  const [first, second] = await Promise.all([buildSwift("activation", OWNER_SOURCE, [], dir), buildSwift("activation", OWNER_SOURCE, [], dir)]);
  expect(first).toBe(second);
  expect(existsSync(first)).toBe(true);
});

describe("places in books", () => {
  it("makes the links Logos understands", () => {
    expect(bookLink("LLS:LEB", PASSAGE)).toBe("logosres:LLS%3ALEB;ref=bible.Ro8.28");
    expect(bookLink("LLS:BOOK", { kind: "page", page: "xii" })).toBe("logosres:LLS%3ABOOK;ref=page.p_xii");
    expect(bookLink("LLS:LEX", { kind: "headword", headword: "ברית" })).toBe(`logosres:LLS%3ALEX;hw=${encodeURIComponent("ברית")}`);
  });
  it("cannot be used to add something else to a link", () => {
    expect(bookLink("LLS:A;ref=x", { kind: "headword", headword: "a;ref=page.p_1" })).toBe("logosres:LLS%3AA%3Bref%3Dx;hw=a%3Bref%3Dpage.p_1");
  });
  it("accepts only the place that was asked for", () => {
    expect(isPlace("Romans 8:28", PASSAGE)).toBe(true);
    expect(isPlace("Psalm 23:1", { kind: "bible", reference: "Psalms 23" })).toBe(true);
    expect(isPlace("Jude 3", { kind: "bible", reference: "Jude 1:3" })).toBe(true);
    for (const other of ["Romans 8:29", "Romans 9:28", "John 8:28", "Page 8", ""]) expect(isPlace(other, PASSAGE)).toBe(false);
    expect(isPlace("Page 100", { kind: "page", page: "100" })).toBe(true);
    for (const longer of ["Romans 8:18–30", "Romans 8", "Romans 7–8", "Romans 8:28–9:2"]) expect(coversPlace(longer, PASSAGE)).toBe(true);
    for (const other of ["Romans 8:28", "Romans 8:15", "Romans 8:29–30", "John 8:20–30", "Page 8", ""]) expect(coversPlace(other, PASSAGE)).toBe(false);
    expect(coversPlace("Romans 8:28–29", { kind: "bible", reference: "Romans 8:28-30" })).toBe(false);
    expect([shownPlace("Page xiv"), shownPlace("Psalm 23:title"), shownPlace("Olive Tree"), shownPlace("")]).toEqual([{ kind: "page", page: "xiv" }, { kind: "bible", reference: "Psalm 23:1" }, { kind: "headword", headword: "Olive Tree" }, null]);
    expect(isPlace("Page 10", { kind: "page", page: "100" })).toBe(false);
    // Half a verse is never the whole one, but shows that the text there goes on about it.
    for (const half of ["Romans 8:28a", "Romans 8:18–28a", "Romans 8:28b–30"]) expect([isPlace(half, PASSAGE), coversPlace(half, PASSAGE)]).toEqual([false, true]);
    expect(coversPlace("Romans 8:20–27a", PASSAGE)).toBe(false);
    expect(shownPlace("Romans 9:1–6a")).toEqual({ kind: "bible", reference: "Romans 9:1–6" });
    expect(isPlace("Covenant", { kind: "headword", headword: "covenant" })).toBe(true);
    expect(isPlace("Covenant Code", { kind: "headword", headword: "covenant" })).toBe(false);
  });
  it.each([
    ["Romans 5:1–21", "Romans 5", true], ["Romans 5", "Romans 5", true], ["Psalm 23:title–6", "Psalms 23", true], ["Romans 8:31–9:5", "Romans 8:31-9:5", true],
    ["Romans 8:28", "Romans 8:28-30", false], ["Romans 8:28–30", "Romans 8:28", false], ["Romans 8:31–9:6", "Romans 8:31-9:5", false], ["Romans 8:28–29", "Romans 8:28-30", false],
  ])("knows where a passage ends: %s for %s is %s", (shown, reference, same) => {
    expect(isPlace(shown, { kind: "bible", reference })).toBe(same);
  });
  it.each([
    ["בְּרִית", "ברית", true], ["λόγος", "λογος", true], ["λόγος", "λόγος", true], ["בְּרִית", "בָּרִית", false], ["ἀγάπη", "αγαπαω", false], ["Résumé", "resume", false],
  ])("finds headwords without points or accents, and no others: %s for %s is %s", (shown, headword, same) => {
    expect(isPlace(shown, { kind: "headword", headword })).toBe(same);
  });
  it("recognises a book by its citation, also when Logos words the title a little differently", () => {
    expect(citesBook("Harris, W. (Ed.). (2012). The Lexham English\nBible. Lexham Press.", "The Lexham English Bible (LEB)", [])).toBe(true);
    expect(citesBook("Hahn, S. W. (2009). Kinship by covenant: a canonical approach to the\nfulfillment of God’s saving promises.", "Kinship by Covenant: A Canonical Approach to the Fulfilment of God’s Saving Promises", [])).toBe(true);
    const ephesians = "Ephesians 1–3: Introduction, Translation, and Commentary on Chapters 1–3";
    expect(citesBook("Barth, M. (1974). Ephesians: Introduction, translation, and commentary\non chapters 1–3 (Vol. 34).", ephesians, [])).toBe(true);
    expect(citesBook("Barth, M. (1974). Ephesians: Introduction, translation, and commentary\non chapters 4–6 (Vol. 34A).", ephesians, [])).toBe(false);
    for (const [citation, title] of [["The Holy Bible: English Standard Version. (2025).", "The New King James Version"], ["anything", "(LEB)"], ["", "The Holy Bible"]]) expect(citesBook(citation, title, [])).toBe(false);
  });
  it("tells apart titles that contain each other", () => {
    const library = ["King James Version", "The New King James Version", "English Standard Version", "The Holy Bible: English Standard Version"];
    expect(citesBook("The New King James Version. (1982). Thomas Nelson.", "King James Version", library)).toBe(false);
    expect(citesBook("The New King James Version. (1982). Thomas Nelson.", "The New King James Version", library)).toBe(true);
    expect(citesBook("The Holy Bible: King James Version. (2009).", "King James Version", library)).toBe(true);
    expect(citesBook("The Holy Bible: English Standard Version. (2025).", "English Standard Version", library)).toBe(true);
    const devotions = ["Knowing Jesus: 52 Devotions to Grow Your Family's Faith", "Knowing Mercy: 52 Devotions to Grow Your Family's Faith"];
    expect(citesBook(devotions[1], devotions[0], devotions)).toBe(false);
    expect(citesBook(devotions[0], devotions[0], devotions)).toBe(true);
  });
  it("leaves room for a book that cites itself by another title, but not for one by somebody else", () => {
    const library = ["Smith’s Dictionary", "Another Work"];
    expect(mayBeBook("Smith, A. B. (1900). In Illustrated Dictionary. Press.", library[0], "Smith, A. B.", library)).toBe(true);
    expect(mayBeBook("Jones, C. (1900). In Illustrated Dictionary. Press.", library[0], "Smith, A. B.", library)).toBe(false);
    expect(mayBeBook("Smith, A. B. (1900). Another work. Press.", library[0], "Smith, A. B.", library)).toBe(false);
  });
  it("does not mistake an author's given name for the title of another book they wrote", async () => {
    const citation = "Grace Fisher, Mercy (Portland: Harbor Press, 2020), 12.";
    const { reader } = fakeLogos({ confirmed: false, sheets: [sheet([[[ "Fixture text.", 12 ]]], citation)] });
    const { deps } = reader as unknown as { deps: ReaderDeps };
    deps.library = () => new Map([
      ["LLS:GRACE", { title: "Grace", authors: "Fisher, Grace", type: "text.monograph.commentary" }],
      ["LLS:MERCY", { title: "Mercy", authors: "Fisher, Grace", type: "text.monograph.commentary" }],
    ]);
    expect(await code(() => reader.read("LLS:GRACE", PASSAGE))).toBe("wrong_book");
    expect(await code(() => reader.read("LLS:MERCY", PASSAGE))).toBe("read");
    const second = fakeLogos({ confirmed: false, sheets: [sheet([[["Fixture text.", 12]]], "John Taylor, James (Portland: Harbor Press, 2020), 12.")] });
    (second.reader as unknown as { deps: ReaderDeps }).deps.library = () => new Map([
      ["LLS:JOHN", { title: "John", authors: "Fisher, James", type: "text.monograph.commentary" }],
      ["LLS:JAMES", { title: "James", authors: "Taylor, John", type: "text.monograph.commentary" }],
    ]);
    expect(await code(() => second.reader.read("LLS:JOHN", PASSAGE))).toBe("wrong_book");
    const shared = fakeLogos({ confirmed: false, sheets: [sheet([[["Fixture text.", 12]]], "John Smith, James (Portland: Harbor Press, 2020), 12.")] });
    (shared.reader as unknown as { deps: ReaderDeps }).deps.library = () => new Map([
      ["LLS:JOHN", { title: "John", authors: "Smith, Mark", type: "text.monograph.commentary" }],
      ["LLS:JAMES", { title: "James", authors: "Smith, John", type: "text.monograph.commentary" }],
    ]);
    expect(await code(() => shared.reader.read("LLS:JOHN", PASSAGE))).toBe("wrong_book");
  });
});

describe("reading a book", () => {
  it("reads, and closes the tab it opened", async () => {
    const { reader, steps } = fakeLogos({ away: "minimized" });
    expect(await reader.read("LLS:TEST", PASSAGE)).toMatchObject({ resourceId: "LLS:TEST", place: "Romans 8:28", link: "logosres:LLS%3ATEST;ref=bible.Ro8.28", text: "28\u00a0And we know", verses: [{ chapter: 8, verse: 28, text: "And we know" }], citation: CITATION, identifiedBy: "citation", pages: { read: 1, total: 1 }, tidied: true });
    expect(steps).toEqual(["open", "tab", "read", `close ${TABS} minimized`]);
  });
  it.each(["text.bible", "text.bible.interlinear"])("checks printed verses and range identity for %s", async (type) => {
    expect(await fakeLogos({ type }).reader.read("LLS:TEST", PASSAGE)).toMatchObject({ verses: [{ verse: 28 }] });
    expect(await code(() => fakeLogos({ type, place: "Romans 8:26–30" }).reader.read("LLS:TEST", PASSAGE))).toBe("wrong_place");
  });
  it("reads the longer passage in which another book treats this one, and says so", async () => {
    const other = sheet([[["On these verses together", 12]]], "Smith’s Dictionary. (2020). Press.");
    // The part at the place can stop before the verse that was asked for, so the whole section is read.
    const whole = [sheet([[["On other verses before", 12]], [["On these verses together", 12]], [["And at last on this verse", 12]]], "Smith’s Dictionary. (2020). Press.")];
    const { reader, reads } = fakeLogos({ place: "Romans 8:26–30", sheets: [other], whole, contents: { section: "8:18–30 Hope", under: [] } });
    const text = await reader.read("LLS:DICT", PASSAGE);
    expect(text).toMatchObject({ place: "Romans 8:26–30", wider: true, section: "8:18–30 Hope", under: [] });
    expect(text.text.slice(text.from)).toMatch(/^On these verses together\s+And at last/);
    expect(reads).toEqual([{ scope: "place", contents: "yes" }, { scope: "section", contents: undefined }]);
    expect(await fakeLogos({ sheets: [other] }).reader.read("LLS:DICT", PASSAGE)).toMatchObject({ place: "Romans 8:28", wider: false });
    // A Bible has every verse by itself.
    for (const [id, place] of [["LLS:TEST", "Romans 8:26–30"], ["LLS:DICT", "Romans 8:15"]]) expect(await code(() => fakeLogos({ place, sheets: [id === "LLS:TEST" ? PAGE : other] }).reader.read(id, PASSAGE))).toBe("wrong_place");
  });
  it("knows the headings under an article, and does not take those of a longer list for them", async () => {
    const sheets = [sheet([[["An anchor holds a ship.", 12]]], "Smith’s Dictionary. (2020). Press.")], anchor = { kind: "headword", headword: "Anchor" } as const;
    const read = (contents: object) => fakeLogos({ place: "Anchor", sheets, contents }).reader.read("LLS:DICT", anchor);
    expect(await read({ section: "Anchor", under: ["\u200eOf stone", "Of iron"] })).toMatchObject({ section: "Anchor", under: ["Of stone", "Of iron"] });
    expect(await read({ section: "Anchor\u200e – \u200eAzure", under: ["Anchor", "Azure"] })).toMatchObject({ section: "", under: null });
    expect(await read({})).toMatchObject({ section: "", under: null });
  });
  it("gives the headings of a book only when it is certainly this book", async () => {
    const headings = { outcome: "done", detail: "", complete: true, headings: [{ title: "\u200eOf anchors", level: 0 }, { title: " ", level: 1 }] };
    const known = fakeLogos({ answers: { headings: [{ ...headings }] } });
    expect(await known.reader.headings("LLS:TEST")).toMatchObject({ list: [{ title: "Of anchors", level: 0 }], complete: true });
    expect(known.steps).not.toContain("read");
    // A book that was already open is not new in the history. Then the citation has to name it.
    expect(await fakeLogos({ confirmed: false, answers: { headings: [{ ...headings }] } }).reader.headings("LLS:TEST")).toMatchObject({ list: [{}] });
    const other = fakeLogos({ confirmed: false, answers: { headings: [{ ...headings }] } });
    expect(await code(() => other.reader.headings("LLS:TEST2"))).toBe("wrong_book");
    expect(other.steps).not.toContain("headings");
  });
  it("returns the owner's own tab to where it was", async () => {
    const { reader, steps } = fakeLogos({ newTab: false });
    await reader.read("LLS:TEST", PASSAGE);
    expect(steps).toEqual(["open", "tab", "read", "tab", "back", `close ${TABS}`]);
  });
  it("does not go back in a tab that did not move, and says so when that is not certain", async () => {
    const there = fakeLogos({ newTab: false, confirmed: "there" });
    expect((await there.reader.read("LLS:TEST", PASSAGE)).tidied).toBe(true);
    const unknown = fakeLogos({ newTab: false, confirmed: false });
    expect((await unknown.reader.read("LLS:TEST", PASSAGE)).tidied).toBe(false);
    for (const { steps } of [there, unknown]) expect(steps).toEqual(["open", "tab", "read", "tab", `close ${TABS}`]);
    // Logos can write its history later than the reader first looked.
    const late = fakeLogos({ newTab: false, confirmed: false, late: true });
    expect((await late.reader.read("LLS:TEST", PASSAGE)).tidied).toBe(true);
    expect(late.steps).toEqual(["open", "tab", "read", "tab", "back", `close ${TABS}`]);
  });
  it.each([
    ["another place", { place: "Romans 8:1" }, "wrong_place"],
    ["a notebook of the owner's", { place: "", confirmed: false }, "wrong_place"],
    ["another book at the same place, although the right one opened too", { confirmed: true, sheets: [sheet(VERSE, "The Second Test Bible. (2020). Press.")] }, "wrong_book"],
    ["a page without a citation", { sheets: [{ ...PAGE, pieces: PAGE.pieces.slice(0, 1) }] }, "not_read"],
    ["pages of two books", { sheets: [PAGE, sheet(VERSE, "The Second Test Bible. (2020). Press.")] }, "not_read"],
    ["another verse than Logos names", { sheets: [sheet([[["29 ", 9], ["For whom", 12]]], CITATION)] }, "wrong_text"],
    ["no text", { answers: { read: [{ outcome: "not_done", detail: "Logos shows no text to export for this place" }] } }, "not_read"],
  ])("returns nothing from %s, and still tidies up", async (_what, change, expected) => {
    const { reader, steps } = fakeLogos(change);
    expect(await code(() => reader.read("LLS:TEST", PASSAGE))).toBe(expected);
    expect(steps.at(-1)).toBe(`close ${TABS}`);
  });
  it("discloses a reused tab whose Back action did not verify its location", async () => {
    const { reader, steps } = fakeLogos({ newTab: false, answers: { back: [{ outcome: "done", detail: "", positionVerified: false }] } });
    expect((await reader.read("LLS:TEST", PASSAGE)).tidied).toBe(false);
    expect(steps.at(-1)).toBe(`close ${TABS}`);
  });
  it("says so when it could not tidy up, and still closes what it can", async () => {
    const { reader, steps } = fakeLogos({ newTab: false, answers: { back: [{ outcome: "not_done", detail: "the Logos window does not take keys" }] } });
    expect((await reader.read("LLS:TEST", PASSAGE)).tidied).toBe(false);
    expect(steps.at(-1)).toBe(`close ${TABS}`);
  });
  it("names the place that opened instead", async () => {
    const { reader } = fakeLogos({ place: "Romans 8:1" });
    await expect(reader.read("LLS:TEST", PASSAGE)).rejects.toThrow("opened at “Romans 8:1”");
  });
  it("never repeats what another panel showed", async () => {
    const { reader } = fakeLogos({ place: "My private title", confirmed: false, sheets: [sheet([[["private", 12]]], "private")] });
    await expect(reader.read("LLS:TEST", PASSAGE)).rejects.toThrow(/^(?!.*private).*$/);
  });
  it.each([[true, "read"], [false, "wrong_book"]])("believes a book that cites itself by another title only when the history has it too (%s)", async (confirmed, expected) => {
    const { reader } = fakeLogos({ place: "Covenant", confirmed, sheets: [sheet([[["An agreement.", 12]]], "Smith, A. B. (1900). In Illustrated Work. Press.")] });
    expect(await code(() => reader.read("LLS:DICT", { kind: "headword", headword: "covenant" }))).toBe(expected);
  });
  it("touches nothing for a book that is not in the library", async () => {
    const { reader, steps } = fakeLogos();
    expect(await code(async () => reader.read("LLS:OTHER", PASSAGE))).toBe("unknown_book");
    expect(steps).toEqual([]);
  });
});

describe("books with the same title", () => {
  const verse = (citation: string) => [sheet([[["On these words", 12]]], citation)], library = () => new Map([
    ["LLS:HALL", { title: "Romans", type: "text.monograph.commentary", authors: "Hall, H." }], ["LLS:REED", { title: "Romans", type: "text.monograph.commentary", authors: "Reed, R." }], ["LLS:NEW", { title: "Romans (Revised)", type: "text.monograph.commentary", authors: "Hall, H." }],
    ["LLS:EPISTLES", { title: "The Epistles of Paul", type: "text.monograph.commentary", authors: "Reed, R." }],
  ]);
  const read = (id: string, citation: string, confirmed: boolean) => { const logos = fakeLogos({ sheets: verse(citation), confirmed }); (logos.reader as unknown as { deps: ReaderDeps }).deps.library = library; return logos.reader.read(id, PASSAGE).then(({ identifiedBy }) => identifiedBy, (error: { code?: string }) => error.code); };
  it("are told apart by their author or edition", async () => {
    expect(await read("LLS:REED", "Reed, R. (1990). Romans. Press.", false)).toBe("citation");
    // The history says that the right one opened too, but this text is from the other.
    expect(await read("LLS:HALL", "Reed, R. (1990). Romans. Press.", true)).toBe("wrong_book");
    expect(await read("LLS:HALL", "Hall, H. (2019). Romans (Revised). Press.", true)).toBe("wrong_book");
    expect(await read("LLS:NEW", "Hall, H. (2019). Romans (Revised). Press.", false)).toBe("citation");
    expect(await read("LLS:HALL", "Reed, R. The Epistles of Paul (Romans 8:28). Press.", false)).toBe("wrong_book");
    expect(await read("LLS:HALL", "Reed, R. The Epistles of Paul: Romans 8:28. Press.", true)).toBe("wrong_book");
  });
  it("need the history of Logos when the citation does not say which it is", async () => {
    expect(await read("LLS:REED", "Romans. (1990). Press.", true)).toBe("history");
    expect(await read("LLS:REED", "Romans. (1990). Press.", false)).toBe("wrong_book");
  });
});

describe("a chapter", () => {
  const chapter = (last: number) => [sheet(Array.from({ length: last }, (_, i) => [[`${i + 1} `, 9], [`Words of verse ${i + 1}.`, 12]] as [string, number][]), CITATION)];
  it("is not passed off as whole when Logos stops early", async () => {
    const read = (place: string, last: number, reference = "Romans 8") => fakeLogos({ place, sheets: chapter(last) }).reader.read("LLS:TEST", { kind: "bible", reference });
    expect(await read("Romans 8:1–11", 11)).toMatchObject({ stopsAt: 11 });
    expect(await read("Romans 8", 2)).toMatchObject({ stopsAt: 2 });
    expect(await read("Romans 8", 39)).toMatchObject({ stopsAt: null });
    // Also when it is one verse, although some editions count one less.
    expect(await read("Romans 8:1–38", 38)).toMatchObject({ stopsAt: 38 });
    expect(await read("Romans 8:1–11", 11, "Romans 8:1–11")).toMatchObject({ stopsAt: null });
  });
  it("keeps verses that are printed together, and says which one has no number", async () => {
    const joined = [sheet([[["1 ", 9], ["One.", 12]], [["2–3 ", 9], ["Two and three.", 12]], [["4 ", 9], ["Four.", 12]]], CITATION)];
    expect(await fakeLogos({ place: "Romans 8:1–4", sheets: joined }).reader.read("LLS:TEST", { kind: "bible", reference: "Romans 8:1–4" })).toMatchObject({ verses: [{ verse: 1 }, { verse: 2, to: 3 }, { verse: 4 }], uncertain: [] });
    const missing = [sheet([[["1 ", 9], ["One.", 12]], [["3 ", 9], ["Three.", 12]]], CITATION)];
    expect(await fakeLogos({ place: "Romans 8:1–3", sheets: missing }).reader.read("LLS:TEST", { kind: "bible", reference: "Romans 8:1–3" })).toMatchObject({ uncertain: [expect.stringContaining("no number to verse 8:2.")] });
  });
});

describe("a reader that was ended halfway", () => {
  it("keeps recovery metadata but never closes a replacement tab based on geometry", async () => {
    const first = fakeLogos({ answers: { close: Array(9).fill({ outcome: "not_done", detail: "the program was ended" }) } }), file = join(dir, "library-tab.json");
    await first.reader.read("LLS:TEST", PASSAGE);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual([{ tabs: TABS, mine: MINE, away: "", at: expect.any(Number) }]);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const next = fakeLogos();
    expect((await next.reader.read("LLS:TEST", PASSAGE)).tidied).toBe(false);
    expect(next.steps).toEqual(["open", "tab", "read", `close ${TABS}`]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual([]);
  });
  it("does not close what is by now more likely a tab of the owner's", async () => {
    writeFileSync(join(dir, "library-tab.json"), JSON.stringify([{ tabs: TABS, mine: MINE, away: "", at: -700_000 }]));
    const { reader, steps } = fakeLogos();
    expect((await reader.read("LLS:TEST", PASSAGE)).tidied).toBe(false);
    expect(steps[0]).toBe("open");
    expect((await reader.read("LLS:TEST", PASSAGE)).tidied).toBe(true);
  });
  it("is not stopped by a damaged file", async () => {
    writeFileSync(join(dir, "library-tab.json"), "{");
    expect((await fakeLogos().reader.read("LLS:TEST", PASSAGE)).tidied).toBe(true);
  });
});

describe("the owner comes first", () => {
  it("waits until the owner leaves Logos", async () => {
    const { reader, steps } = fakeLogos({ answers: { open: [IN_USE, IN_USE] } });
    await reader.read("LLS:TEST", PASSAGE);
    expect(steps.slice(0, 4)).toEqual(["open", "open", "open", "tab"]);
  });
  it("gives up when they stay", async () => {
    const { reader, steps } = fakeLogos({ answers: { open: Array(100).fill(IN_USE) } });
    expect(await code(() => reader.read("LLS:TEST", PASSAGE))).toBe("in_use");
    expect(new Set(steps)).toEqual(new Set(["open"]));
  });
  it("stops cleanup when the owner has taken over Logos", async () => {
    const { reader, steps } = fakeLogos({ away: "minimized", answers: { read: [IN_USE], close: [IN_USE] } });
    expect(await code(() => reader.read("LLS:TEST", PASSAGE))).toBe("in_use");
    expect(steps).toEqual(["open", "tab", "read"]);
  });
  it.each([true, false])("leaves tabs alone after an owner interruption (confirmed in history: %s)", async (confirmed) => {
    const { reader, steps } = fakeLogos({ confirmed, answers: { tab: [{ outcome: "done", detail: "", added: 1, mine: MINE, ownerThere: true }], read: [IN_USE] } });
    expect(await code(() => reader.read("LLS:TEST", PASSAGE))).toBe("in_use");
    expect(steps).toEqual(["open", "tab", "read"]);
  });
  it("reports deferred cleanup but starts the next read without touching the old tab", async () => {
    const answers: Record<string, HelperReply[]> = { read: [IN_USE], close: Array(100).fill(IN_USE) }, { reader, steps } = fakeLogos({ answers });
    expect(await code(() => reader.read("LLS:TEST", PASSAGE))).toBe("in_use");
    delete answers.close;
    steps.length = 0;
    expect((await reader.read("LLS:TEST", PASSAGE)).tidied).toBe(false);
    expect(steps).toEqual(["open", "tab", "read", `close ${TABS}`]);
  });
  it("does not go back in a tab of the owner's after they have been there", async () => {
    const { reader, steps } = fakeLogos({ newTab: false, answers: { read: [IN_USE] } });
    expect(await code(() => reader.read("LLS:TEST", PASSAGE))).toBe("in_use");
    expect(steps).toEqual(["open", "tab", "read"]);
  });
  it("leaves a tab alone when it is not certainly its own, and says so", async () => {
    const { reader, closes } = fakeLogos({ answers: { close: [{ outcome: "owner_input", detail: "The hardware input count changed" }] } });
    expect((await reader.read("LLS:TEST", PASSAGE)).tidied).toBe(false);
    expect(closes).toEqual([{ tabs: TABS, away: "", mine: MINE }]);
  });
  it("refuses at once when Logos is on another desktop", async () => {
    const { reader, steps } = fakeLogos({ answers: { open: [ELSEWHERE] } });
    expect(await code(() => reader.read("LLS:TEST", PASSAGE))).toBe("other_desktop");
    expect(steps).toEqual(["open"]);
  });
  it("does not try to close a tab after the active Space changed", async () => {
    const { reader, steps } = fakeLogos({ answers: { read: [ELSEWHERE], close: [ELSEWHERE, ELSEWHERE] } });
    expect(await code(() => reader.read("LLS:TEST", PASSAGE))).toBe("other_desktop");
    expect(steps).toEqual(["open", "tab", "read"]);
  });
  it("does not start another open when the request expires during an owner wait", async () => {
    const { reader, steps } = fakeLogos({ answers: { open: [IN_USE] } });
    const beforeOpen = () => { if (steps.length) throw new Stop("no_time", "Expired"); };
    expect(await code(() => reader.read("LLS:TEST", PASSAGE, { beforeOpen }))).toBe("no_time");
    expect(steps).toEqual(["open"]);
  });
  it("leaves the tab alone when the screen locks during a read", async () => {
    const locked = { outcome: "locked", detail: "the Mac is locked" };
    const { reader, steps } = fakeLogos({ answers: { read: [locked] } });
    expect(await code(() => reader.read("LLS:TEST", PASSAGE))).toBe("mac_locked");
    expect(steps).toEqual(["open", "tab", "read"]);
  });
});

describe("the lock shared with changes to notes", () => {
  it("is held during a read and free afterwards", async () => {
    const { reader } = fakeLogos();
    await reader.read("LLS:TEST", PASSAGE);
    for (const name of [READING_LOCK, "writer.lock"]) {
      const release = await acquireLock(dir, 0, name);
      expect(release).not.toBeNull();
      await release!();
    }
  });
  it("lets a change wait for a read, but not for another change", async () => {
    const reading = await acquireLock(dir, 0, READING_LOCK), lock = await acquireLock(dir);
    const change = acquireForChange(dir);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await lock!();
    await reading!();
    const held = await change;
    expect(held).not.toBeNull();
    expect(await acquireForChange(dir)).toBeNull();
    await held!();
  });
  it("declines the next writer when another writer owns the lock ahead of a reader", async () => {
    const writer = (await acquireLock(dir))!, readerWaiting = (await acquireLock(dir, 0, READING_LOCK))!;
    const timer = setTimeout(() => { void writer(); }, 600);
    try {
      new Journal(dir).append({
        id: "11111111-1111-4111-8111-111111111111", state: "waiting", source: "fixture",
        request: "fixture", changes: [{ change: "create_notebook", notebook: "Fictional" }],
      });
      const competing = await acquireForChange(dir, 2);
      if (competing) await competing();
      expect(competing).toBeNull();
    } finally {
      clearTimeout(timer);
      await readerWaiting();
      await writer();
    }
  });
});

describe("the helper that reads", () => {
  it("has no way to move the pointer, or to use the clipboard, a file or the front app", () => {
    const own = READER_SOURCE.slice(READER_SOURCE.indexOf("// ---- Reading a book ----")).replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
    expect(own.length).toBeGreaterThan(1000);
    expect(own).not.toMatch(/mouseMoved|click\(|post\(\.|cghidEventTap|NSPasteboard|\.activate\(|tellActive|write\(to|AXFrontmost/i);
    // Its only click goes to an empty spot, and to Logos alone.
    expect(own.match(/send\(.*/g)).toEqual(["send(.leftMouseDown, spot, to: window); pause(0.03)", "send(.leftMouseUp, spot, to: window)"]);
    expect(own).toContain("configuration.activates = false");
  });
  // Every request here is turned away before the helper does anything in Logos.
  it.runIf(canBuild)("compiles, and refuses what it does not know", async () => {
    const binary = await buildSwift("reader", READER_SOURCE, [], dir);
    const ask = (input: object) => JSON.parse(execFileSync(binary, { input: JSON.stringify(input), encoding: "utf8" })).outcome;
    for (const request of [{}, { command: "open" }, { command: "read", mode: "foreground" }, { command: "print", mode: "background" }, { command: "open", mode: "background", link: "logos4:Search;q=x" }]) {
      expect(["not_done", "in_use"]).toContain(ask(request));
    }
  }, 60_000);
});

describe("what the second review found", () => {
  const SHELF = new Map([
    ["LLS:STOTT", { title: "Romans", type: "text.monograph.commentary", authors: "Stott, John" }],
    ["LLS:DUNN", { title: "Romans: A Word Commentary", type: "text.monograph.commentary", authors: "Dunn, James" }],
    ["LLS:DUNN9", { title: "Romans 9–16, Volume 38B", type: "text.monograph.commentary", authors: "Dunn, James" }],
    ["LLS:BIB", { title: "The Test Bible", type: "text.monograph.bible", authors: "" }],
  ]);
  const on = (change: Parameters<typeof fakeLogos>[0], pages: { scope?: string; total: number; sheets: Sheet[] }[] = []) => {
    const logos = fakeLogos(change), { deps } = logos.reader as unknown as { deps: ReaderDeps }, own = deps.helper;
    deps.library = () => SHELF;
    deps.helper = async (command, request) => { const reply = await own(command, request), page = command === "read" && pages.find(({ scope }) => scope === request!.scope); return page ? { ...reply, pages: page.total, sheets: page.sheets } : reply; };
    return logos.reader;
  };
  const verse = (n: number): Parameters<typeof sheet>[0][number] => [[`${n} `, 9], [`Words of verse ${n}.`, 12]];

  it("does not take the book of another author with nearly the same title", async () => {
    const page = (citation: string) => [sheet([[["On this verse.", 12]]], citation)];
    for (const citation of ["Dunn, J. (1988). Romans. Word.", "Dunn, J. D. G. (1988). Romans 9–16 (Vol. 38B). Word."]) expect(await code(() => on({ sheets: page(citation), confirmed: false, newTab: false }).read("LLS:STOTT", PASSAGE)), citation).toBe("wrong_book");
    // Without any author, the history has to say it.
    expect(await code(() => on({ sheets: page("Romans. (1994). Press."), confirmed: "there", newTab: false }).read("LLS:STOTT", PASSAGE))).toBe("wrong_book");
    expect(await on({ sheets: page("Romans. (1994). Press.") }).read("LLS:STOTT", PASSAGE)).toMatchObject({ identifiedBy: "history" });
    expect(await on({ sheets: page("Stott, J. (1994). The message of Romans. IVP."), confirmed: "there", newTab: false }).read("LLS:STOTT", PASSAGE)).toMatchObject({ identifiedBy: "citation" });
    // Volumes of one author differ in their numbers.
    expect(await code(() => on({ sheets: page("Dunn, J. (1988). Romans 9–16 (Vol. 38B). Word commentary.") }).read("LLS:DUNN", PASSAGE))).toBe("wrong_book");
  });
  it("gives the part with the passage when the section is too long to come to it", async () => {
    const cited = "Stott, J. (1994). The message of Romans. IVP.", early = sheet([[["On the first verses, and nothing about this one.", 12]]], cited), at = sheet([[["On verses 26 to 30, at last.", 12]]], cited);
    const read = (scope: string) => on({ place: "Romans 8:26–30", contents: { section: "Romans 8", above: [], under: [] } }, [{ scope: "section", total: 40, sheets: scope === "late" ? [early] : [early, at] }, { scope: "place", total: 1, sheets: [at] }]).read("LLS:STOTT", PASSAGE);
    expect(await read("late")).toMatchObject({ text: "On verses 26 to 30, at last.", from: 0, wider: true, cutShort: true, pages: { read: 1, total: 1 } });
    const whole = await read("all");
    expect(whole).not.toHaveProperty("cutShort");
    expect(whole.text.slice(whole.from)).toBe("On verses 26 to 30, at last.");
  });
  it("reads on after verses that a Bible leaves out, and says which", async () => {
    const lines = [40, 41, 42, 45, 46, 47].map(verse), reader = () => on({ place: "Luke 22:40–47", sheets: [sheet(lines, "The Test Bible. Press.")] });
    for (const scope of [undefined, "section"] as const) {
      const found = await reader().read("LLS:BIB", { kind: "bible", reference: "Luke 22:40-47" }, { scope });
      expect(found.verses.map(({ verse }) => verse)).toEqual([40, 41, 42, 45, 46, 47]);
      expect(found.uncertain[0]).toContain("no number to verse 22:43 to 44");
    }
  });
  it("asks for time before each further visit for a search result", async () => {
    const reader = on({ sheets: [sheet([[["Other words.", 12]]], "Stott, J. (1994). The message of Romans. IVP.")], place: "Page 5" });
    const found = { rank: 1, heading: "x", snippet: { kind: "approximate_snippet", text: "nothing like that at all" }, source: "", hits: 1, resourceId: "LLS:STOTT", candidates: ["LLS:STOTT"], title: "Romans", places: [{ kind: "page", page: "5" }], link: null, at: { screen: 0, from: 1, to: 2, line: "" } } as const;
    expect(await code(() => reader.readResult("x", found as never, { goOn: () => false }))).toBe("no_time");
  });
});
