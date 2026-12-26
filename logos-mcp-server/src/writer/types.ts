// Shared types of the create-only note writer. See
// docs/design/2026-12-26-create-only-note-tool-design.md.

/** A deliberate stop, with a short code that callers and tests can rely on. */
export class Stop extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "Stop";
  }
}

/** What the writer is allowed to do on this Mac. */
export interface WriterSettings {
  enabled: boolean;
  notebooks: string[];
  logosVersions: string[];
}

export interface AppStatus {
  running: boolean;
  pid: number;
  version: string;
  /** Whether this process already has Accessibility access. It is never requested. */
  trusted: boolean;
  /** The app in front now, to return to afterwards. */
  frontApp: string;
}

/** One reading of the visible Notes panel. */
export interface PanelState {
  frontmost: boolean;
  newNoteButtons: number;
  help: string;
  dropdownOpen: boolean;
  /** Text after "Notebook: " for every such filter shown. */
  notebookFilters: string[];
  /** Counts from sidebar entries whose title is exactly the notebook's. */
  sidebarCounts: number[];
  /** Every "(N results)" count shown. */
  resultCounts: number[];
}

/**
 * `not_pressed` is a promise that no press was sent. Anything uncertain,
 * including an error status from the press itself, is `unknown`.
 */
export interface PressReply {
  outcome: "pressed" | "not_pressed" | "unknown";
  detail: string;
}

export interface TypeReply {
  typed: number;
  complete: boolean;
  detail: string;
}

/** Everything up to, and never including, the press. Creation and rehearsal share it. */
export interface NavigationHelper {
  /** Compiles the helper if needed, so no later step waits for it. */
  prepare(): Promise<void>;
  status(): Promise<AppStatus>;
  /** Brings Logos forward. */
  activate(): Promise<void>;
  openVerse(url: string): Promise<void>;
  freshPanel(): Promise<void>;
  selectNotebook(title: string): Promise<void>;
  readPanel(title: string): Promise<PanelState>;
  restoreFront(bundleId: string): Promise<void>;
}

/** The only things the writer can do to the Logos interface. */
export interface UiHelper extends NavigationHelper {
  pressNewNote(expect: { help: string; notebook: string }): Promise<PressReply>;
  typeBody(request: { reference: string; notebook: string; body: string }): Promise<TypeReply>;
}

/** The rehearsal's helper. Its program contains no code that presses New note or types. */
export interface RehearsalHelper extends NavigationHelper {
  /** Runs the checks made right before a press, and stops there. */
  checkBoundary(expect: { help: string; notebook: string }): Promise<{ ready: boolean; detail: string }>;
}
