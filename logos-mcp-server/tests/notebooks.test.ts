import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NotebookReader } from "../src/services/notebooks.js";
import { readRichText } from "../src/services/rich-text.js";
import { FakeLogos, id, OLD_NOTE, SERMON_NOTE, SERMONS, STUDY } from "./writer/fake-logos.js";

describe("reading a note's stored text", () => {
  it("keeps paragraphs, links and characters exactly", () => {
    const stored = '<Paragraph><Run Text="Paul&#x27;s &quot;point&quot; — "/><Reference Reference="bible+nkjv.66.12.6" IsLink="True"><Run Text="Romans 12:6"/></Reference><Run Text="."/></Paragraph><Paragraph/><Paragraph><Run Text="אהבה 😀"/></Paragraph>';
    expect(readRichText(stored)).toMatchObject({ paragraphs: ["Paul's \"point\" — Romans 12:6.", "", "אהבה 😀"], complete: true });
  });
  it("names formatting, and says when something is unknown", () => {
    expect(readRichText('<Paragraph><Run FontBold="True" Text="a"/></Paragraph>').formatting).toEqual(["bold"]);
    expect(readRichText("<Mystery>a</Mystery>").complete).toBe(false);
    expect(readRichText(null)).toMatchObject({ paragraphs: [], complete: true });
  });
});

describe("finding notebooks and notes", () => {
  let logos: FakeLogos, reader: NotebookReader;
  beforeEach(() => { logos = new FakeLogos(); reader = new NotebookReader(() => logos.dbPath); });
  afterEach(() => logos.close());
  const code = (work: () => unknown) => { try { work(); return "none"; } catch (e) { return (e as { code: string }).code; } };

  it("lists notebooks with what they hold", () => {
    expect(reader.notebooks()).toEqual(expect.arrayContaining([expect.objectContaining({ notebookId: SERMONS, title: "Sermons", notes: 1, highlights: 1, titleIsShared: false })]));
  });
  it("finds one by ID or exact title, and never guesses between namesakes", () => {
    expect(reader.notebook("Study").notebookId).toBe(STUDY);
    const twin = logos.addNotebook("Study");
    expect(code(() => reader.notebook("Study"))).toBe("ambiguous");
    expect(reader.notebook(twin)).toMatchObject({ notebookId: twin, titleIsShared: true });
    expect(code(() => reader.notebook("Studies"))).toBe("not_found");
  });
  it("searches text and passages, and leaves out the trash", () => {
    logos.addNote(id(150), STUDY, "Grace\nabounds", "John 3:16-18");
    expect(reader.notes({ query: "ABOUNDS" }).notes.map((n) => n.noteId)).toEqual([id(150)]);
    expect(reader.notes({ passage: "John 3:17" }).notes.map((n) => n.noteId)).toEqual([id(150)]);
    expect(reader.note(id(150))).toMatchObject({ text: "Grace\nabounds" });
    logos.db.prepare("UPDATE Notebooks SET IsTrashed = 1 WHERE ExternalId = ?").run(SERMONS);
    const found = reader.notes({}).notes.map((n) => n.noteId);
    expect(found).toContain(OLD_NOTE);
    expect(found).not.toContain(SERMON_NOTE);
  });
});
