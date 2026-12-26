import { appendFileSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acquireLock } from "../../src/writer/journal.js";
import { checkAnchor, type Operation } from "../../src/writer/operations.js";
import { LOGOS_APP, Stop } from "../../src/writer/types.js";
import { FakeLogos, HIGHLIGHT, id, OLD_NOTE, richText, SERMON_NOTE, SERMONS, STUDY } from "./fake-logos.js";

let logos: FakeLogos;
beforeEach(() => { logos = new FakeLogos(); });
afterEach(() => logos.close());

const TEXT = "Paul's \"point\" isn't rank — see Romans 12:6.\n\n“Why?” asked José; ἀγάπη, אהבה, 😀 (100%).";
const create: Operation = { change: "create_note", notebook: "Study", anchor: "Rom 8:28", text: TEXT };
const study: Operation[] = [
  { change: "create_notebook", title: "Gifts" },
  { change: "create_note", notebook: "Gifts", anchor: "John 3:16-18", text: "First" },
  { change: "create_note", notebook: "Gifts", text: "Second" },
  { change: "create_note", notebook: "Gifts", anchor: "John 3:16", text: "Third" },
];
const refusal = (operations: Operation[], more = {}) => logos.run(operations, more).then(() => null, (e) => e.code);

describe("each change", () => {
  it("creates an anchored note with its exact text", async () => {
    const r = await logos.run([create]);
    expect(r).toMatchObject({ state: "finished", changes: [{ result: "done", anchor: "Romans 8:28" }] });
    expect(logos.row(r.changes[0].noteId!)).toMatchObject({ ContentRichText: richText(TEXT), NotebookExternalId: STUDY });
    expect(logos.steps).toEqual(["startNote:Study/Romans 8:28", `enterText:=>${TEXT}`]);
  });
  it("creates an unanchored note", async () => {
    const r = await logos.run([{ change: "create_note", notebook: STUDY, text: "Free" }]);
    expect(logos.row(r.changes[0].noteId!).AnchorsJson).toBeNull();
  });
  it("replaces, moves and deletes a note without touching the rest of it", async () => {
    expect((await logos.run([{ change: "update_note", noteId: OLD_NOTE, text: "New" }])).state).toBe("finished");
    expect(logos.steps).toEqual(["enterText:Old note=>New"]);
    expect((await logos.run([{ change: "move_note", noteId: OLD_NOTE, notebook: "Sermons" }])).state).toBe("finished");
    expect(logos.row(OLD_NOTE)).toMatchObject({ ContentRichText: richText("New"), NotebookExternalId: SERMONS, IsTrashed: 0 });
    expect((await logos.run([{ change: "delete_note", noteId: OLD_NOTE }])).state).toBe("finished");
    expect(logos.row(OLD_NOTE)).toMatchObject({ IsTrashed: 1, IsDeleted: 0 });
  });
  it("creates, renames and deletes a notebook with its contents", async () => {
    const made = await logos.run([{ change: "create_notebook", title: "Gifts" }]);
    expect(made.changes[0]).toMatchObject({ result: "done", notebookId: expect.stringMatching(/^[0-9a-f]{32}$/) });
    expect((await logos.run([{ change: "rename_notebook", notebook: "Gifts", title: "Spiritual gifts" }])).state).toBe("finished");
    expect((await logos.run([{ change: "delete_notebook", notebook: "Sermons" }])).state).toBe("finished");
    expect(logos.db.prepare("SELECT IsTrashed FROM Notebooks WHERE ExternalId = ?").get(SERMONS)).toEqual({ IsTrashed: 1 });
    expect(await refusal([{ change: "update_note", noteId: SERMON_NOTE, text: "x" }])).toBe("note_in_trash");
    expect(await logos.run([{ change: "delete_note", noteId: SERMON_NOTE }])).toMatchObject({ changes: [{ result: "already_done" }] });
    expect(logos.row(OLD_NOTE).IsTrashed).toBe(0);
  });
});

