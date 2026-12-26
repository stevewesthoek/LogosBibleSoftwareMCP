// Describes and settles a request with an unclear result. Only the owner's
// click in a window records anything, because a typed answer could be piped in
// by a program. It never changes Logos, and the MCP servers do not offer it.
import { askReviewed, type Approval } from "./approval.js";
import type { Journal, RequestRecord } from "./journal.js";
import { compareAll, NotesDatabase, soleReferenceAnchor } from "./notes-snapshot.js";

const MAX_LISTED = 12;
const short = (value: string) => {
  const line = value.replace(/[^\P{C}]/gu, " ");
  return line.length > 60 ? `${line.slice(0, 60)}...` : line;
};

/** What differs from just before the unclear change. Note text is not shown. */
export function describeUnclear(open: RequestRecord, journal: Journal, databases: string[]): string[] {
  const index = open.changes.findIndex((c) => c.result === "started" || c.result === "unclear");
  const change = open.changes[index];
  const lines = [`Request ${open.id} from ${open.source}, last recorded ${open.at}`];
  if (change) {
    lines.push(`Unclear change ${index + 1} of ${open.changes.length}: ${change.change} in "${short(change.notebook)}"${change.anchor ? ` on ${change.anchor}` : ""}${change.reason ? ` (${change.reason})` : ""}`);
  }
  const before = journal.loadBaseline(open.id);
  if (!before) return [...lines, "The state from before the change is missing. Check recent notes in Logos by hand."];
  if (databases.length !== 1) return [...lines, `${databases.length} Logos accounts were found instead of one, so nothing was compared.`];
  const db = new NotesDatabase(databases[0]);
  const { notes, notebooks } = compareAll(before, db.fingerprints());
  if (notes.added.length + notes.changed.length + notebooks.added.length + notebooks.changed.length === 0) lines.push("Nothing in Logos differs from before the change.");
  const titles = new Map(db.notebooks().map((b) => [b.id, b.title]));
  for (const [what, ids] of [["New", notes.added], ["Changed", notes.changed]] as const) {
    for (const rowId of ids.slice(0, MAX_LISTED)) {
      const note = db.note({ rowId });
      if (!note) continue;
      lines.push(
        `${what} note ${note.id}: ${note.blank ? "BLANK" : `${note.text.length} characters`}, in "${short(titles.get(note.notebookId) ?? "no active notebook")}", ` +
          `anchor ${soleReferenceAnchor(note.anchorsJson) ?? "other or none"}${note.live ? "" : ", in the trash"}`,
      );
    }
    if (ids.length > MAX_LISTED) lines.push(`And ${ids.length - MAX_LISTED} more ${what.toLowerCase()} notes.`);
  }
  lines.push(`Notebooks added: ${notebooks.added.length}, changed: ${notebooks.changed.length}. Notes missing: ${notes.missing.length}.`);
  return lines;
}

/** Records a request as reviewed only when the owner says so in the window. */
export async function confirmReviewed(
  open: RequestRecord, journal: Journal, databases: string[], ask: (findings: string) => Promise<Approval> = askReviewed,
): Promise<Approval> {
  const answer = await ask(describeUnclear(open, journal, databases).join("\n"));
  if (answer === "approved") {
    journal.append({ id: open.id, state: "reviewed" });
    journal.dropBaseline(open.id);
  }
  return answer;
}
