import { execFile } from "child_process";
import { createHash } from "crypto";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export const helperCacheDir = () => join(homedir(), "Library", "Caches", "logos-note-writer");

/** Compiles one of the writer's small Swift programs, once per source and flags. */
export async function buildSwift(name: string, source: string, flags: string[] = [], dir = helperCacheDir()): Promise<string> {
  const id = createHash("sha256").update(JSON.stringify([flags, source])).digest("hex").slice(0, 16);
  const binary = join(dir, `${name}-${id}`);
  if (existsSync(binary)) return binary;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = `${binary}.swift`;
  const temp = `${binary}.${process.pid}.tmp`;
  writeFileSync(file, source, { mode: 0o600 });
  await execFileAsync("/usr/bin/swiftc", ["-O", ...flags, "-o", temp, file], { timeout: 180_000 });
  renameSync(temp, binary);
  return binary;
}
