import { execFile } from "child_process";
import type { Readable } from "stream";
import type { ApproachDeps } from "./create-note.js";
import { findNotesDatabases } from "./notes-snapshot.js";

/** Fires when the client that started this server closes its input. */
export function whenClosed(input: Readable): AbortSignal {
  const controller = new AbortController();
  for (const event of ["end", "close", "error"]) input.once(event, () => controller.abort());
  return controller.signal;
}

/** The parts of the writer's surroundings that creation and rehearsal share. */
export function systemDeps(dir: string): Pick<ApproachDeps, "dir" | "databases" | "hasOpen" | "sleep" | "now"> {
  return {
    dir,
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
