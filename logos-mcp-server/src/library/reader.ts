import { spawn } from "child_process";
import { searchCatalog } from "../services/catalog-reader.js";
import { snapshotHistory, waitForHistoryVisit } from "../services/study-data.js";
import type { HistoryTarget } from "../types.js";
import { withUiLock } from "../utils/ui-lock.js";
import { acquireLock, READING_LOCK } from "../writer/journal.js";
import { buildSwift } from "../writer/swift-build.js";
import { Stop } from "../writer/types.js";
import { bookLink, citationOf, citesBook, isPlace, type BookPlace } from "./places.js";
import { READER_SOURCE } from "./reader-helper.js";

export type HelperReply = { outcome: string; detail: string } & Record<string, unknown>;
export type Helper = (command: string, request?: Record<string, string>) => Promise<HelperReply>;

export interface ReaderDeps {
  /** The writer's folder, whose lock is shared with changes to notes. */
  dir: string;
  helper: Helper;
  /** Starts watching Logos's history, and resolves to whether the book was opened at a new place. */
  watch: (target: HistoryTarget) => () => Promise<boolean>;
  /** The titles of the books the owner has, by resource ID. */
  library: () => Map<string, string>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export interface ReadText {
  resourceId: string;
  title: string;
  /** The place as Logos names it. */
  place: string;
  /** The section around the place, as Logos lays it out, with its citation last. */
  lines: string[];
  link: string;
  /** False when Logos could not be left exactly as it was, for example because the owner came to it. */
  tidied: boolean;
}

/** Something that passes: the owner is in Logos, or on another desktop. */
const isObstacle = (error: unknown) => error instanceof Stop && (error.code === "in_use" || error.code === "other_desktop");

const LOCK_WAIT_SECONDS = 20;
/** How long the owner may be in Logos before a read gives up. */
const OWNER_WAIT_MS = 20_000;
const HISTORY_WAIT_MS = 2500;
/** A book needs a moment after it opens before it answers keys. */
const SETTLE_MS = 500;

/**
 * Reads the owner's books in the background. It works on one place at a time,
 * never reads a book it was not asked for, and leaves Logos as it found it.
 */
export class LibraryReader {
  /** A tab that is still open, because the owner came to Logos or went to another desktop first. */
  private pending: { tabs: string; mine: string } | null = null;
  constructor(private readonly deps: ReaderDeps) {}

  /**
   * The section of a book around a place.
   *
   * @throws Stop when the text cannot be read, or is not certainly from this book and place.
   */
  read(resourceId: string, place: BookPlace): Promise<ReadText> {
    const library = this.deps.library(), title = library.get(resourceId);
    if (!title) throw new Stop("unknown_book", "This book is not in the Logos library.");
    const link = bookLink(resourceId, place);
    return withUiLock(async () => {
      // This one first, so that a change to notes knows it has seconds to wait and not minutes.
      const reading = await acquireLock(this.deps.dir, LOCK_WAIT_SECONDS, READING_LOCK);
      if (!reading) throw new Stop("busy", "Another book is being read. Try again in a moment.");
      try {
        const release = await acquireLock(this.deps.dir, LOCK_WAIT_SECONDS);
        if (!release) throw new Stop("busy", "A change to Logos notes is waiting or running. Try again when it has finished.");
        try {
          return await this.readNow(resourceId, title, place, link, library.values());
        } finally {
          await release();
        }
      } finally {
        await reading();
      }
    });
  }

  private async readNow(resourceId: string, title: string, place: BookPlace, link: string, library: Iterable<string>): Promise<ReadText> {
    const target: HistoryTarget = { kind: "resource", resourceId, ...(place.kind === "bible" ? { reference: place.reference } : {}) };
    const { arrived, tabs, away, settled } = await this.patiently(async () => {
      // A tab that was left open would otherwise be taken for one of the owner's.
      const settled = await this.closeLeftover();
      const arrived = this.deps.watch(target);
      return { arrived, settled, ...(await this.step("open", { link })) } as { arrived: () => Promise<boolean>; settled: boolean } & HelperReply;
    });
    const left = { tabs: String(tabs), away: String(away), mine: "", moved: false };
    let tidied = false, interrupted = false;
    const text = await (async () => {
      try {
        left.moved = await arrived();
        await this.deps.sleep(SETTLE_MS);
        const tab = await this.step("tab", { tabs: left.tabs });
        // A new tab while the owner is there may be theirs, unless the history says that the book opened.
        if (left.moved || !tab.ownerThere) left.mine = String(tab.mine);
        return await this.step("read");
      } catch (error) {
        interrupted = isObstacle(error);
        throw error;
      } finally {
        tidied = (interrupted ? await this.leave(left) : await this.putBack(left)) && settled;
      }
    })();
    const shown = String(text.place), lines = text.lines as string[];
    // The history says that the book opened, and not that this text came from it. The citation does.
    const right = citesBook(citationOf(lines), title, library);
    if (!isPlace(shown, place)) throw new Stop("wrong_place", right && shown ? `“${title}” opened at “${shown}”, which is not the place that was asked for.` : `Logos did not open “${title}” at this place.`);
    if (!right) throw new Stop("wrong_book", `The text that Logos showed is not certainly from “${title}”.`);
    return { resourceId, title, place: shown, lines, link, tidied };
  }