describe("where the changes are made", () => {
  const front = (bundleId: string) => { logos.app = { ...logos.app, frontApp: bundleId }; };
  const waiting = () => logos.journal.records().at(-1)!.message?.startsWith("Waiting, because Logos is in front.");

  it("is the background, where no app is brought to the front", async () => {
    expect((await logos.run(study)).state).toBe("finished");
    expect(logos.mode).toBe("background");
    expect(logos.calls.filter((c) => /^(activate|restoreFront)/.test(c))).toEqual([]);
    expect(logos.approvals[0].note).toMatch(/keep working in other apps/);
  });
  it("is the foreground only when the owner chose it, and gives the screen back", async () => {
    logos.settings.foreground = true;
    expect((await logos.run([create])).state).toBe("finished");
    expect(logos.mode).toBe("foreground");
    expect(logos.calls).toContain("activate");
    expect(logos.calls.at(-1)).toBe("restoreFront:com.example.editor");
    expect(logos.approvals[0].note).toMatch(/Do not use the mouse or keyboard/);
  });
  it("never turns into the foreground when the background fails", async () => {
    logos.replies.startNote = { outcome: "not_done", detail: "no panel" };
    expect(await logos.run([create])).toMatchObject({ state: "refused", reason: "not_done" });
    expect(logos.calls.filter((c) => /^(activate|restoreFront)/.test(c))).toEqual([]);
    expect(logos.steps).toHaveLength(1);
  });
  it("waits while the owner is in Logos, and says so", async () => {
    front(LOGOS_APP);
    let said = false, sleeps = 0;
    logos.onSleep = () => { said ||= waiting() === true && logos.steps.length === 0; if (++sleeps === 30) front("com.example.editor"); };
    expect((await logos.run([create])).state).toBe("finished");
    expect(said).toBe(true);
  });
  it("gives up when the owner stays in Logos, and continues when asked again", async () => {
    logos.after.createNotebook = () => front(LOGOS_APP);
    expect(await logos.run(study)).toMatchObject({ state: "stopped", reason: "logos_in_use" });
    expect(logos.steps).toEqual(["createNotebook:Gifts"]);
    front("com.example.editor");
    expect((await logos.run(study)).state).toBe("finished");
    expect(logos.count("Notes")).toBe(6);
  });
  it("can be cancelled while it waits", async () => {
    front(LOGOS_APP);
    logos.onSleep = () => logos.cancel.abort();
    expect(await logos.run([create])).toMatchObject({ state: "refused", reason: "cancelled" });
  });
  it("starts a change over when the owner stepped in before it began", async () => {
    logos.interruptions = 2;
    expect(await logos.run([create])).toMatchObject({ state: "finished", changes: [{ result: "done" }] });
    expect(logos.count("Notes")).toBe(4);
  });
  it("checks the target again before it starts over", async () => {
    logos.interruptions = 1;
    logos.before.enterText = () => { logos.db.prepare("UPDATE Notes SET ContentRichText = ? WHERE ExternalId = ?").run(richText("Mine"), OLD_NOTE); };
    expect(await logos.run([{ change: "update_note", noteId: OLD_NOTE, text: "New" }])).toMatchObject({ state: "refused", reason: "changed_since_approval" });
    expect(logos.row(OLD_NOTE).ContentRichText).toBe(richText("Mine"));
  });
  it("finishes a note it already started instead of making a second one", async () => {
    logos.after.startNote = () => { logos.interruptions = 2; };
    expect((await logos.run([create])).state).toBe("finished");
    expect(logos.steps.map((s) => s.split(":")[0])).toEqual(["startNote", "enterText", "enterText", "enterText"]);
    expect(logos.count("Notes")).toBe(4);
  });
  it("does not try forever", async () => {
    logos.interruptions = Infinity;
    expect(await logos.run([create])).toMatchObject({ state: "refused", reason: "logos_in_use" });
    expect(logos.count("Notes")).toBe(3);
  });
});

