import { spawnSync } from "child_process";
import { randomUUID } from "crypto";
import { appendFileSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createReferenceNote, validate } from "../../src/writer/create-note.js";
import { Journal } from "../../src/writer/journal.js";
import { NotesDatabase } from "../../src/writer/notes-snapshot.js";
import { confirmReviewed, describe as describeReview } from "../../src/writer/review.js";
import { Stop } from "../../src/writer/types.js";
import { FakeLogos, NOTEBOOK, REQUEST, richText, ROMANS } from "./fake-logos.js";

let logos: FakeLogos;
beforeEach(() => { logos = new FakeLogos(); });
afterEach(() => logos.dispose());

const create = (request = REQUEST) => createReferenceNote(request, logos.deps());
const journal = () => new Journal(logos.dir);
const states = () => readFileSync(join(logos.dir, "journal.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).state);

describe("a normal request", () => {
  it("creates one verified note after approval", async () => {
    const result = await create();
    expect(result).toMatchObject({ result: "created", code: "verified", noteId: "new-note" });
    expect(logos.presses).toBe(1);
    expect(logos.count()).toBe(3);
    expect(logos.approvals).toEqual([REQUEST]);
    expect(states()).toEqual(["requested", "approved", "armed", "pressed", "blank_verified", "typing", "verified"]);
    expect(logos.calls).toEqual([
      "activate", "logosref:Bible.Ro8.28", "freshPanel", `select ${NOTEBOOK}`, "typeBody", "restore com.example.editor",
    ]);
  });

  it("shows and uses the full verse name for an abbreviation", async () => {
    expect(await create({ ...REQUEST, reference: "Rom 8:28" })).toMatchObject({ result: "created" });
    expect(logos.approvals[0].reference).toBe("Romans 8:28");
  });

  it("keeps the text out of the journal and the files private", async () => {
    await create();
    const path = join(logos.dir, "journal.jsonl");
    expect(readFileSync(path, "utf8")).not.toContain("work together");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(logos.dir).mode & 0o777).toBe(0o700);
  });

  it("makes no claim about syncing", async () => {
    const result = await create();
    expect(result).not.toHaveProperty("syncPending");
    expect(result.message).toContain("Syncing is not confirmed");
  });

  // In the first live batch, Logos queued note 1's upload only after the queue
  // had looked empty, and note 2 was refused after its approval.
  it("waits before the dialog until an earlier note has had time to upload", async () => {
    await create();
    const saved = logos.clock;
    let shownAt = 0;
    logos.onSleep = () => {
      const queued = logos.clock - saved > 10_000 && logos.clock - saved < 50_000;
      logos.db.exec(queued ? "DELETE FROM SyncUploads; INSERT INTO SyncUploads VALUES ('u')" : "DELETE FROM SyncUploads");
    };
    const deps = logos.deps();
    const { approve } = deps;
    deps.approve = async (r) => { shownAt = logos.clock; return approve(r); };
    logos.db.exec("UPDATE Notes SET ExternalId = 'first' WHERE ExternalId = 'new-note'");
    expect(await createReferenceNote({ ...REQUEST, body: "Second note" }, deps)).toMatchObject({ result: "created" });
    expect(shownAt - saved).toBeGreaterThanOrEqual(85_000);
  });

  it("waits for a slow blank note, slow save and late button help", async () => {
    const { pressNewNote, typeBody, readPanel } = logos;
    let reads = 0;
    logos.readPanel = async (t) => ({ ...(await readPanel(t)), ...(reads++ < 2 ? { help: "New note on John 1:1" } : {}) });
    const later: (() => void)[] = [];
    logos.onSleep = () => later.shift()?.();
    logos.pressNewNote = async (e) => { later.push(() => {}, () => void pressNewNote(e)); return { outcome: "pressed", detail: "" }; };
    logos.typeBody = async (r) => { later.push(() => {}, () => void typeBody(r)); return { typed: r.body.length, complete: true, detail: "" }; };
    expect(await create()).toMatchObject({ result: "created" });
    expect(logos.presses).toBe(1);
  });
});

it("does not ask for approval while Logos is syncing", async () => {
  logos.db.exec("INSERT INTO SyncUploads VALUES ('u')");
  expect(await create()).toMatchObject({ result: "refused", code: "sync_pending" });
  expect(logos.approvals).toEqual([]);
});

describe("requests refused before pressing", () => {
  const refusals: [string, string, (l: FakeLogos) => void][] = [
    ["the notebook is not allowed", "notebook_not_allowed", (l) => { l.settings.notebooks = ["Other"]; }],
    ["Logos is not running", "logos_not_running", (l) => { l.app.running = false; }],
    ["the Logos version is unknown", "version_not_qualified", (l) => { l.app.version = "57.0.0.0001"; }],
    ["Accessibility access is missing", "no_accessibility", (l) => { l.app.trusted = false; }],
    ["there are two accounts", "account_unclear", (l) => { l.databases = [l.dbPath, "/other.db"]; }],
    ["there is no account", "account_unclear", (l) => { l.databases = []; }],
    ["Logos uses another database", "account_unclear", (l) => { l.open = false; }],
    ["the notebook does not exist", "notebook_missing", (l) => { l.db.exec("DELETE FROM Notebooks WHERE ExternalId = 'nb-test'"); }],
    ["the notebook is in the trash", "notebook_missing", (l) => { l.db.exec("UPDATE Notebooks SET IsTrashed = 1 WHERE ExternalId = 'nb-test'"); }],
    ["two notebooks share the title", "notebook_ambiguous", (l) => { l.db.exec(`INSERT INTO Notebooks (ExternalId, Title) VALUES ('nb-2', '${NOTEBOOK}')`); }],
    ["the note is already in Logos", "duplicate", (l) => { l.addNote({ id: "same", notebook: "nb-test", content: richText(REQUEST.body), anchor: ROMANS }); }],
    ["the owner cancels", "declined", (l) => { l.answer = "declined"; }],
    ["the dialog expires", "expired", (l) => { l.answer = "expired"; }],
    ["Logos is still syncing", "sync_pending", (l) => { l.db.exec("INSERT INTO SyncUploads VALUES ('u')"); }],
    ["notes keep changing", "sync_pending", (l) => { l.onSleep = () => void l.db.prepare("UPDATE Notes SET ModifiedDate = ? WHERE ExternalId = 'old-1'").run(new Date(l.clock).toISOString()); l.onSleep(); }],
    ["an upload starts after approval", "sync_pending", (l) => { l.selectNotebook = async () => void l.db.exec("INSERT INTO SyncUploads VALUES ('u')"); }],
    ["another note syncs in just before the press", "notes_changed", (l) => { l.onStatus(2, () => void l.addNote({ id: "synced", notebook: "nb-other", content: richText("x") })); }],
    ["the notebook is replaced by another with its title", "notebook_changed", (l) => {
      l.whileAsking = () => void l.db.exec(`UPDATE Notebooks SET IsTrashed = 1 WHERE ExternalId = 'nb-test'; INSERT INTO Notebooks (ExternalId, Title) VALUES ('nb-2', '${NOTEBOOK}')`);
    }],
    ["the same note syncs in during the dialog", "duplicate", (l) => {
      l.whileAsking = () => void l.addNote({ id: "synced", notebook: "nb-test", content: richText(REQUEST.body), anchor: ROMANS });
    }],
    ["the notebook is recreated with the same internal ID during the dialog", "notebook_changed", (l) => {
      l.whileAsking = () => void l.db.exec(`DELETE FROM Notebooks WHERE ExternalId = 'nb-test'; INSERT INTO Notebooks (ExternalId, Title) VALUES ('nb-test', '${NOTEBOOK}')`);
    }],
    ["the notebook's internal ID changes during the dialog", "notebook_changed", (l) => { l.whileAsking = () => void l.db.exec("UPDATE Notebooks SET ExternalId = 'nb-new' WHERE ExternalId = 'nb-test'"); }],
    ["the notebook is renamed during the dialog", "notebook_missing", (l) => { l.whileAsking = () => void l.db.exec("UPDATE Notebooks SET Title = 'x' WHERE ExternalId = 'nb-test'"); }],
    ["another notebook gets the same internal ID during the dialog", "notebook_ambiguous", (l) => { l.whileAsking = () => void l.db.exec("INSERT INTO Notebooks (ExternalId, Title) VALUES ('nb-test', 'Twin')"); }],
    ["the verse is stale", "panel_not_ready", (l) => { l.help = "New note on Romans 8:27"; }],
    ["text is selected", "panel_not_ready", (l) => { l.help = "New note on selected text"; }],
    ["two Notes panels are visible", "panel_not_ready", (l) => { l.panel = { newNoteButtons: 2 }; }],
    ["the menu is open", "panel_not_ready", (l) => { l.panel = { dropdownOpen: true }; }],
    ["no notebook is selected", "panel_not_ready", (l) => { l.panel = { notebookFilters: [] }; }],
    ["another notebook is selected", "panel_not_ready", (l) => { l.panel = { notebookFilters: ["Sermons"] }; }],
    ["the panel count is wrong", "panel_not_ready", (l) => { l.panel = { resultCounts: [9] }; }],
    ["Logos is behind another app", "panel_not_ready", (l) => { l.panel = { frontmost: false }; }],
    ["the helper fails", "internal_error", (l) => { l.freshPanel = async () => { throw new Error("no panel"); }; }],
    ["the run takes too long", "timeout", (l) => { l.selectNotebook = async () => { l.clock += 91_000; }; }],
  ];
  it.each(refusals)("when %s", async (_name, code, fault) => {
    fault(logos);
    expect(await create()).toMatchObject({ result: "refused", code });
    expect(logos.presses).toBe(0);
    expect(logos.db.prepare("SELECT * FROM Notes WHERE ExternalId = 'new-note'").all()).toEqual([]);
    expect(journal().unresolved()).toBeUndefined();
  });

  it("when only the second panel reading differs", async () => {
    const { readPanel } = logos;
    let reads = 0;
    logos.readPanel = async (t) => ({ ...(await readPanel(t)), ...(reads++ === 1 ? { help: "New note on selected text" } : {}) });
    expect(await create()).toMatchObject({ result: "refused", code: "panel_not_ready" });
    expect(logos.presses).toBe(0);
  });

  it("when the helper's last check fails, and allows a later request", async () => {
    const { pressNewNote } = logos;
    logos.pressNewNote = async () => ({ outcome: "not_pressed", detail: "the button's verse changed" });
    expect(await create()).toMatchObject({ result: "refused", code: "not_pressed" });
    expect(states().at(-1)).toBe("refused");
    logos.pressNewNote = pressNewNote;
    expect(await create()).toMatchObject({ result: "created" });
  });

  it("when the same request was already completed, even if the note is gone", async () => {
    await create();
    logos.db.exec("DELETE FROM Notes WHERE ExternalId = 'new-note'");
    expect(await create()).toMatchObject({ result: "refused", code: "duplicate" });
    expect(logos.presses).toBe(1);
  });

  it("returns the user's app to the front after a refusal", async () => {
    logos.panel = { dropdownOpen: true };
    await create();
    expect(logos.calls.at(-1)).toBe("restore com.example.editor");
  });

  it.each([
    ["", "invalid_body"], ["x".repeat(501), "invalid_body"], ["two\nlines", "invalid_body"], ["tab\there", "invalid_body"],
    ["two  spaces", "invalid_body"], ['say "yes"', "invalid_body"], ["God's word", "invalid_body"],
    ["see John 3:16", "invalid_body"], ["see Romans 8", "invalid_body"], ["in 1 Cor 13", "invalid_body"], ["Rom. 8 says", "invalid_body"], ["Song of Solomon 2", "invalid_body"],
    ["read romans 8", "invalid_body"], ["at 3:16", "invalid_body"], ["Really?!", "invalid_body"], ["a?b", "invalid_body"], ["a \u201d b", "invalid_body"], ["a\u201cb", "invalid_body"],
    ["cafe\u0301", "invalid_body"], ["\u03bb\u03cc\u03b3\u03bf\u03c2", "invalid_body"], ["2 \u00d7 2", "invalid_body"], ["a \u2014 b", "invalid_body"], ["wait\u2026", "invalid_body"],
    ["wait...", "invalid_body"], ["a - b", "invalid_body"], ["a -- b", "invalid_body"], ["example.com", "invalid_body"], ["1. First", "invalid_body"],
    ["- item", "invalid_body"], ["a (b)", "invalid_body"], ["a & b", "invalid_body"], ["\u202eabc", "invalid_body"], [" padded", "invalid_body"],
  ])("when the text is %j", async (body, code) => {
    expect(await create({ ...REQUEST, body })).toMatchObject({ result: "refused", code, requestId: null });
    expect(logos.approvals).toEqual([]);
  });

  // Saved exactly by Logos in the live test notes.
  it.each([
    "LMCP-P3-20261226-01 Reliability test one. Safe to delete.",
    "LMCP-P3C-20261226-01 Live check of the tighter typing rules, one hundred characters. Safe to delete.",
    "LMCP-FQA-20261226-01 Long text check. Safe to delete. Symbols: !",
  ])("but not when the text is proven, such as %j", (body) => {
    expect(validate({ ...REQUEST, body }).body).toBe(body);
  });

  // Not yet seen in a live note. The checks while typing and after saving decide.
  it.each([
    "Why does Paul say this?", "God\u2019s love is the disciples\u2019 hope.", "\u201cIt is finished,\u201d he said.", "He asked: \u201cWho am I?\u201d",
    "\u201c\u2018Follow me,\u2019 he said.\u201d", "Jos\u00e9 na\u00efvely wrote ag\u0101p\u0113.", "There is 1 God, so 5 of us agree in verse 28.",
  ])("nor when it uses ordinary writing, such as %j", async (body) => {
    expect(await create({ ...REQUEST, body })).toMatchObject({ result: "created" });
    expect(logos.approvals[0].body).toBe(body);
    expect(logos.db.prepare("SELECT ContentRichText AS c FROM Notes WHERE ExternalId = 'new-note'").get()).toEqual({ c: richText(body) });
  });

  it.each(["Romans 8", "Romans 8:28-30", "Romans 8:0", "Romans", "Hezekiah 1:1", "Tobit 1:1", "Romans 8:28; John 3:16"])(
    "when the reference is %j", (reference) => {
      expect(() => validate({ ...REQUEST, reference })).toThrow(expect.objectContaining({ code: "invalid_reference" }));
    });
});

describe("permission withdrawn while the request waits", () => {
  const withdrawn: [string, string, (l: FakeLogos) => void][] = [
    ["writing is turned off", "disabled", (l) => { l.settingsFault = new Stop("disabled", "off"); }],
    ["the notebook is taken off the list", "notebook_not_allowed", (l) => { l.settings.notebooks = []; }],
    ["the Logos version is taken off the list", "version_not_qualified", (l) => { l.settings.logosVersions = []; }],
    ["Logos is restarted", "logos_restarted", (l) => { l.app = { ...l.app, pid: 4343 }; }],
    ["Logos switches database", "account_unclear", (l) => { l.open = false; }],
    ["the request is cancelled", "cancelled", (l) => { l.cancel.abort(); }],
  ];
  it.each(withdrawn)("refuses when %s during the dialog", async (_name, code, change) => {
    logos.whileAsking = () => change(logos);
    expect(await create()).toMatchObject({ result: "refused", code });
    expect(logos.presses).toBe(0);
  });
  it.each(withdrawn)("refuses when %s just before the press", async (_name, code, change) => {
    logos.onStatus(2, () => change(logos));
    expect(await create()).toMatchObject({ result: "refused", code });
    expect(logos.presses).toBe(0);
    expect(journal().unresolved()).toBeUndefined();
  });
  it("does not touch Logos when writing is turned off during the dialog", async () => {
    logos.whileAsking = () => { logos.settingsFault = new Stop("disabled", "off"); };
    await create();
    expect(logos.calls).toEqual([]);
  });
  it("never shows the dialog for a request cancelled while waiting for a sync", async () => {
    logos.db.exec("INSERT INTO SyncUploads VALUES ('u')");
    logos.onSleep = () => { logos.cancel.abort(); logos.db.exec("DELETE FROM SyncUploads"); };
    expect(await create()).toMatchObject({ result: "refused", code: "cancelled" });
    expect(logos.approvals).toEqual([]);
  });
  it("finishes the note when the cancellation comes after the press", async () => {
    logos.afterPress = () => logos.cancel.abort();
    expect(await create()).toMatchObject({ result: "created" });
  });
});

describe("during the final preparation, after every look at Logos", () => {
  const during = async (method: "saveBaseline" | "append", happens: () => void) => {
    const real = Journal.prototype[method] as (...args: unknown[]) => void;
    const spy = vi.spyOn(Journal.prototype, method).mockImplementation(function (this: Journal, ...args: unknown[]) {
      real.apply(this, args);
      if (method === "saveBaseline" || (args[0] as { state: string }).state === "armed") happens();
    });
    try {
      return await create();
    } finally {
      spy.mockRestore();
    }
  };
  it.each([
    ["the time runs out", "timeout", () => { logos.clock += 61_000; }],
    ["the notebook is renamed", "notes_changed", () => void logos.db.exec("UPDATE Notebooks SET Title = 'x' WHERE ExternalId = 'nb-test'")],
    ["the same note syncs in", "duplicate", () => void logos.addNote({ id: "synced", notebook: "nb-test", content: richText(REQUEST.body), anchor: ROMANS })],
    ["writing is turned off", "disabled", () => { logos.settingsFault = new Stop("disabled", "off"); }],
  ])("refuses when %s while the baseline is saved", async (_name, code, happens) => {
    expect(await during("saveBaseline", happens)).toMatchObject({ result: "refused", code });
    expect(logos.presses).toBe(0);
    expect(states()).not.toContain("armed");
  });
  it("refuses, and blocks nothing, when the time runs out while arming", async () => {
    expect(await during("append", () => { logos.clock += 61_000; })).toMatchObject({ result: "refused", code: "timeout" });
    expect(logos.presses).toBe(0);
    expect(states().slice(-2)).toEqual(["armed", "refused"]);
    expect(await create()).toMatchObject({ result: "created" });
  });
});

it("still reports a finished note as created when cleaning up fails", async () => {
  const drop = vi.spyOn(Journal.prototype, "dropBaseline").mockImplementation(() => { throw new Error("disk"); });
  try {
    expect(await create()).toMatchObject({ result: "created" });
  } finally {
    drop.mockRestore();
  }
  expect(states().at(-1)).toBe("verified");
});

it("ends within three minutes of approval even when every step is slow", async () => {
  let approved = 0;
  logos.whileAsking = () => { approved = logos.clock; };
  logos.selectNotebook = async () => { logos.clock += 55_000; };
  const { pressNewNote } = logos;
  logos.pressNewNote = async (e) => { logos.clock += 15_000; return pressNewNote(e); };
  logos.typeBody = async ({ body }) => { logos.clock += 65_000; return { typed: body.length, complete: true, detail: "" }; };
  expect(await create()).toMatchObject({ result: "needs_review", code: "text_mismatch" });
  expect(logos.clock - approved).toBeLessThan(180_000);
});

describe("unclear results after pressing", () => {
  const sql = (text: string) => (l: FakeLogos) => () => void l.db.exec(text);
  const faults: [string, string, (l: FakeLogos) => void][] = [
    ["the press reports an error", "press_unclear", (l) => { l.pressNewNote = async () => { l.presses++; return { outcome: "unknown", detail: "status -25204" }; }; }],
    ["the helper dies while pressing", "internal_error", (l) => { l.pressNewNote = async () => { l.presses++; throw new Error("no answer"); }; }],
    ["no note appears", "unexpected_notes", (l) => { l.pressNewNote = async () => { l.presses++; return { outcome: "pressed", detail: "" }; }; }],
    ["two notes appear", "unexpected_notes", (l) => { l.afterPress = () => void l.addNote({ id: "x", notebook: "nb-test", content: null }); }],
    ["the note lands in another notebook", "wrong_notebook", (l) => { l.target = "nb-other"; }],
    ["the note has no anchor", "wrong_anchor", (l) => { l.anchor = null; }],
    ["the note is on another verse", "wrong_anchor", (l) => { l.anchor = ROMANS.replace("8.28", "8.29"); }],
    ["the note has a Selection anchor", "wrong_anchor", (l) => { l.anchor = '[{"textRange":{"offset":1}}]'; }],
    ["the note has two anchors", "wrong_anchor", (l) => { l.anchor = `[${ROMANS.slice(1, -1)},${ROMANS.slice(1, -1)}]`; }],
    ["the note also has a text range", "wrong_anchor", (l) => { l.afterPress = sql("INSERT INTO NoteAnchorTextRanges SELECT max(NoteId) FROM Notes")(l); }],
    ["the note is not blank", "not_blank", (l) => { l.afterPress = sql("UPDATE Notes SET ContentRichText = 'x' WHERE ExternalId = 'new-note'")(l); }],
    ["an earlier note changes", "other_records_changed", (l) => { l.afterPress = sql("UPDATE Notes SET ContentRichText = 'x' WHERE ExternalId = 'old-1'")(l); }],
    ["an earlier note disappears", "other_records_changed", (l) => { l.afterPress = sql("DELETE FROM Notes WHERE ExternalId = 'old-1'")(l); }],
    ["another notebook changes", "other_records_changed", (l) => { l.afterPress = sql("UPDATE Notebooks SET Title = 'x' WHERE ExternalId = 'nb-other'")(l); }],
  ];
  it.each(faults)("stops before typing when %s", async (_name, code, fault) => {
    fault(logos);
    expect(await create()).toMatchObject({ result: "needs_review", code });
    expect(logos.presses).toBe(1);
    expect(logos.calls).not.toContain("typeBody");
  });

  it("does not name another device's note as the new one", async () => {
    logos.pressNewNote = async () => {
      logos.presses++;
      logos.addNote({ id: "synced", notebook: "nb-other", content: richText("x") });
      return { outcome: "pressed", detail: "" };
    };
    const result = await create();
    expect(result).toMatchObject({ result: "needs_review", code: "wrong_notebook" });
    expect(result.noteId).toBeUndefined();
    expect(journal().unresolved()?.noteId).toBeUndefined();
  });

  const typingFaults: [string, string, (l: FakeLogos) => void][] = [
    ["typing stops partway", "typing_stopped", (l) => { l.typeBody = async () => ({ typed: 5, complete: false, detail: "the focus moved" }); }],
    ["the text is never saved", "text_mismatch", (l) => { l.typeBody = async ({ body }) => ({ typed: body.length, complete: true, detail: "" }); }],
    ["the saved text differs", "text_mismatch", (l) => { l.store = (s) => richText(s.slice(1)); }],
    ["Logos turns text into a link", "text_mismatch", (l) => { l.store = (s) => richText(s).replace("<Run", '<Run Hyperlink="x"'); }],
    ["another device syncs a note", "unexpected_notes", (l) => { l.afterTyping = () => void l.addNote({ id: "synced", notebook: "nb-other", content: richText("x") }); }],
    ["another device changes a note", "other_records_changed", (l) => { l.afterTyping = sql("UPDATE Notes SET ModifiedDate = 'x' WHERE ExternalId = 'old-1'")(l); }],
  ];
  it.each(typingFaults)("reports a possible note when %s", async (_name, code, fault) => {
    fault(logos);
    expect(await create()).toMatchObject({ result: "needs_review", code, noteId: "new-note" });
    expect(logos.presses).toBe(1);
  });

  it("blocks every later request until the owner resolves it", async () => {
    logos.anchor = null;
    const first = await create();
    logos.anchor = ROMANS;
    const other = { ...REQUEST, body: "Something else" };
    expect(await create(other)).toMatchObject({ result: "refused", code: "review_required", requestId: null });
    expect(logos.presses).toBe(1);

    const report = describeReview(journal().unresolved()!, journal(), [logos.dbPath]).join("\n");
    expect(report).toContain("New note new-note");
    expect(report).toContain("BLANK");
    expect(report).toContain("other or none");
    expect(report).toContain("Earlier notes changed since then: 0. Missing: 0.");

    journal().append({ requestId: first.requestId!, state: "reviewed" });
    logos.db.exec("DELETE FROM Notes WHERE ExternalId = 'new-note'");
    expect(await create(other)).toMatchObject({ result: "created" });
  });
});

describe("a crash", () => {
  const leave = (...reached: Parameters<Journal["append"]>[0]["state"][]) => {
    const requestId = randomUUID();
    for (const state of reached) journal().append({ requestId, state });
    return requestId;
  };

  it.each([[["requested"]], [["requested", "approved"]]] as const)("after %j allows new requests", async (reached) => {
    const id = leave(...reached);
    expect(await create()).toMatchObject({ result: "created" });
    expect(journal().records().find((r) => r.requestId === id)?.state).toBe("abandoned");
  });

  it.each(["armed", "pressed", "blank_verified", "typing", "needs_review"] as const)("after %s blocks new requests", async (state) => {
    leave("requested", "approved", state);
    expect(await create()).toMatchObject({ result: "refused", code: "review_required" });
    expect(logos.presses).toBe(0);
    expect(logos.approvals).toEqual([]);
  });

  it("in the middle of writing a line keeps the state before it", async () => {
    leave("requested", "approved", "armed");
    // Longer than the next entry, so part of it could outlast an overwrite.
    appendFileSync(join(logos.dir, "journal.jsonl"), '{"requestId":"' + "x".repeat(2000));
    expect(journal().unresolved()?.state).toBe("armed");
    journal().append({ requestId: journal().unresolved()!.requestId, state: "reviewed" });
    expect(journal().unresolved()).toBeUndefined();
    expect(await create()).toMatchObject({ result: "created" });
  });

  it("that damages an earlier line blocks everything", async () => {
    leave("requested");
    const path = join(logos.dir, "journal.jsonl");
    writeFileSync(path, "garbage\n" + readFileSync(path, "utf8"));
    expect(await create()).toMatchObject({ result: "refused", code: "journal_damaged" });
    expect(logos.presses).toBe(0);
  });

  it("during the press blocks new requests, and the review finds the note", async () => {
    const at = (path: string) => JSON.stringify(fileURLToPath(new URL(path, import.meta.url)));
    const script = join(logos.root, "crash.ts");
    writeFileSync(script, `import { FakeLogos, REQUEST } from ${at("./fake-logos.ts")};
      import { createReferenceNote } from ${at("../../src/writer/create-note.ts")};
      const logos = new FakeLogos();
      console.log(logos.root);
      logos.afterPress = () => process.kill(process.pid, "SIGKILL");
      void createReferenceNote(REQUEST, logos.deps());`);
    const child = spawnSync(process.execPath, ["--import", fileURLToPath(new URL("../../node_modules/tsx/dist/loader.mjs", import.meta.url)), script], { encoding: "utf8" });
    expect(child.signal).toBe("SIGKILL");
    const root = child.stdout.trim();
    try {
      const left = new Journal(join(root, "writer"));
      expect(left.unresolved()?.state).toBe("armed");
      const next = await createReferenceNote({ ...REQUEST, body: "Next" }, { ...logos.deps(), dir: join(root, "writer") });
      expect(next).toMatchObject({ result: "refused", code: "review_required" });
      expect(logos.presses).toBe(0);
      expect(describeReview(left.unresolved()!, left, [join(root, "notestool.db")]).join("\n")).toContain("New note new-note");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("leaves a baseline that finds the blank note", async () => {
    logos.typeBody = async () => { throw new Error("killed"); };
    const { requestId } = await create();
    expect(journal().loadBaseline(requestId!)).not.toBeNull();
    expect(describeReview(journal().unresolved()!, journal(), [logos.dbPath]).join("\n")).toContain("BLANK");
  });
});

it("runs one of two simultaneous requests and refuses the other", async () => {
  const results = await Promise.all([create(), create({ ...REQUEST, body: "Second" })]);
  expect(results.map((r) => r.code).sort()).toEqual(["busy", "verified"]);
  expect(logos.presses).toBe(1);
});

describe("reviewing in the dialog", () => {
  beforeEach(() => journal().append({ requestId: "2f0aa67d-b16e-4caf-81c7-47bd59578c31", state: "needs_review", notebook: "Test Notebook", reference: "John 3:16" }));

  it("records the review only when the owner confirms, and shows what was found", async () => {
    let shown = "";
    await confirmReviewed(journal().unresolved()!, journal(), [], async (text) => { shown = text; return "approved"; });
    expect(shown).toContain("2f0aa67d");
    expect(shown).toContain("John 3:16");
    expect(journal().unresolved()).toBeUndefined();
  });

  it("fits on a screen after many new notes, with titles that cannot add lines", async () => {
    const open = journal().unresolved()!;
    journal().saveBaseline(open.requestId, new NotesDatabase(logos.dbPath).fingerprints());
    logos.db.prepare("INSERT INTO Notebooks (ExternalId, Title) VALUES ('nb-long', ?)").run("A\nEarlier notes \u202e" + "x".repeat(500));
    for (let i = 0; i < 40; i++) logos.addNote({ id: `n${i}`, notebook: "nb-long", content: null });
    const lines = describeReview(open, journal(), [logos.dbPath]);
    expect(lines.length).toBeLessThan(15);
    expect(lines.join("\n")).toContain("And 32 more new notes");
    for (const line of lines) expect(line).toMatch(/^[\x20-\x7e]{1,260}$/);
  });

  it.each(["declined", "expired"] as const)("stays blocked when the dialog is %s", async (answer) => {
    expect(await confirmReviewed(journal().unresolved()!, journal(), [], async () => answer)).toBe(answer);
    expect(journal().unresolved()?.state).toBe("needs_review");
  });
});
