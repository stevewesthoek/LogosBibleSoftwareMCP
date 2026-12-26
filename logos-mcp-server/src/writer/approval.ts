import { spawn } from "child_process";
import { buildSwift } from "./swift-build.js";

export interface ApprovalRequest {
  notebook: string;
  reference: string;
  body: string;
}
export type Approval = "approved" | "declined" | "expired";

export const APPROVAL_SECONDS = 60;
/** Closing a review touches nothing in Logos, so the owner can take their time. */
export const REVIEW_SECONDS = 30 * 60;
export const REVIEW_BUTTON = "Mark as reviewed";

/** What the dialog asks for. A rehearsal's button can never count as approval of a real note. */
export interface DialogKind {
  title: string;
  button: string;
  note: string;
}
const HANDS_OFF = "Logos will come to the front. Do not use the mouse or keyboard until it finishes.";
export const CREATE_DIALOG: DialogKind = { title: "Create a Logos note?", button: "Create note", note: HANDS_OFF };
export const rehearsalDialog = (label: string): DialogKind => ({
  title: `REHEARSAL: ${label}`,
  button: "Rehearse",
  note: `This is a rehearsal. No note will be created. ${HANDS_OFF}`,
});

// macOS's own alert, because it stays above every app. A dialog shown through
// osascript opened behind Logos in the first live rehearsal and expired unseen.
// The details arrive as data on stdin. Return means Cancel.
export const DIALOG_SOURCE = String.raw`
import Foundation

guard let request = try? JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as? [String: String],
      let title = request["title"], let text = request["text"], let button = request["button"], let seconds = Double(request["seconds"] ?? "") else { print("declined"); exit(0) }
func answer(_ failed: Bool, _ response: CFOptionFlags) -> String {
  if failed { return "declined" }
  switch response & 3 {
  case CFOptionFlags(kCFUserNotificationAlternateResponse): return "approved: " + button
  case CFOptionFlags(kCFUserNotificationCancelResponse): return "expired"
  default: return "declined"
  }
}
#if SELFTEST
// The tests' build shows nothing. It only maps a made-up answer.
print(answer(request["failed"] != nil, CFOptionFlags(request["response"] ?? "") ?? 0))
#else
var response: CFOptionFlags = 0
let failed = CFUserNotificationDisplayAlert(
  seconds, CFOptionFlags(kCFUserNotificationCautionAlertLevel), nil, nil, nil,
  title as CFString, text as CFString, "Cancel" as CFString, button as CFString, nil, &response)
print(answer(failed != 0, response))
#endif
`;

const RULE = "\u2500".repeat(12);

/**
 * What the owner sees. The note's text sits alone between two lines, which the
 * text itself cannot contain, so it cannot pass for the tool's own words.
 */
export function dialogText(request: ApprovalRequest, kind: DialogKind): string {
  return [`Notebook: ${request.notebook}`, `Verse: ${request.reference}`, "",
    `Text of the note, ${request.body.length} characters:`, RULE, request.body, RULE, "", kind.note].join("\n");
}

export function readAnswer(output: string, kind: Pick<DialogKind, "button">): Approval {
  const answer = output.trim();
  return answer === `approved: ${kind.button}` ? "approved" : answer === "expired" ? "expired" : "declined";
}

/** Asks the person at this Mac to approve one exact note. Any failure is a refusal. */
export function askOwner(
  request: ApprovalRequest, kind: DialogKind = CREATE_DIALOG, signal?: AbortSignal, show = showDialog,
): Promise<Approval> {
  return show(kind.title, dialogText(request, kind), kind.button, APPROVAL_SECONDS, signal);
}

/** Asks the person at this Mac whether they have dealt with an unclear result. */
export function askReviewed(findings: string): Promise<Approval> {
  return showDialog("Mark this Logos request as reviewed?", findings, REVIEW_BUTTON, REVIEW_SECONDS);
}

async function showDialog(title: string, text: string, button: string, seconds: number, signal?: AbortSignal): Promise<Approval> {
  const program = await buildSwift("approval", DIALOG_SOURCE);
  return new Promise((resolve) => {
    const child = spawn(program, [], { stdio: ["pipe", "pipe", "ignore"], timeout: (seconds + 10) * 1000, signal });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stdin.on("error", () => {});
    child.once("error", () => resolve("declined"));
    child.once("close", (code) => resolve(code === 0 ? readAnswer(output, { button }) : "declined"));
    child.stdin.end(JSON.stringify({ title, text, button, seconds: String(seconds) }));
  });
}