  /** Never throws: a text that was read is good, also when Logos could not be tidied. */
  private async putBack(left: { tabs: string; away: string; mine: string; moved: boolean }): Promise<boolean> {
    let complete = true;
    for (const work of [
      async () => {
        // The owner's own tab goes back to where it was. A new one is closed.
        if (left.moved && !left.mine && Number((await this.step("tab", { tabs: left.tabs })).added) === 0) await this.step("back");
      },
      async () => void (await this.step("close", { tabs: left.tabs, away: left.away })),
    ]) {
      try {
        await work();
      } catch (error) {
        complete = false;
        if (!isObstacle(error)) continue;
        return this.leave(left);
      }
    }
    return complete;
  }

  /** The owner may have changed anything now, so from here on only the reader's own tab is closed. */
  private async leave(left: { tabs: string; mine: string }): Promise<false> {
    if (left.mine) this.pending = { tabs: left.tabs, mine: left.mine };
    await this.patiently(() => this.closeLeftover()).catch(() => {});
    return false;
  }

  /** @returns Whether Logos is without a tab of the reader's. */
  private async closeLeftover(): Promise<boolean> {
    if (!this.pending) return true;
    try {
      await this.step("close", { ...this.pending, away: "" });
    } catch (error) {
      if (isObstacle(error)) throw error;
      this.pending = null;
      return false;
    }
    this.pending = null;
    return true;
  }

  private async step(command: string, request: Record<string, string> = {}): Promise<HelperReply> {
    const reply = await this.deps.helper(command, request);
    if (reply.outcome === "done") return reply;
    if (reply.outcome === "in_use") throw new Stop("in_use", "The owner is using Logos. Try again when they are done.");
    if (reply.outcome === "elsewhere") throw new Stop("other_desktop", "Logos is not on the desktop (Space) in use. It can stay behind other windows there. Move it, or go to its desktop, and try again.");
    throw new Stop("not_read", `The book could not be read: ${reply.detail}.`);
  }

  /** A step that changes nothing yet, so it can wait for the owner to leave Logos. */
  private async patiently<T>(work: () => Promise<T>): Promise<T> {
    const until = this.deps.now() + OWNER_WAIT_MS;
    for (;;) {
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof Stop && error.code === "in_use") || this.deps.now() >= until) throw error;
      }
      await this.deps.sleep(1000);
    }
  }
}

const STEP_TIMEOUT_MS = 60_000;

/** Runs the Swift helper, which answers with one line. Nothing it reads is logged or stored. */
export function createHelper(cache?: string): Helper {
  return async (command, request = {}) => {
    const binary = await buildSwift("logos-library-reader", READER_SOURCE, [], cache);
    return new Promise((resolve) => {
      const failed = (detail: string) => resolve({ outcome: "not_done", detail });
      const child = spawn(binary, [], { stdio: ["pipe", "pipe", "ignore"], timeout: STEP_TIMEOUT_MS, killSignal: "SIGKILL" });
      let out = "";
      child.stdout.setEncoding("utf8").on("data", (part: string) => (out += part));
      child.stdin.on("error", () => {});
      child.on("error", () => failed("the helper could not be started"));
      child.on("close", () => {
        try {
          resolve(JSON.parse(out) as HelperReply);
        } catch {
          failed("the helper stopped without an answer");
        }
      });
      child.stdin.end(JSON.stringify({ ...request, command, mode: "background" }));
    });
  };
}

/** The reader for this Mac. */
export function createReader(dir: string): LibraryReader {
  return new LibraryReader({
    dir,
    helper: createHelper(),
    watch: (target) => {
      const before = snapshotHistory(target);
      return async () => (await waitForHistoryVisit(target, before, { timeoutMs: before?.alreadyShowing ? 800 : HISTORY_WAIT_MS, intervalMs: 100 })).status === "confirmed";
    },
    library: () => new Map(searchCatalog({ licensedOnly: true, limit: 100_000 }).map((book) => [book.resourceId, book.title])),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
  });
}
