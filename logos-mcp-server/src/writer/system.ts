import { execFile } from "child_process";
import type { Readable, Writable } from "stream";
import { askOwner } from "./approval.js";
import { findNotesDatabases } from "./notes-snapshot.js";
import type { RunDeps } from "./run.js";
import { loadSettings } from "./settings.js";
import { createUi } from "./ui-helper.js";

/** Fires when this program is asked to end, or the client that started it closes its input or is gone. */
export function whenClosed(input?: Readable, output?: Writable): AbortSignal {
  const controller = new AbortController();
  const close = () => controller.abort();
  // Heard every time: an error nobody hears ends the program, and each write to a closed pipe is another.
  for (const event of ["end", "close", "error"]) input?.on(event, close);
  output?.on("error", close);
  // Without this, Node would end at once, also in the middle of a change.
  for (const name of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(name, close);
  return controller.signal;
}

/** The real surroundings: this Mac, its owner and its Logos. */
export function systemDeps(dir: string): RunDeps {
  return {
    dir,
    ui: createUi(),
    settings: () => loadSettings(dir),
    approve: askOwner,
    databases: findNotesDatabases,
    hasOpen: (pid, path) =>
      new Promise((resolve) => {
        execFile("/usr/sbin/lsof", ["-a", "-p", String(pid), "-Fn", "--", path], { timeout: 10_000 }, (_error, stdout) =>
          resolve(stdout.split("\n").includes(`n${path}`)));
      }),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
  };
}
