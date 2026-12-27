import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { join } from "path";
import { cleanupFixtureDirs, createDb, makeFixtureDirs, useFixtureDirs, type FixtureDirs } from "../helpers/fixtures.js";
import { CATALOG_SCHEMA } from "../helpers/schemas.js";

const RECORDS = `
  INSERT INTO Records (ResourceId, AbbreviatedTitle, Type, Title, Authors, Subjects, Description, Languages, UseCount, ReferenceSupersets, MilestoneIndexes, Availability, IsDataset) VALUES
    ('LLS:COMM', 'ATC', 'text.monograph.commentary.bible', 'A Test Commentary on John', 'Writer, A.\tWriter, B.', 'Gospels', '', 'en', 3, 'bible.64', 'Reference;bible;1000\tReference;page;1000', 2, 0),
    ('LLS:LEX', '', 'text.monograph.lexicon', 'A Test Lexicon', 'Writer, C.', 'Hebrew language', '', 'en he', 9, '', 'Reference;bdb;9900\tHeadword;he;8400', 2, 0),
    ('LLS:PLAIN', '', 'text.monograph', 'A Plain Book', '', 'Language, Hebrew', '', 'nl', 1, '', '', 2, 0),
    ('LLS:NOTOWNED', '', 'text.monograph', 'A Test Book for Sale', '', 'Gospels', '', 'en', 50, '', '', 3, 0);
`;

describe("findBooks", () => {
  let dirs: FixtureDirs, findBooks: typeof import("../../src/library/books.js").findBooks;
  beforeAll(async () => {
    dirs = makeFixtureDirs();
    createDb(join(dirs.catalogDir, "LibraryCatalog", "catalog.db"), `${CATALOG_SCHEMA} ALTER TABLE Records ADD COLUMN MilestoneIndexes text not null default ''; ${RECORDS}`);
    useFixtureDirs(dirs);
    ({ findBooks } = await import("../../src/library/books.js"));
  });
  afterAll(() => cleanupFixtureDirs(dirs));
  const ids = (query: Parameters<typeof findBooks>[0]) => findBooks(query).map((book) => book.resourceId);

  it("gives the owner's books, those used most first, as metadata", () => {
    expect(ids({ about: "test" })).toEqual(["LLS:LEX", "LLS:COMM"]);
    expect(findBooks({ about: "commentary" })).toEqual([{ kind: "metadata", resourceId: "LLS:COMM", title: "A Test Commentary on John", abbreviation: "ATC", authors: "Writer, A.; Writer, B.", type: "Commentary", languages: "en", opensAt: { passage: true, page: true, headword: [] } }]);
  });
  it("says how each can be opened", () => {
    expect(findBooks({ type: "Lexicon" })[0].opensAt).toEqual({ passage: false, page: false, headword: ["he"] });
    expect(findBooks({ about: "plain" })[0].opensAt).toEqual({ passage: false, page: false, headword: [] });
  });
  it("finds words that stand apart, and keeps to the passage, the language and the limit", () => {
    expect(ids({ about: "hebrew language" })).toEqual(["LLS:LEX"]);
    expect(ids({ about: "hebrew plain" })).toEqual(["LLS:PLAIN"]);
    expect(ids({ passage: "John 5:1" })).toEqual(["LLS:COMM"]);
    expect(ids({ passage: "Romans 5:1" })).toEqual([]);
    expect(ids({ language: "nl" })).toEqual(["LLS:PLAIN"]);
    expect(ids({ limit: 1 })).toEqual(["LLS:LEX"]);
    expect(ids({ about: "nothing like this" })).toEqual([]);
  });
});