describe("what the owner sees", () => {
  it("is every word of a batch, once", async () => {
    await logos.run(study, { source: "ChatGPT" });
    expect(logos.approvals).toHaveLength(1);
    expect(logos.approvals[0]).toMatchObject({ title: "Make 4 changes in Logos?", source: "ChatGPT", destructive: false });
    expect(logos.approvals[0].items.map((i) => i.text)).toEqual([undefined, "First", "Second", "Third"]);
  });
  it("names what a deletion takes with it", async () => {
    await logos.run([{ change: "delete_notebook", notebook: "Sermons" }]);
    expect(logos.approvals[0]).toMatchObject({ destructive: true, button: "Move to trash", items: [{ warning: "Its 1 note and 1 highlight go to the trash with it.", text: "1. Sermon idea (without an anchor)" }] });
  });
  it("shows old and new text and lost formatting", async () => {
    logos.db.prepare("UPDATE Notes SET ContentRichText = ? WHERE ExternalId = ?").run('<Paragraph><Run FontBold="True" Text="Old note"/></Paragraph>', OLD_NOTE);
    await logos.run([{ change: "update_note", noteId: OLD_NOTE, text: "New" }]);
    expect(logos.approvals[0].items[0]).toMatchObject({ before: "Old note", text: "New", warning: "This formatting will be lost: bold." });
  });
  it.each(["declined", "expired"] as const)("changes nothing when %s", async (answer) => {
    logos.answer = answer;
    expect(await logos.run(study)).toMatchObject({ state: "refused", reason: answer });
    expect(logos.steps).toEqual([]);
  });
  it.each<[string, Operation, () => void]>([
    ["the note's text", { change: "update_note", noteId: OLD_NOTE, text: "New" }, () => logos.db.prepare("UPDATE Notes SET ContentRichText = ? WHERE ExternalId = ?").run(richText("Edited"), OLD_NOTE)],
    ["the notebook's contents", { change: "delete_notebook", notebook: "Sermons" }, () => logos.addNote(id(150), SERMONS, "Late")],
    ["the notebook's title", create, () => logos.db.prepare("UPDATE Notebooks SET Title = 'Other' WHERE ExternalId = ?").run(STUDY)],
    ["the owner's settings", create, () => (logos.settings = { ...logos.settings, changes: [] })],
    ["a second notebook with the title", create, () => logos.addNotebook("Study")],
  ])("stops when %s changed while asking", async (_what, operation, change) => {
    logos.whileAsking = change;
    expect((await logos.run([operation])).state).toBe("refused");
    expect(logos.steps).toEqual([]);
  });
});

describe("a study", () => {
  it("creates the notebook and its notes in order", async () => {
    expect(await logos.run(study)).toMatchObject({ state: "finished", changes: study.map(() => ({ result: "done" })) });
    expect(logos.steps.filter((s) => s.startsWith("startNote"))).toEqual(["startNote:Gifts/John 3:16-18", "startNote:Gifts/null", "startNote:Gifts/John 3:16"]);
  });
  it("continues after an interruption without repeating finished changes", async () => {
    let notes = 0;
    logos.before.startNote = () => { if (++notes === 2) logos.replies.startNote = { outcome: "not_done", detail: "the panel was closed" }; };
    expect(await logos.run(study)).toMatchObject({ state: "stopped", reason: "not_done", changes: [{ result: "done" }, { result: "done" }, { result: "not_done" }, { result: "waiting" }] });
    logos.before = {}; logos.replies = {}; logos.calls.length = 0;
    expect(await logos.run(study)).toMatchObject({ state: "finished", changes: [{ result: "already_done" }, { result: "already_done" }, { result: "done" }, { result: "done" }] });
    expect(logos.steps.filter((s) => s.startsWith("startNote"))).toHaveLength(2);
    expect(logos.approvals[1].items).toHaveLength(2);
    expect(logos.count("Notebooks")).toBe(3);
  });
  it("asks nobody when everything already exists", async () => {
    await logos.run(study);
    expect(await logos.run(study)).toMatchObject({ state: "finished", changes: study.map(() => ({ result: "already_done" })) });
    expect(logos.approvals).toHaveLength(1);
  });
  it("stops before the next change when cancelled", async () => {
    logos.after.enterText = () => logos.cancel.abort();
    expect(await logos.run(study)).toMatchObject({ state: "stopped", reason: "cancelled", changes: [{ result: "done" }, { result: "done" }, { result: "waiting" }, { result: "waiting" }] });
  });
  it("stops when the owner turns changes off", async () => {
    const settings = logos.settings;
    logos.after.createNotebook = () => Object.defineProperty(logos, "settings", { get: () => { throw new Stop("disabled", "off"); }, configurable: true });
    expect(await logos.run(study)).toMatchObject({ state: "stopped", reason: "disabled", changes: [{ result: "done" }, { result: "waiting" }, { result: "waiting" }, { result: "waiting" }] });
    Object.defineProperty(logos, "settings", { value: { ...settings }, writable: true });
  });
  it("stops when the owner withdraws a kind of change", async () => {
    logos.after.createNotebook = () => (logos.settings.changes = ["update"]);
    expect(await logos.run(study)).toMatchObject({ state: "stopped", reason: "change_not_allowed" });
    expect(logos.steps).toEqual(["createNotebook:Gifts"]);
  });
  it("does not mind Logos's own sync bookkeeping between changes", async () => {
    logos.onSleep = () => logos.db.exec("UPDATE Notes SET RevisionToken = hex(randomblob(4)), IsSyncing = 1 - IsSyncing; UPDATE Notebooks SET RevisionToken = hex(randomblob(4))");
    expect((await logos.run(study)).state).toBe("finished");
  });
});

