import type { Permission } from "./operations.js";

/** A deliberate stop, with a short code that callers and tests can rely on. */
export class Stop extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "Stop";
  }
}

/** What the owner allows on this Mac. */
export interface WriterSettings {
  enabled: boolean;
  /** Titles or IDs of the notebooks that may be changed, or "all". */
  notebooks: string[] | "all";
  changes: Permission[];
  logosVersions: string[];
  /** Whether requests from the remote endpoint are accepted. */
  remote: boolean;
  /** Set only when the owner chose to let Logos take over the screen. Older versions do not know this field. */
  foreground?: true;
}

/**
 * How Logos is operated. In the background the owner keeps the pointer, the
 * keyboard, the clipboard and the app in front. One never turns into the other
 * by itself.
 */
export type Mode = "background" | "foreground";

export const LOGOS_APP = "com.logos.desktop.logos";

export interface AppStatus {
  running: boolean;
  pid: number;
  version: string;
  /** Whether this process already has Accessibility access. It is never requested. */
  trusted: boolean;
  /** The app in front now, to return to afterwards. */
  frontApp: string;
}

/**
 * What one step in Logos did. `not_done` is a promise that nothing changed, and
 * so is `in_use`: the owner was using Logos. Anything uncertain is `unknown`.
 */
export interface StepReply {
  outcome: "done" | "not_done" | "in_use" | "unknown";
  detail: string;
}

export interface NotebookTarget {
  id: string;
  title: string;
}
export interface NoteTarget {
  id: string;
  /** The text it must show before anything is done to it. */
  text: string;
  notebook: NotebookTarget;
}

/**
 * The only things that can be done to the Logos interface. Each method after
 * `tidy` does one thing, at most once.
 */
export interface NotesUi {
  /** Compiles the helper if needed, so no later step waits for it, and sets how the next steps work. */
  prepare(mode: Mode): Promise<void>;
  status(): Promise<AppStatus>;
  /** Brings Logos to the front. Only for the foreground. */
  activate(): Promise<void>;
  restoreFront(bundleId: string): Promise<void>;
  /** Closes the panel the last step opened. Only safe once Logos has saved the change. */
  tidy(): Promise<void>;

  /** Logos only describes a Notes panel that shows one notebook, so `beside` is opened to work from. */
  createNotebook(request: { title: string; beside: NotebookTarget }): Promise<StepReply>;
  renameNotebook(request: { notebook: NotebookTarget; title: string }): Promise<StepReply>;
  trashNotebook(request: { notebook: NotebookTarget }): Promise<StepReply>;
  /** Makes a blank note, attached to the passage when one is given. */
  startNote(request: { notebook: NotebookTarget; anchor: string | null }): Promise<StepReply>;
  /** Replaces the note's text. */
  enterText(request: { note: NoteTarget; text: string }): Promise<StepReply>;
  moveNote(request: { note: NoteTarget; to: NotebookTarget }): Promise<StepReply>;
  trashNote(request: { note: NoteTarget }): Promise<StepReply>;
}
