import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { z } from "zod";
import { PERMISSIONS } from "./operations.js";
import { Stop, type WriterSettings } from "./types.js";

/** The writer's private folder: settings, journal, lock and fingerprints. */
export function writerDir(): string {
  return join(homedir(), "Library", "Application Support", "logos-note-writer");
}

// Settings written for the first, create-only version stay valid and keep
// meaning exactly what they meant.
const SettingsSchema = z.strictObject({
  enabled: z.boolean(),
  notebooks: z.union([z.literal("all"), z.array(z.string().min(1))]),
  changes: z.array(z.enum(PERMISSIONS)).default(["create"]),
  logosVersions: z.array(z.string().min(1)),
  remote: z.boolean().default(false),
  foreground: z.literal(true).optional(),
});

export const settingsPath = (dir: string) => join(dir, "settings.json");

/**
 * Reads the owner's settings, also when changes are turned off.
 *
 * @returns Null when there is no settings file.
 * @throws Stop when the file is unsafe or invalid.
 */
export function readSettings(dir: string): WriterSettings | null {
  const path = settingsPath(dir);
  if (!existsSync(path)) return null;
  if ((statSync(path).mode & 0o022) !== 0) {
    throw new Stop("settings_unsafe", `Other users can change ${path}. Restrict it to its owner first.`);
  }
  try {
    return SettingsSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    throw new Stop("settings_invalid", `The settings file at ${path} is not valid.`);
  }
}

/**
 * The settings, only when changes are turned on. No server changes this file,
 * so changes stay off until the owner turns them on.
 */
export function loadSettings(dir: string): WriterSettings {
  const settings = readSettings(dir);
  if (!settings) throw new Stop("disabled", "Changing Logos notes is off. The owner has not turned it on yet.");
  if (!settings.enabled) throw new Stop("disabled", "Changing Logos notes is turned off by the owner.");
  return settings;
}

/** Replaces the settings in one step. Only the owner's command calls this. */
export function saveSettings(dir: string, settings: WriterSettings): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = settingsPath(dir);
  const temp = `${path}.${process.pid}.tmp`;
  const fd = openSync(temp, "w", 0o600);
  try {
    writeSync(fd, JSON.stringify(SettingsSchema.parse(settings), null, 2) + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
}
