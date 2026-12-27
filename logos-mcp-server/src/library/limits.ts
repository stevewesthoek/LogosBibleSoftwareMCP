import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { z } from "zod";
import { acquireLock } from "../writer/journal.js";
import { Stop } from "../writer/types.js";

/** How much each limit may be, and what it is when the owner has not chosen. */
export const LIMITS = {
  /** Characters of book text in one answer. */
  answer: { least: 1000, most: 50_000, start: 12_000 },
  /** Books in one comparison. */
  comparison: { least: 2, most: 10, start: 6 },
  /** Characters of book text in one day, for all assistants together. */
  day: { least: 10_000, most: 2_000_000, start: 500_000 },
} as const;
export type Limit = keyof typeof LIMITS;
export const isLimit = (name: string): name is Limit => Object.hasOwn(LIMITS, name);

const number = (name: Limit) => z.number().int().min(LIMITS[name].least).max(LIMITS[name].most).default(LIMITS[name].start);
const SettingsSchema = z.strictObject({
  /** Whether ChatGPT may read books too. Assistants on this Mac always may. */
  chatgpt: z.boolean().default(false),
  answer: number("answer"), comparison: number("comparison"), day: number("day"),
});
export type LibrarySettings = z.infer<typeof SettingsSchema>;

// A file of its own: earlier versions refuse a notes settings file with anything they do not know.
export const librarySettingsPath = (dir: string) => join(dir, "library.json");
const usagePath = (dir: string) => join(dir, "library-usage.json");

/** @throws Stop when the file is unsafe or invalid. */
export function readLibrarySettings(dir: string): LibrarySettings {
  const path = librarySettingsPath(dir);
  if (!existsSync(path)) return SettingsSchema.parse({});
  if ((statSync(path).mode & 0o022) !== 0) throw new Stop("settings_unsafe", `Other users can change ${path}. Restrict it to its owner first.`);
  try {
    return SettingsSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    throw new Stop("settings_invalid", `The settings file at ${path} is not valid.`);
  }
}

function write(dir: string, path: string, value: object): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(value) + "\n", { mode: 0o600 });
  renameSync(temp, path);
}

/** Only the owner's command calls this. */
export const saveLibrarySettings = (dir: string, settings: LibrarySettings) => write(dir, librarySettingsPath(dir), SettingsSchema.parse(settings));

const UsageSchema = z.strictObject({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), characters: z.number().int().min(0) });
const today = (now: number) => new Date(now).toLocaleDateString("sv");

/** How many characters of book text were given today. Only the number is kept, never which books. */
export function usedToday(dir: string, now = Date.now()): number {
  try {
    const { day, characters } = UsageSchema.parse(JSON.parse(readFileSync(usagePath(dir), "utf8")));
    return day === today(now) ? characters : 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw new Stop("usage_unavailable", "The daily library usage counter could not be verified. Check it on the Mac before reading again.");
  }
}

/** Commits usage across the stdio and HTTP processes before either returns text. */
export async function countUse(dir: string, characters: number, limit: number, now = Date.now, signal?: AbortSignal): Promise<void> {
  if (!characters) return;
  const release = await acquireLock(dir, 2, "library-usage.lock");
  if (!release) throw new Stop("busy", "Another library response is recording its usage. Try again in a moment.");
  try {
    if (signal?.aborted) throw new Stop("cancelled", "The client no longer waits for this.");
    const time = now(), total = usedToday(dir, time) + characters;
    if (total > limit) throw new Stop("daily_limit", "Another library response used part of today's remaining allowance. Try again with a smaller request.");
    write(dir, usagePath(dir), { day: today(time), characters: total });
  } finally {
    await release();
  }
}
