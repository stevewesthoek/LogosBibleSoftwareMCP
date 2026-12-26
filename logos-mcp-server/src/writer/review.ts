#!/usr/bin/env node
// The owner's command for a request with an unclear result.
//
//   node dist/writer/review.js            shows what changed in Logos
//   node dist/writer/review.js confirm    asks the owner in a macOS dialog whether
//                                         they have dealt with it, and records a yes
//
// Only a click in that dialog records anything. A typed code could be piped in
// by a program. It never changes Logos. The MCP server does not offer it.
import { pathToFileURL } from "url";
import { askReviewed, type Approval } from "./approval.js";
import { acquireLock, Journal, type RequestRecord } from "./journal.js";
import { compare, findNotesDatabases, NotesDatabase, soleReferenceAnchor } from "./notes-snapshot.js";
import { writerDir } from "./settings.js";
import { Stop } from "./types.js";

/** The dialog must fit on a screen however many notes were added since. */
const MAX_LISTED = 8;
const short = (title: string) => {
  const line = title.replace(/[^\P{C}]/gu, " ");
  return line.length > 60 ? `${line.slice(0, 60)}...` : line;
};

/** Lines describing what differs from just before the press. Note text is not shown. */
export function describe(open: RequestRecord, journal: Journal, databases: string[]): string[] {
  const lines = [
    `Request ${open.requestId}: ${open.state}${open.reason ? ` (${open.reason})` : ""}, last recorded ${open.at}`,
    `Intended note: ${open.reference} in "${open.notebook}"`,
  ];
  const before = journal.loadBaseline(open.requestId);
  if (!before) return [...lines, "The state from before the press is missing. Check recent notes in Logos by hand."];
  if (databases.length !== 1) return [...lines, `${databases.length} Logos accounts were found instead of one, so nothing was compared.`];
  const db = new NotesDatabase(databases[0]);
  const changes = compare(before, db.fingerprints());
  if (changes.added.length === 0) lines.push("No new note exists.");
  for (const id of changes.added.slice(0, MAX_LISTED)) {
    const note = db.note(id);
    if (!note) continue;
    lines.push(
      `New note ${note.externalId}, created ${note.createdDate}: ${note.content ? "has text" : "BLANK"}, ` +
        `notebook "${short(note.notebookTitle ?? "none")}"${note.notebookId === open.notebookId ? "" : " (NOT the intended one)"}, ` +
        `anchor ${soleReferenceAnchor(note.anchorsJson) ?? "other or none"}${note.live ? "" : ", in the trash"}`,
    );
  }
  if (changes.added.length > MAX_LISTED) lines.push(`And ${changes.added.length - MAX_LISTED} more new notes. Check recent notes in Logos.`);
  lines.push(`Earlier notes changed since then: ${changes.changed.length}. Missing: ${changes.missing.length}.`);
  return lines;
}

/** Records a request as reviewed only when the owner says so in the dialog. */
export async function confirmReviewed(
  open: RequestRecord, journal: Journal, databases: string[], ask: (findings: string) => Promise<Approval> = askReviewed,
): Promise<Approval> {
  const findings = [...describe(open, journal, databases), "", "This only unblocks new requests. It changes nothing in Logos."];
  const answer = await ask(findings.join("\n"));
  if (answer === "approved") journal.append({ requestId: open.requestId, state: "reviewed" });
  return answer;
}

async function main(args: string[]): Promise<number> {
  const confirming = args[0] === "confirm";
  if (args.length > 1 || (args.length === 1 && !confirming)) {
    console.error("Usage: review.js [confirm]");
    return 2;
  }
  const dir = writerDir();
  const release = await acquireLock(dir);
  if (!release) throw new Stop("busy", "A request is running. Try again when it has finished.");
  try {
    const journal = new Journal(dir);
    const open = journal.unresolved();
    if (!open) {
      console.log("Nothing needs review.");
      return 0;
    }
    console.log(describe(open, journal, findNotesDatabases()).join("\n"));
    if (!confirming) return 0;
    const answer = await confirmReviewed(open, journal, findNotesDatabases());
    console.log(answer === "approved" ? "Recorded. New requests are allowed again." : `Not recorded (${answer}). New requests are still blocked.`);
    return answer === "approved" ? 0 : 1;
  } finally {
    await release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
