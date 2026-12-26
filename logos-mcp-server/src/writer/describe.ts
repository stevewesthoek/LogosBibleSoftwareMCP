import type { ApprovalItem, ApprovalRequest } from "./approval.js";
import { isDeletion } from "./operations.js";
import { anchorLabel, type PlannedChange } from "./plan.js";
import type { Mode } from "./types.js";

const count = (n: number, one: string, many = `${n} ${one}s`) => (n === 1 ? `1 ${one}` : many);

/** What the owner is asked, in full. Nothing that will be saved or removed is left out. */
export function describePlan(plan: PlannedChange[], source: string, mode: Mode = "background"): ApprovalRequest {
  const todo = plan.filter((c) => !c.alreadyDone);
  const deleting = todo.some((c) => isDeletion(c.change));
  const title = todo.length === 1
    ? { create_notebook: "Create a Logos notebook?", rename_notebook: "Rename a Logos notebook?", delete_notebook: "Move a notebook and its notes to the Logos trash?",
        create_note: "Create a Logos note?", update_note: "Replace the text of a Logos note?", move_note: "Move a Logos note?", delete_note: "Move a note to the Logos trash?" }[todo[0].change]
    : deleting ? `Move ${todo.length} items to the Logos trash?` : `Make ${todo.length} changes in Logos?`;
  const done = plan.length - todo.length;
  const continued = plan.find((c) => c.change === "create_notebook" && c.alreadyDone);
  return {
    title, source, destructive: deleting,
    button: deleting ? "Move to trash" : todo.length === 1 ? "Make this change" : `Make ${todo.length} changes`,
    items: todo.map(describeChange),
    note: [
      ...(continued ? [`This continues an earlier request, in the notebook “${continued.title}” that it made.`] : []),
      ...(done ? [`${count(done, "other change is", `${done} other changes are`)} already in Logos and will not be repeated.`] : []),
      mode === "foreground"
        ? "Logos will come to the front. Do not use the mouse or keyboard until it finishes."
        : "You can keep working in other apps. While Logos is in front, the changes wait.",
    ].join(" "),
  };
}

function describeChange(c: PlannedChange): ApprovalItem {
  const book = `“${c.notebook.title}”`;
  const at = c.note ? anchorLabel(c.note.anchorsJson) : "";
  switch (c.change) {
    case "create_notebook": return { heading: `Create the notebook ${book}` };
    case "rename_notebook": return { heading: `Rename the notebook ${book} to “${c.title}”` };
    case "delete_notebook": {
      const { notes, highlights } = c.contents!;
      const holds = [count(notes.length, "note"), ...(highlights ? [count(highlights, "highlight")] : [])].join(" and ");
      return {
        heading: `Move the notebook ${book} to the trash`,
        warning: notes.length + highlights ? `Its ${holds} go to the trash with it.` : "It is empty.",
        ...(notes.length ? { text: notes.map((n, i) => `${i + 1}. ${n}`).join("\n") } : {}),
      };
    }
    case "create_note": return {
      heading: `Create a note in ${book}, ${c.anchor ? `on ${c.anchor}` : "without an anchor"} (${count(c.text!.length, "character")})`, text: c.text,
    };
    case "update_note": return {
      heading: `Replace the text of a note in ${book}, ${at} (${count(c.text!.length, "character")})`,
      ...(c.note!.formatting.length ? { warning: `This formatting will be lost: ${c.note!.formatting.join(", ")}.` } : {}),
      before: c.note!.text, text: c.text,
    };
    case "move_note": return { heading: `Move a note ${at} from ${book} to “${c.to!.title}”`, text: c.note!.text };
    case "delete_note": return { heading: `Move a note in ${book}, ${at}, to the trash`, text: c.note!.text || "(empty note)" };
  }
}