describe("changes in one request that concern each other", () => {
  const same: Operation = { change: "create_note", notebook: "Study", anchor: "Romans 8:28", text: "Old note" };
  const inStudy = () => logos.db.prepare("SELECT count(*) AS n FROM Notes WHERE NotebookExternalId = ? AND IsTrashed = 0").get(STUDY);
  it.each<[string, Operation]>([
    ["moves away", { change: "move_note", noteId: OLD_NOTE, notebook: "Sermons" }],
    ["rewrites", { change: "update_note", noteId: OLD_NOTE, text: "Other" }],
  ])("does not count a note as made when an earlier change %s it", async (_what, first) => {
    expect(await logos.run([first, same])).toMatchObject({ state: "finished", changes: [{ result: "done" }, { result: "done" }] });
    expect(logos.db.prepare("SELECT count(*) AS n FROM Notes WHERE NotebookExternalId = ? AND ContentRichText = ?").get(STUDY, richText("Old note"))).toEqual({ n: 1 });
    expect(await logos.run([first, same])).toMatchObject({ changes: [{ result: "already_done" }, { result: "already_done" }] });
  });
  it("refuses to move a note next to an equal new one, and to change one it counts as made", async () => {
    const move: Operation = { change: "move_note", noteId: OLD_NOTE, notebook: "Sermons" };
    expect(await refusal([move, { ...same, notebook: "Sermons" }])).toBe("duplicate");
    expect(await refusal([{ ...same, notebook: "Sermons" }, move])).toBe("duplicate");
    expect(await refusal([same, move])).toBe("note_used_twice");
    expect(inStudy()).toEqual({ n: 1 });
  });
  it("adds a study to an old notebook only when that is asked", async () => {
    await logos.run(study);
    expect(await refusal([study[0], { change: "create_note", notebook: "Gifts", text: "Another study" }])).toBe("title_in_use");
  });
});

describe("repeating a request that stopped halfway", () => {
  const stopAt = (method: "trashNote" | "trashNotebook" | "startNote", n: number) => {
    let calls = 0;
    logos.before[method] = () => { if (++calls === n) logos.replies[method] = { outcome: "not_done", detail: "x" }; };
  };
  const again = async (operations: Operation[]) => {
    expect((await logos.run(operations)).state).toBe("stopped");
    logos.before = {}; logos.replies = {};
    return logos.run(operations);
  };
  it("continues deleting notes", async () => {
    logos.addNote(id(150), STUDY, "Second");
    stopAt("trashNote", 2);
    expect(await again([{ change: "delete_note", noteId: OLD_NOTE }, { change: "delete_note", noteId: id(150) }])).toMatchObject({ state: "finished", changes: [{ result: "already_done" }, { result: "done" }] });
  });
  it("continues deleting notebooks named by title", async () => {
    stopAt("trashNotebook", 2);
    expect(await again([{ change: "delete_notebook", notebook: "Study" }, { change: "delete_notebook", notebook: "Sermons" }])).toMatchObject({ state: "finished", changes: [{ result: "already_done" }, { result: "done" }] });
  });
  it("continues after a rename by the old title", async () => {
    stopAt("startNote", 1);
    expect(await again([{ change: "rename_notebook", notebook: "Study", title: "Romans" }, { change: "create_note", notebook: "Romans", text: "New" }])).toMatchObject({ state: "finished", changes: [{ result: "already_done" }, { result: "done" }] });
    expect(logos.approvals.at(-1)!.items).toHaveLength(1);
  });
  it("does not take another notebook in the trash for the one asked", async () => {
    await logos.run([{ change: "delete_notebook", notebook: "Study" }]);
    expect(await refusal([{ change: "delete_notebook", notebook: "Study" }, { change: "delete_notebook", notebook: "Sermons" }])).toBe("notebook_missing");
  });
});

