import { execFile } from "child_process";
import type { Readable } from "stream";
import { askOwner } from "./approval.js";
import { findNotesDatabases } from "./notes-snapshot.js";
import type { RunDeps } from "./run.js";
import { loadSettings } from "./settings.js";
import { createUi } from "./ui-helper.js";

/** Fires when the client that started this server closes its input or asks it to end. */
export function whenClosed(input: Readable): AbortSignal {
  const controller = new AbortController();
  for (const event of ["end", "close", "error"]) input.once(event, () => controller.abort());
  // Without this, Node would end at once, also in the middle of a change.
  for (const name of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(name, () => controller.abort());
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
