import { execFileSync } from "child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSwift } from "../../src/writer/swift-build.js";
import { buildHelper, HELPER_SOURCE, runHelper } from "../../src/writer/ui-helper.js";

// Runs the helper's real typing logic against a scripted editor. The program
// is a test build with its own clock and keyboard, and never looks for Logos.
const BODY = "LMCP test (1) & \"two\" <three>. Safe to delete.";
const REQUEST = { command: "simulate-typing", reference: "John 3:16", notebook: "Test Notebook", body: BODY };

interface Frame {
  at?: number; afterTyped?: number; lasts?: number;
  front?: boolean; role?: string; noRow?: boolean; anchors?: string[]; text?: string;
  body?: number; notebook?: string; shows?: number; unreadable?: boolean;
  shiftAll?: number; shiftFocus?: number; driftPerSecond?: number;
}
interface Outcome { typed: number; complete: boolean; detail: string; output: string; firstKeyMs: number; totalMs: number; sentWhileWrong: number }

describe.runIf(process.platform === "darwin" && existsSync("/usr/bin/swiftc"))("typing into the new note", () => {
  let dir: string;
  let program: string;
  let creation: string;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "logos-typing-"));
    [program, creation] = await Promise.all([buildSwift("selftest", HELPER_SOURCE, ["-D", "SELFTEST"], dir), buildHelper("creation", dir)]);
  }, 90_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const replay = async (frames: Frame[], more: object = {}) =>
    (await runHelper(program, { ...REQUEST, frames, ...more }, 10_000)) as unknown as Outcome;

  it("waits a full second of calm, then types everything", async () => {
    const r = await replay([]);
    expect(r).toMatchObject({ complete: true, output: BODY, typed: BODY.length, detail: "", sentWhileWrong: 0 });
    expect(r.firstKeyMs).toBeGreaterThanOrEqual(1000);
  });

  it("types curly quotes and accented letters unchanged", async () => {
    const body = "\u201cWhy?\u201d asked Jos\u00e9. It\u2019s God\u2019s ag\u0101p\u0113.";
    expect(await replay([], { body })).toMatchObject({ complete: true, output: body, typed: body.length, sentWhileWrong: 0 });
  });

  it("handles the longest text in time", async () => {
    const r = await replay([], { body: "x".repeat(500) });
    expect(r).toMatchObject({ complete: true, typed: 500 });
    expect(r.totalMs).toBeLessThan(30_000);
  });

  const recovers: [string, Frame[]][] = [
    // Live, note 02 of the first batch stopped after one character.
    ["the whole panel shifts after the first character", [{ afterTyped: 1, shiftAll: 30 }]],
    ["the body moves a little below its anchor row", [{ afterTyped: 1, shiftFocus: 6 }]],
    ["the focus vanishes briefly while the note redraws", [{ afterTyped: 1, role: "", lasts: 400 }]],
    ["the focus is briefly on another element", [{ afterTyped: 5, role: "AXWebArea", lasts: 300 }]],
    ["the anchor row is briefly gone", [{ afterTyped: 3, noRow: true, lasts: 300 }]],
    ["the editor is replaced during a redraw", [{ afterTyped: 6, body: 2 }]],
    ["the text cannot be read for a moment", [{ afterTyped: 6, unreadable: true, lasts: 200 }]],
    ["the screen falls behind for a while", [{ afterTyped: 1, shows: 0, lasts: 1500 }]],
    ["it is interrupted three times", [2, 9, 20].map((afterTyped) => ({ afterTyped, role: "", lasts: 200 }))],
  ];
  it.each(recovers)("finishes exactly when %s", async (_name, frames) => {
    expect(await replay(frames)).toMatchObject({ complete: true, output: BODY, sentWhileWrong: 0 });
  });

  const delays: [string, Frame[], number][] = [
    ["the editor is still sliding into place", [{ lasts: 1500, driftPerSecond: 40 }], 2400],
    ["the focus arrives late", [{ lasts: 2000, role: "" }], 2900],
    ["the anchor appears late", [{ lasts: 1000, anchors: [] }], 1900],
  ];
  it.each(delays)("types nothing until calm when %s", async (_name, frames, earliest) => {
    const r = await replay(frames);
    expect(r).toMatchObject({ complete: true, output: BODY, sentWhileWrong: 0 });
    expect(r.firstKeyMs).toBeGreaterThanOrEqual(earliest);
  });

  const never: [string, Frame[], string][] = [
    ["Logos is not in front", [{ front: false }], "Logos is not in front"],
    ["nothing has the focus", [{ role: "" }], "nothing has the keyboard focus"],
    ["the focus is in a search field", [{ role: "AXTextField" }], "another element (AXTextField)"],
    ["the focus is far from the note", [{ shiftFocus: 200 }], "outside the note's body (0 across, 218 down"],
    ["there is no anchor row", [{ noRow: true }], "Add anchor row is missing"],
    ["the note is on another verse", [{ anchors: ["John 3:17"] }], "exactly the intended verse"],
    ["the note has a second anchor", [{ anchors: ["John 3:16", "John 3:17"] }], "exactly the intended verse"],
    ["the body already has text", [{ text: "Earlier" }], "not empty"],
    ["the text cannot be read", [{ unreadable: true }], "could not be read"],
    ["another notebook is shown", [{ notebook: "Sermons" }], "notebook filter changed"],
    ["the editor never holds still", [{ driftPerSecond: 40 }], "kept moving"],
  ];
  it.each(never)("types nothing at all when %s", async (_name, frames, reason) => {
    const r = await replay(frames);
    expect(r).toMatchObject({ complete: false, typed: 0, output: "" });
    expect(r.detail).toContain(reason);
  });

  const stops: [string, Frame[], number, string][] = [
    ["another app comes forward, even briefly", [{ afterTyped: 4, front: false, lasts: 100 }], 4, "Logos is not in front"],
    ["the focus moves to another field for good", [{ afterTyped: 4, role: "AXTextField" }], 4, "did not recover"],
    ["the focus moves to another place for good", [{ afterTyped: 4, shiftFocus: 200 }], 4, "did not recover"],
    ["the text so far is not what was typed", [{ afterTyped: 4, role: "", lasts: 200 }, { afterTyped: 4, at: 1600, text: "LMXP" }], 4, "text typed so far"],
    // All of these sit exactly where the new note's editor was.
    ["a note on another verse is opened in its place", [{ afterTyped: 4, anchors: ["John 3:17"], text: "Earlier" }], 4, "exactly the intended verse"],
    ["a note on another verse is opened with no text", [{ afterTyped: 4, anchors: ["John 3:17"], text: "" }], 4, "exactly the intended verse"],
    ["an earlier note on the same verse is opened", [{ afterTyped: 4, body: 1, text: "Earlier" }], 4, "text typed so far"],
    ["an earlier note takes over the same editor", [{ afterTyped: 4, text: "Earlier" }], 4, "text typed so far"],
    ["a blank note takes over the same editor", [{ afterTyped: 4, text: "" }], 4, "text typed so far"],
    ["a blank note on the same verse is opened before any text shows", [{ afterTyped: 1, body: 1, text: "" }], 1, "another element took the focus"],
    // Live, Logos turned a straight quote into a curly one.
    ["Logos rewrites a character as it is typed", [{ afterTyped: 4, text: "LMC\u201c" }], 4, "text typed so far"],
    ["the text can no longer be read", [{ afterTyped: 4, unreadable: true }], 4, "could not be read"],
    ["the screen stops showing what is typed", [{ afterTyped: 1, shows: 1 }], 27, "stopped showing"],
    ["the verse changes during a redraw", [{ afterTyped: 4, shiftAll: 30, shiftFocus: 5, anchors: ["John 3:17"] }], 4, "exactly the intended verse"],
    ["it is interrupted a fourth time", [2, 9, 20, 30].map((afterTyped) => ({ afterTyped, role: "", lasts: 200 })), 30, "nothing has the keyboard focus"],
  ];
  it.each(stops)("stops at once when %s", async (_name, frames, typed, reason) => {
    const r = await replay(frames);
    expect(r).toMatchObject({ complete: false, typed, output: BODY.slice(0, typed), sentWhileWrong: 0 });
    expect(r.detail).toContain(reason);
  });

  it("notices another notebook within ten characters", async () => {
    const r = await replay([{ afterTyped: 4, notebook: "Sermons" }]);
    expect(r).toMatchObject({ complete: false, typed: 10 });
    expect(r.detail).toContain("notebook filter changed");
  });

  const seen = { filters: ["Notebook: Test Notebook"], menuOpen: false, actions: ["AXPress"], parentAlive: true, front: true, help: "New note on John 3:16" };
  const press = (more: object, status = 0) =>
    runHelper(program, { command: "simulate-press", notebook: "Test Notebook", help: "New note on John 3:16", seen: { ...seen, ...more }, status }, 5000);
  it.each([
    [{ filters: ["Notebook: Sermons"] }, "filter changed"], [{ filters: [] }, "filter changed"], [{ menuOpen: true }, "menu is open"],
    [{ actions: [] }, "exactly one press action"], [{ actions: ["AXPress", "AXShowMenu"] }, "exactly one press action"],
    [{ parentAlive: false }, "has stopped"], [{ front: false }, "not in front"], [{ help: "New note on John 3:17" }, "verse changed"],
  ])("does not press when the last look finds %j", async (more, reason) => {
    const reply = await press(more);
    expect(reply.outcome).toBe("not_pressed");
    expect(reply.detail).toContain(reason);
  });
  it("calls a press certain only when macOS confirms it", async () => {
    expect((await press({})).outcome).toBe("pressed");
    for (const status of [-25200, -25202, -25204, -25205]) expect((await press({}, status)).outcome).toBe("unknown");
  });

  it("stops acting on Logos once the program that asked is gone", async () => {
    writeFileSync(join(dir, "orphan.json"), JSON.stringify({ command: "simulate-orphan" }));
    // The shell starts the helper in the background and leaves.
    const output = execFileSync("/bin/sh", ["-c", '"$0" < "$1" & sleep 0.3', program, join(dir, "orphan.json")], { encoding: "utf8" });
    expect(output).toContain("the program that asked has stopped");
    // Every action outside the press and the typing comes right after that check.
    const lines = HELPER_SOURCE.split("\n");
    const acts = lines.flatMap((l, i) => (/NSWorkspace\.shared\.open\(|PerformAction\(replaced|let old = CGEvent|bringForward\(try running/.test(l) ? [i] : []));
    expect(acts).toHaveLength(5);
    for (const i of acts) expect(lines[i - 1]).toContain("try requireParent()");
  });

  it("stops when the program that asked has stopped", async () => {
    expect(await replay([], { parentStopsAfter: 7 })).toMatchObject({ complete: false, typed: 7, detail: "the program that asked has stopped" });
  });

  it("exists only in the test build", async () => {
    for (const command of ["simulate-typing", "simulate-press", "simulate-orphan"]) {
      await expect(runHelper(creation, { ...REQUEST, command, help: "x", frames: [] }, 5000)).rejects.toThrow("unknown command");
    }
  });
});