describe("a doubtful result", () => {
  const cases: [string, Operation, () => void, string][] = [
    ["an unclear reply", create, () => (logos.replies.startNote = { outcome: "unknown", detail: "no answer" }), "unclear"],
    ["altered text", create, () => (logos.store = (s) => richText(s.replace("'", "’"))), "check_failed"],
    ["a lost paragraph", create, () => (logos.store = (s) => richText(s.replace("\n\n", "\n"))), "check_failed"],
    ["text entry that could not start", create, () => (logos.replies.enterText = { outcome: "not_done", detail: "no focus" }), "not_done"],
    ["the wrong notebook", create, () => (logos.after.startNote = () => logos.db.exec(`UPDATE Notes SET NotebookExternalId = '${SERMONS}' WHERE NoteId = (SELECT max(NoteId) FROM Notes)`)), "check_failed"],
    ["the wrong passage", create, () => (logos.after.startNote = () => logos.db.exec("UPDATE Notes SET AnchorsJson = '[]' WHERE NoteId = (SELECT max(NoteId) FROM Notes)")), "check_failed"],
    ["two new notes", create, () => (logos.after.startNote = () => logos.addNote(id(160), STUDY, null, "Romans 8:28")), "check_failed"],
    ["another note changing", create, () => (logos.after.enterText = () => logos.db.prepare("UPDATE Notes SET ContentRichText = 'x' WHERE ExternalId = ?").run(OLD_NOTE)), "check_failed"],
    ["nothing happening", { change: "delete_note", noteId: OLD_NOTE }, () => (logos.trashNote = async () => ({ outcome: "done", detail: "" })), "check_failed"],
    ["permanent deletion", { change: "delete_note", noteId: OLD_NOTE }, () => (logos.after.trashNote = () => logos.db.prepare("DELETE FROM Notes WHERE ExternalId = ?").run(OLD_NOTE)), "check_failed"],
    ["a wrong title", { change: "create_notebook", title: "Gifts" }, () => (logos.after.createNotebook = () => logos.db.exec("UPDATE Notebooks SET Title = 'New Notebook' WHERE Title = 'Gifts'")), "check_failed"],
    ["a move elsewhere", { change: "move_note", noteId: OLD_NOTE, notebook: "Sermons" }, () => (logos.after.moveNote = () => logos.db.prepare("UPDATE Notes SET NotebookExternalId = 'x' WHERE ExternalId = ?").run(OLD_NOTE)), "check_failed"],
    ["a crash of the interface", create, () => (logos.enterText = async () => { throw new Error("gone"); }), "internal_error"],
  ];
  it.each(cases)("%s needs a review and blocks everything else", async (_what, operation, fault, reason) => {
    fault();
    const r = await logos.run([operation, ...(operation.change.startsWith("delete") ? [] : [{ change: "create_note", notebook: "Study", text: "Next" } as Operation])]);
    expect(r).toMatchObject({ state: "needs_review", reason, changes: [{ result: "unclear" }, ...(r.changes.length > 1 ? [{ result: "waiting" }] : [])] });
    const steps = logos.steps.length;
    expect(await refusal([{ change: "create_notebook", title: "Later" }])).toBe("review_required");
    expect(logos.steps).toHaveLength(steps);
    logos.journal.append({ id: r.id, state: "reviewed" });
    logos.replies = {}; logos.after = {};
    expect((await logos.run([{ change: "create_notebook", title: "Later" }])).state).toBe("finished");
  });
  it("blocks after a crash in the middle of a change", async () => {
    const r = await logos.run([create]);
    const lost = "5b0e8bb6-6a5c-4f3a-9d3a-0a4f1f0d2c11";
    logos.journal.append({ id: lost, state: "running", source: "t", changes: r.changes.map(({ result: _r, ...c }) => c) });
    logos.journal.append({ id: lost, step: 0, result: "started" });
    expect(await refusal([create])).toBe("review_required");
  });
  it("closes a request whose program ended between changes", async () => {
    const lost = "5b0e8bb6-6a5c-4f3a-9d3a-0a4f1f0d2c11";
    mkdirSync(logos.dir, { recursive: true });
    logos.journal.append({ id: lost, state: "waiting", source: "t", changes: [{ change: "create_note", notebook: "Study" }] });
    await logos.run([create]);
    expect(logos.journal.records()[0]).toMatchObject({ state: "refused", reason: "interrupted" });
  });
});

