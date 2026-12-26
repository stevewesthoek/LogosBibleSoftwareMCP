import { randomUUID } from "crypto";
import { existsSync, readdirSync, readFileSync } from "fs";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReferenceNote } from "../../src/writer/create-note.js";
import { acquireLock, Journal } from "../../src/writer/journal.js";
import { rehearseReferenceNote } from "../../src/writer/rehearsal.js";
import type { RehearsalHelper } from "../../src/writer/types.js";
import { FakeLogos, NOTEBOOK, REQUEST } from "./fake-logos.js";

let logos: FakeLogos;
let ready: { ready: boolean; detail: string };
let asked: object[];
beforeEach(() => {
  logos = new FakeLogos();
  logos.settings.enabled = false;
  ready = { ready: true, detail: "" };
  asked = [];
});
afterEach(() => logos.dispose());

// The fake keeps its press and typing methods here, so a rehearsal that
// reached for them would be caught rather than fail to compile.
const rehearse = () => {
  const ui = Object.assign(logos, { checkBoundary: async (expected: object) => { asked.push(expected); return ready; } }) as RehearsalHelper;
  return rehearseReferenceNote(REQUEST, { ...logos.deps(), ui });
};
const journalPath = () => join(logos.dir, "journal.jsonl");

describe("a rehearsal", () => {
  it("reaches the boundary through the real approach and stops there", async () => {
    const result = await rehearse();
    expect(result).toMatchObject({ result: "boundary_reached", changes: { added: [], missing: [], changed: [], notebooks: [] } });
    expect(result.steps.map((s) => s.command)).toEqual([
      "prepare", "status", "activate", "openVerse", "freshPanel", "selectNotebook", "readPanel", "status", "readPanel", "checkBoundary", "restoreFront",
    ]);
    expect(asked).toEqual([{ help: "New note on Romans 8:28", notebook: NOTEBOOK }]);
    expect(result.panel?.help).toBe("New note on Romans 8:28");
    expect(logos.approvals).toEqual([REQUEST]);
    expect(logos.presses).toBe(0);
    expect(logos.calls).not.toContain("typeBody");
  });

  it("takes the same steps as a real creation up to the press", async () => {
    await rehearse();
    const rehearsed = logos.calls.filter((c) => !c.startsWith("restore"));
    logos.calls.length = 0;
    logos.settings.enabled = true;
    expect(await createReferenceNote(REQUEST, logos.deps())).toMatchObject({ result: "created" });
    expect(logos.calls.slice(0, logos.calls.indexOf("typeBody"))).toEqual(rehearsed);
  });

  it("leaves no journal, baseline, settings or held lock behind", async () => {
    await rehearse();
    expect(readdirSync(logos.dir)).toEqual(["writer.lock"]);
    const release = await acquireLock(logos.dir);
    expect(release).not.toBeNull();
    await release!();
  });

  it("does not count as an approved, pending or completed request", async () => {
    await rehearse();
    expect(new Journal(logos.dir).records()).toEqual([]);
    logos.settings.enabled = true;
    expect(await createReferenceNote(REQUEST, logos.deps())).toMatchObject({ result: "created" });
    expect(logos.approvals).toHaveLength(2);
  });

  it("leaves an existing journal byte for byte unchanged", async () => {
    const journal = new Journal(logos.dir);
    journal.append({ requestId: randomUUID(), state: "requested" });
    const before = readFileSync(journalPath(), "utf8");
    expect(await rehearse()).toMatchObject({ result: "boundary_reached" });
    expect(readFileSync(journalPath(), "utf8")).toBe(before);
  });

  it("refuses while a real request is unresolved", async () => {
    new Journal(logos.dir).append({ requestId: randomUUID(), state: "armed" });
    expect(await rehearse()).toMatchObject({ result: "refused", code: "review_required" });
    expect(logos.approvals).toEqual([]);
  });

  it.each(["declined", "expired"] as const)("never touches Logos when approval is %s", async (answer) => {
    logos.answer = answer;
    const result = await rehearse();
    expect(result).toMatchObject({ result: "refused", code: answer });
    expect(result.steps.map((s) => s.command)).toEqual(["prepare", "status"]);
    expect(existsSync(journalPath())).toBe(false);
  });

  it("reports a failed panel or boundary check as a refusal, not a success", async () => {
    ready = { ready: false, detail: "the button's verse changed" };
    expect(await rehearse()).toMatchObject({ result: "refused", code: "not_ready" });
    logos.help = "New note on John 3:16";
    expect(await rehearse()).toMatchObject({ result: "refused", code: "panel_not_ready", panel: { help: "New note on John 3:16" } });
    expect(logos.calls.at(-1)).toBe("restore com.example.editor");
  });

  it("reports any change to notes or notebooks, even after a refusal", async () => {
    logos.selectNotebook = async () => { logos.addNote({ id: "stray", notebook: "nb-test", content: null }); };
    expect(await rehearse()).toMatchObject({ result: "unexpected_change", changes: { added: ["3"] } });
    logos.selectNotebook = async () => { logos.db.exec("UPDATE Notebooks SET Title = 'x' WHERE ExternalId = 'nb-other'"); throw new Error("stopped"); };
    expect(await rehearse()).toMatchObject({ result: "unexpected_change", changes: { notebooks: ["2"] } });
  });

  it("is refused while another request holds the lock", async () => {
    const release = await acquireLock(logos.dir);
    expect(await rehearse()).toMatchObject({ result: "refused", code: "busy", steps: [] });
    await release!();
  });
});
