import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { z } from "zod";
import { Stop } from "./types.js";

/** The ChatGPT connections that can be given access, and how the owner sees them. */
export const CONNECTIONS = { personal: "ChatGPT, personal account", business: "ChatGPT, Business workspace" } as const;
export type Connection = keyof typeof CONNECTIONS;
export const isConnection = (value: string): value is Connection => value in CONNECTIONS;

// Only hashes are kept, so this file cannot be used to connect.
const AccessSchema = z.strictObject({ personal: z.string().length(64).optional(), business: z.string().length(64).optional() });
type Access = z.infer<typeof AccessSchema>;

const accessPath = (dir: string) => join(dir, "remote-access.json");
/** The secret a tunnel sends, in a file of its own that only the owner can read. */
export const secretPath = (dir: string, connection: Connection) => join(dir, `remote-secret-${connection}`);
const digest = (secret: string) => createHash("sha256").update(secret).digest("hex");

function readAccess(dir: string): Access {
  const path = accessPath(dir);
  if (!existsSync(path)) return {};
  if ((statSync(path).mode & 0o077) !== 0) throw new Stop("settings_unsafe", `Other users can read ${path}.`);
  return AccessSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}
function writeAccess(dir: string, access: Access): void {
  const temp = `${accessPath(dir)}.tmp`;
  writeFileSync(temp, JSON.stringify(access) + "\n", { mode: 0o600 });
  renameSync(temp, accessPath(dir));
}

/** Makes a new secret for a connection. An earlier one stops working. */
export function grantAccess(dir: string, connection: Connection): string {
  const secret = randomBytes(32).toString("base64url");
  const path = secretPath(dir, connection);
  rmSync(path, { force: true });
  writeFileSync(path, `Bearer ${secret}\n`, { mode: 0o600 });
  writeAccess(dir, { ...readAccess(dir), [connection]: digest(secret) });
  return path;
}

export function revokeAccess(dir: string, connection: Connection): void {
  const access = readAccess(dir);
  delete access[connection];
  writeAccess(dir, access);
  rmSync(secretPath(dir, connection), { force: true });
}

export const grantedConnections = (dir: string) => Object.keys(readAccess(dir)) as Connection[];

/** Which connection a request belongs to. Read each time, so a revoked secret stops at once. */
export function identify(dir: string, authorization: string | undefined): Connection | null {
  const secret = authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
  if (!secret) return null;
  const given = Buffer.from(digest(secret), "hex");
  try {
    const access = readAccess(dir);
    return (Object.keys(access) as Connection[]).find((c) => timingSafeEqual(Buffer.from(access[c]!, "hex"), given)) ?? null;
  } catch {
    return null;
  }
}
