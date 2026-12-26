import {
  approach, buttonHelp, requireAllowed, requireNothingUnresolved, validate,
  type ApproachDeps, type CreateRequest, type Session,
} from "./create-note.js";
import { acquireLock, Journal } from "./journal.js";
import { compare, NotesDatabase, type Changes, type Fingerprints } from "./notes-snapshot.js";
import { Stop, type PanelState, type RehearsalHelper } from "./types.js";

export interface RehearsalDeps extends ApproachDeps {
  ui: RehearsalHelper;
}

export interface RehearsalResult {
  /** `boundary_reached`: every check up to the press passed, and nothing was pressed. */
  result: "boundary_reached" | "refused" | "unexpected_change";
  code: string;
  message: string;
  /** Every helper command that ran, in order, with its time in milliseconds. */
  steps: { command: string; ms: number; failed?: string }[];
  /** The last reading of the Notes panel. */
  panel?: PanelState;
  /** Differences between the first and last moments of the run. Null when no database was read. */
  changes: Changes | null;
}

/**
 * Runs the real approach, then stops where creation would press New note. It
 * reads the request journal but never writes it, so it leaves no request,
 * approval or unresolved state behind.
 */
export async function rehearseReferenceNote(input: CreateRequest, deps: RehearsalDeps): Promise<RehearsalResult> {
  const steps: RehearsalResult["steps"] = [];
  let panel: PanelState | undefined;
  const ui = new Proxy(deps.ui, {
    get(target, name: keyof RehearsalHelper) {
      const command = target[name] as (...args: unknown[]) => Promise<unknown>;
      return async (...args: unknown[]) => {
        const step: RehearsalResult["steps"][number] = { command: name, ms: 0 };
        const start = deps.now();
        steps.push(step);
        try {
          const reply = await command.apply(target, args);
          if (name === "readPanel") panel = reply as PanelState;
          return reply;
        } catch (error) {
          step.failed = error instanceof Error ? error.message : String(error);
          throw error;
        } finally {
          step.ms = deps.now() - start;
        }
      };
    },
  });

  const session: Session = { previousApp: "" };
  let release: (() => Promise<void>) | null = null;
  let db: NotesDatabase | null = null;
  let start: Fingerprints | null = null;
  let outcome: Pick<RehearsalResult, "result" | "code" | "message">;
  try {
    const request = validate(input);
    const settings = deps.settings();
    requireAllowed(request, settings);
    release = await acquireLock(deps.dir);
    if (!release) throw new Stop("busy", "Another request is running.");
    const databases = deps.databases();
    if (databases.length === 1) {
      db = new NotesDatabase(databases[0]);
      start = db.fingerprints();
    }
    const journal = new Journal(deps.dir);
    requireNothingUnresolved(journal);
    const { lastLook } = await approach(request, settings, journal, { ...deps, ui }, session, () => {});
    lastLook();
    const { ready, detail } = await ui.checkBoundary({ help: buttonHelp(request.reference), notebook: request.notebook });
    if (!ready) throw new Stop("not_ready", `The last check failed: ${detail}.`);
    outcome = { result: "boundary_reached", code: "rehearsed", message: "Every check passed. New note was not pressed." };
  } catch (error) {
    outcome = {
      result: "refused",
      code: error instanceof Stop ? error.code : "internal_error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
  try {
    if (session.previousApp) await ui.restoreFront(session.previousApp).catch(() => {});
    let changes: Changes | null = null;
    if (db && start) {
      // Logos saves a blank note within a second, so a stray one would show by now.
      await deps.sleep(2_000);
      changes = compare(start, db.fingerprints());
      if (Object.values(changes).some((ids) => ids.length > 0)) {
        outcome = { result: "unexpected_change", code: "records_changed", message: `Notes or notebooks changed during the rehearsal, which had ended with: ${outcome.message}` };
      }
    }
    return { ...outcome, steps, ...(panel ? { panel } : {}), changes };
  } finally {
    if (release) await release();
  }
}