describe("before anything is asked", () => {
  it.each<[string, () => void, string]>([
    ["Logos is closed", () => (logos.app.running = false), "logos_not_running"],
    ["another Logos version", () => (logos.app.version = "57.0.0.1"), "version_not_checked"],
    ["no Accessibility access", () => (logos.app.trusted = false), "no_accessibility"],
    ["two accounts", () => logos.databases.push("x"), "account_unclear"],
    ["another database in use", () => (logos.open = false), "account_unclear"],
    ["an unsettled request of the first version", () => { mkdirSync(logos.dir, { recursive: true }); writeFileSync(join(logos.dir, "journal.jsonl"), '{"requestId":"a","state":"typing"}\n'); }, "review_required"],
    ["a damaged journal", () => { mkdirSync(logos.dir, { recursive: true }); appendFileSync(join(logos.dir, "requests.jsonl"), "{}\n"); }, "journal_damaged"],
  ])("refuses with %s", async (_what, fault, code) => {
    fault();
    expect(await refusal([create])).toBe(code);
    expect(logos.approvals).toEqual([]);
  });
  it("runs one request at a time", async () => {
    const release = await acquireLock(logos.dir);
    expect(await refusal([create])).toBe("busy");
    await release!();
    expect((await logos.run([create])).state).toBe("finished");
  });
  it("refuses remote requests unless the owner allows them", async () => {
    logos.settings.remote = false;
    expect(await refusal([create], { remote: true })).toBe("remote_disabled");
    expect((await logos.run([create])).state).toBe("finished");
  });
  it.each<[string, Operation[], string]>([
    ["an unknown notebook", [{ ...create, notebook: "Studies" }], "notebook_missing"],
    ["an unknown note", [{ change: "delete_note", noteId: id(999) }], "note_missing"],
    ["a highlight", [{ change: "delete_note", noteId: HIGHLIGHT }], "not_a_note"],
    ["a title in use", [{ change: "create_notebook", title: "Study" }], "title_in_use"],
    ["renaming to a title in use", [{ change: "rename_notebook", notebook: "Study", title: "Sermons" }], "title_in_use"],
    ["a deletion mixed with other changes", [create, { change: "delete_note", noteId: OLD_NOTE }], "mixed_deletion"],
    ["the same note twice", [{ change: "delete_note", noteId: OLD_NOTE }, { change: "delete_note", noteId: OLD_NOTE }], "note_used_twice"],
    ["a note and its notebook", [{ change: "delete_notebook", notebook: "Study" }, { change: "delete_note", noteId: OLD_NOTE }], "note_used_twice"],
    ["identical new notes", [create, create], "duplicate"],
    ["a bad passage", [{ ...create, anchor: "Hezekiah 3:1" }], "invalid_anchor"],
    ["a hidden character", [{ ...create, text: "a\u202Eb" }], "invalid_text"],
    ["a broken character", [{ ...create, text: "a\ud800b" }], "invalid_text"],
    ["hidden tag characters", [{ ...create, text: "a\u{e0041}b" }], "invalid_text"],
    ["a direction mark", [{ ...create, text: "a\u200fb" }], "invalid_text"],
    ["a blank that looks like nothing", [{ ...create, text: "a\u3164b" }], "invalid_text"],
    ["a joiner between Latin letters", [{ ...create, text: "a\u200db" }], "invalid_text"],
    ["a narrow non-breaking space", [{ ...create, text: "a\u202fb" }], "invalid_text"],
    ["a chapter that does not exist", [{ ...create, anchor: "Romans 17:1" }], "invalid_anchor"],
    ["a verse that does not exist", [{ ...create, anchor: "John 3:99" }], "invalid_anchor"],
    ["a passage that ends before it starts", [{ ...create, anchor: "Romans 8:39-28" }], "invalid_anchor"],
    ["a range past the last verse", [{ ...create, anchor: "Romans 8:28-40" }], "invalid_anchor"],
    ["a tab", [{ ...create, text: "a\tb" }], "invalid_text"],
    ["two spaces in a row", [{ ...create, text: "a  b" }], "invalid_text"],
    ["an indented line", [{ ...create, text: "a\n b" }], "invalid_text"],
    ["a title that differs only in capitals", [{ change: "create_notebook", title: "STUDY" }], "title_in_use"],
    ["an empty line at the end", [{ ...create, text: "a\n" }], "invalid_text"],
    ["a title of two lines", [{ change: "create_notebook", title: "a\nb" }], "invalid_title"],
  ])("refuses %s", async (_what, operations, code) => {
    expect(await refusal(operations)).toBe(code);
    expect(logos.approvals).toEqual([]);
  });
  it("refuses changes in one of two namesakes", async () => {
    const twin = logos.addNotebook("Study");
    expect(await refusal([create])).toBe("notebook_ambiguous");
    // The interface shows titles, so nobody is asked about one of two namesakes.
    expect(await refusal([{ ...create, notebook: twin }])).toBe("notebook_ambiguous");
    expect(await refusal([{ change: "delete_note", noteId: OLD_NOTE }])).toBe("notebook_ambiguous");
    expect(logos.approvals).toEqual([]);
  });
  it("keeps to the owner's notebooks, and to those it created", async () => {
    logos.settings.notebooks = ["Study"];
    expect(await refusal([{ ...create, notebook: "Sermons" }])).toBe("notebook_not_allowed");
    expect(await refusal([{ change: "move_note", noteId: OLD_NOTE, notebook: "Sermons" }])).toBe("notebook_not_allowed");
    expect(await refusal([{ change: "delete_note", noteId: SERMON_NOTE }])).toBe("notebook_not_allowed");
    await logos.run(study);
    expect((await logos.run([{ change: "create_note", notebook: "Gifts", text: "Later" }])).state).toBe("finished");
  });
  it.each(["create", "update", "move", "rename", "delete"] as const)("refuses every kind the owner left out: %s", async (kind) => {
    logos.settings.changes = logos.settings.changes.filter((k) => k !== kind);
    const operations: Record<string, Operation> = {
      create, update: { change: "update_note", noteId: OLD_NOTE, text: "x" }, move: { change: "move_note", noteId: OLD_NOTE, notebook: "Sermons" },
      rename: { change: "rename_notebook", notebook: "Study", title: "x" }, delete: { change: "delete_note", noteId: OLD_NOTE },
    };
    expect(await refusal([operations[kind]])).toBe("change_not_allowed");
  });
  it("names where a note is attached", async () => {
    await logos.run([{ change: "delete_note", noteId: OLD_NOTE }, { change: "delete_note", noteId: SERMON_NOTE }]);
    expect(logos.approvals[0].items.map((i) => i.heading)).toEqual(["Move a note in “Study”, on Romans 8:28, to the trash", "Move a note in “Sermons”, without an anchor, to the trash"]);
  });
  it("stops when a later note got formatting that nobody was warned about", async () => {
    // It arrives between the first change's check and the second change.
    logos.tidy = async () => void logos.db.prepare("UPDATE Notes SET ContentRichText = ? WHERE ExternalId = ?").run('<Paragraph><Run FontBold="True" Text="Sermon idea"/></Paragraph>', SERMON_NOTE);
    const r = await logos.run([{ change: "update_note", noteId: OLD_NOTE, text: "New" }, { change: "update_note", noteId: SERMON_NOTE, text: "New too" }]);
    expect(r).toMatchObject({ state: "stopped", reason: "changed_since_approval", changes: [{ result: "done" }, { result: "waiting" }] });
  });
  it("keeps emoji and scripts that need joiners", async () => {
    const text = "👩‍👩‍👧 ❤️ 👍🏽 نمی‌خواهم क्‍ष 你好　世界";
    const r = await logos.run([{ change: "create_note", notebook: "Study", text }]);
    expect(logos.row(r.changes[0].noteId!).ContentRichText).toBe(richText(text));
  });
  it.each(["Psalm 119:176", "3 John 15", "Jude 25", "Romans 8", "Genesis 1:31-2:3", "Esther 10:3"])("accepts %s", (anchor) => {
    expect(() => checkAnchor(anchor)).not.toThrow();
  });
  it("treats Windows line breaks as line breaks", async () => {
    const r = await logos.run([{ ...create, text: "One\r\nTwo" }]);
    expect(logos.row(r.changes[0].noteId!).ContentRichText).toBe(richText("One\nTwo"));
  });
  it("keeps no note text in its journal", async () => {
    await logos.run([create]);
    expect(JSON.stringify(logos.journal.records())).not.toContain("José");
  });
});
