import { realpathSync } from "fs";
import { delimiter, join } from "path";
import { fileURLToPath } from "url";

/** Whether this file is the program that was started, also through a link such as npm makes. */
export function isProgram(url: string): boolean {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url));
  } catch {
    return false;
  }
}

/**
 * The path of the Node that runs now, as found on the PATH. Package managers
 * such as Homebrew keep that one the same, while the real path holds the
 * version and disappears with the next update.
 */
export function lastingNodePath(paths = process.env.PATH ?? "", running = process.execPath): string {
  for (const folder of paths.split(delimiter).filter((p) => p.startsWith("/"))) {
    try {
      if (realpathSync(join(folder, "node")) === realpathSync(running)) return join(folder, "node");
    } catch {
      // No Node in that folder.
    }
  }
  return running;
}
