import { existsSync, readFileSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { z } from "zod";
import { Stop, type WriterSettings } from "./types.js";

/** The writer's private folder: settings, journal, lock and fingerprints. */
export function writerDir(): string {
  return join(homedir(), "Library", "Application Support", "logos-note-writer");
}

const SettingsSchema = z.strictObject({
  enabled: z.boolean(),
  notebooks: z.array(z.string().min(1)),
  logosVersions: z.array(z.string().min(1)),
});

/**
 * Reads the owner's settings. The writer never creates or changes this file,
 * so it stays off until the owner writes one.
 *
 * @param dir - The writer's folder.
 * @param rehearsal - Rehearsals create nothing, so they also run while writing is turned off.
 * @throws Stop when the file is missing, unsafe or invalid, or when writing is turned off.
 */
export function loadSettings(dir: string, rehearsal = false): WriterSettings {
  const path = join(dir, "settings.json");
  if (!existsSync(path)) throw new Stop("disabled", `Note writing is off. No settings file exists at ${path}.`);
  if ((statSync(path).mode & 0o022) !== 0) {
    throw new Stop("settings_unsafe", `Other users can change ${path}. Restrict it to its owner first.`);
  }
  let settings: WriterSettings;
  try {
    settings = SettingsSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    throw new Stop("settings_invalid", `The settings file at ${path} is not valid.`);
  }
  if (!settings.enabled && !rehearsal) throw new Stop("disabled", `Note writing is turned off in ${path}.`);
  return settings;
}
