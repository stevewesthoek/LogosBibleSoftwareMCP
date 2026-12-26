import { createHash } from "crypto";
import { z } from "zod";
import { formatCanonicalReference, parseLogosRawReference } from "../domain/logos-reference.js";
import { parseReference } from "../services/reference-parser.js";
import { Stop } from "./types.js";

export const MAX_TEXT = 20_000;
export const MAX_OPERATIONS = 60;
export const MAX_BATCH_TEXT = 200_000;
const MAX_TITLE = 200;

const title = z.string().min(1).max(MAX_TITLE);
const notebook = z.string().min(1).max(300).describe("A notebookId, an exact title, or the title of a notebook created earlier in the same request");
const noteId = z.string().regex(/^[0-9a-f]{32}$/i).describe("The note's ID, from search_notes or get_notebook");
const text = z.string().min(1).max(MAX_TEXT)
  .describe("The note's whole text. A line break starts a new paragraph. It is saved as plain text: Markdown is not converted");
const anchor = z.string().min(1).max(80)
  .describe("The Bible verse or passage the note is attached to, such as Romans 8:28 or John 3:16-18. Leave out for a note without an anchor");

/** The parameters of each change, shared by the tools and the batch. */
export const FIELDS = {
  create_notebook: { title: title.describe("The new notebook's title. It must not be in use yet") },
  rename_notebook: { notebook, title: title.describe("The new title. It must not be in use yet") },
  delete_notebook: { notebook },
  create_note: { notebook, text, anchor: anchor.optional() },
  update_note: { noteId, text: text.describe("The note's new text. It replaces the whole text, and formatting is lost") },
  move_note: { noteId, notebook },
  delete_note: { noteId },
} as const;

export const OperationSchema = z.discriminatedUnion("change", [
  z.strictObject({ change: z.literal("create_notebook"), ...FIELDS.create_notebook }),
  z.strictObject({ change: z.literal("rename_notebook"), ...FIELDS.rename_notebook }),
  z.strictObject({ change: z.literal("delete_notebook"), ...FIELDS.delete_notebook }),
  z.strictObject({ change: z.literal("create_note"), ...FIELDS.create_note }),
  z.strictObject({ change: z.literal("update_note"), ...FIELDS.update_note }),
  z.strictObject({ change: z.literal("move_note"), ...FIELDS.move_note }),
  z.strictObject({ change: z.literal("delete_note"), ...FIELDS.delete_note }),
]);
export type Operation = z.infer<typeof OperationSchema>;
export type Change = Operation["change"];

/** What the owner can allow, one word for each. */
export const PERMISSIONS = ["create", "update", "move", "rename", "delete"] as const;
export type Permission = (typeof PERMISSIONS)[number];
export const permissionFor = (change: Change) => change.split("_")[0] as Permission;
export const isDeletion = (change: Change) => permissionFor(change) === "delete";

export const hashText = (value: string) => createHash("sha256").update(value).digest("hex");

// Characters that cannot be seen in the approval window, or that change how the
// text around them reads there.
const HIDDEN = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u200b\u2028\u2029\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffc]|\p{Surrogate}/u;

/**
 * Checks text and returns exactly what will be approved and saved. Only the
 * line break's own spelling is unified.
 *
 * @throws Stop when the text cannot be shown and saved exactly.
 */
export function checkText(input: string): string {
  const value = input.replace(/\r\n?/g, "\n");
  const hidden = value.match(HIDDEN);
  if (hidden) {
    const code = hidden[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
    throw new Stop("invalid_text", `The text contains a hidden character (U+${code}). ${code === "0009" ? "Use spaces instead of tabs." : "Remove it and try again."}`);
  }
  if (!value.trim()) throw new Stop("invalid_text", "The text is empty.");
  if (value !== value.trim()) throw new Stop("invalid_text", "The text must not start or end with a space or an empty line.");
  const spaces = value.split("\n").findIndex((line) => /\u00a0| {2}|^ | $/.test(line));
  // Logos replaces these with other characters, so they could not be saved as approved.
  if (spaces >= 0) throw new Stop("invalid_text", `Line ${spaces + 1} has two spaces in a row, a non-breaking space, or a space at its start or end. Logos would change those. Use single ordinary spaces.`);
  if (value.length > MAX_TEXT) throw new Stop("invalid_text", `The text is longer than ${MAX_TEXT} characters.`);
  return value;
}

export function checkTitle(value: string): string {
  if (HIDDEN.test(value) || value.includes("\n")) throw new Stop("invalid_title", "The title must be one line without hidden characters.");
  if (value !== value.trim() || value.includes("  ")) throw new Stop("invalid_title", "The title must not start or end with a space, or contain two in a row.");
  return value;
}

/** Names a passage as Logos's saved anchors are read back. */
export function checkAnchor(input: string): string {
  let reference: string;
  try {
    const parsed = parseReference(input);
    if (parsed.chapter < 1) throw new Error();
    reference = formatCanonicalReference(parsed);
  } catch {
    throw new Stop("invalid_anchor", `"${input}" is not a Bible verse or passage that is understood.`);
  }
  if (!isMappedBook(reference)) throw new Stop("invalid_anchor", `Anchors in the book of "${input}" are not supported yet, because they cannot be checked afterwards.`);
  return reference;
}

// A saved anchor can only be checked for books whose Logos number is known.
function isMappedBook(reference: string): boolean {
  const book = reference.replace(/ \d+(?:[:\d-].*)?$/, "");
  for (let number = 1; number <= 87; number++) {
    if (parseLogosRawReference(`bible.${number}.1.1`)?.book === book) return true;
  }
  return false;
}
