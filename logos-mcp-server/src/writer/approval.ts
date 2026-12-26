import { spawn } from "child_process";
import { buildSwift } from "./swift-build.js";

/** One change as the owner sees it. `before` and `text` are shown whole. */
export interface ApprovalItem {
  heading: string;
  warning?: string;
  before?: string;
  text?: string;
}
export interface ApprovalRequest {
  title: string;
  /** Who asked. */
  source: string;
  button: string;
  destructive: boolean;
  items: ApprovalItem[];
  note: string;
}
export type Approval = "approved" | "declined" | "expired";

/** Long enough to read a whole study. */
export const APPROVAL_SECONDS = 15 * 60;
export const REVIEW_SECONDS = 30 * 60;
export const REVIEW_BUTTON = "Mark as reviewed";

// A window of our own, because a system alert cannot show a whole study. It
// stays above every app without taking the keyboard, so typing elsewhere cannot
// answer it. The request arrives as data on stdin, and only a click on the
// approving button prints "approved". Headings are bold at the left edge and a
// note's text is always indented, so text cannot pass for one of them.
export const APPROVAL_SOURCE = String.raw`
import AppKit

struct Item: Decodable { let heading: String; let warning: String?; let before: String?; let text: String? }
struct Request: Decodable { let title: String; let source: String; let button: String; let destructive: Bool; let items: [Item]; let note: String; let seconds: Double; let picture: String? }

func answer(_ value: String) -> Never { print(value); exit(0) }
guard let request = try? JSONDecoder().decode(Request.self, from: FileHandle.standardInput.readDataToEndOfFile()) else { answer("declined") }

func style(_ font: NSFont, _ color: NSColor = .labelColor, indent: CGFloat = 0, before: CGFloat = 0) -> [NSAttributedString.Key: Any] {
  let p = NSMutableParagraphStyle()
  p.firstLineHeadIndent = indent; p.headIndent = indent; p.paragraphSpacingBefore = before; p.paragraphSpacing = 3
  return [.font: font, .foregroundColor: color, .paragraphStyle: p]
}
let body = NSMutableAttributedString()
for (index, item) in request.items.enumerated() {
  let number = request.items.count > 1 ? "\(index + 1).  " : ""
  body.append(NSAttributedString(string: number + item.heading + "\n", attributes: style(.boldSystemFont(ofSize: 13), before: index == 0 ? 0 : 14)))
  if let warning = item.warning { body.append(NSAttributedString(string: warning + "\n", attributes: style(.systemFont(ofSize: 12), .systemRed))) }
  if let before = item.before {
    body.append(NSAttributedString(string: "Now:\n", attributes: style(.systemFont(ofSize: 11), .secondaryLabelColor)))
    body.append(NSAttributedString(string: (before.isEmpty ? "(empty)" : before) + "\n", attributes: style(.systemFont(ofSize: 13), .secondaryLabelColor, indent: 24)))
    body.append(NSAttributedString(string: "New:\n", attributes: style(.systemFont(ofSize: 11), .secondaryLabelColor)))
  }
  if let text = item.text { body.append(NSAttributedString(string: text + "\n", attributes: style(.systemFont(ofSize: 13), indent: 24))) }
}

final class Panel: NSPanel {
  override var canBecomeKey: Bool { true }
  override func cancelOperation(_ sender: Any?) { answer("declined") }
}
final class Clicks: NSButton { override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true } }
final class Delegate: NSObject, NSWindowDelegate {
  func windowShouldClose(_ sender: NSWindow) -> Bool { answer("declined") }
  @objc func approve() { answer("approved") }
  @objc func cancel() { answer("declined") }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
if request.picture != nil { app.appearance = NSAppearance(named: .aqua) }
let delegate = Delegate()
let width: CGFloat = 620
let content = NSView(frame: NSRect(x: 0, y: 0, width: width, height: 520))
func label(_ text: String, _ font: NSFont, _ color: NSColor = .labelColor) -> NSTextField {
  let field = NSTextField(wrappingLabelWithString: text)
  field.font = font; field.textColor = color; field.isSelectable = false; field.preferredMaxLayoutWidth = width - 40
  return field
}
let heading = label(request.title, .boldSystemFont(ofSize: 17))
let source = label("Requested by " + request.source, .systemFont(ofSize: 12), .secondaryLabelColor)
let note = label(request.note, .systemFont(ofSize: 12), .secondaryLabelColor)
let textView = NSTextView(frame: NSRect(x: 0, y: 0, width: width - 56, height: 10))
textView.isEditable = false; textView.isRichText = true; textView.drawsBackground = false
textView.isVerticallyResizable = true; textView.autoresizingMask = [.width]
textView.textContainerInset = NSSize(width: 6, height: 8)
textView.textStorage!.setAttributedString(body)
textView.layoutManager!.ensureLayout(for: textView.textContainer!)
let needed = textView.layoutManager!.usedRect(for: textView.textContainer!).height + 24
let scroll = NSScrollView()
scroll.hasVerticalScroller = true; scroll.autohidesScrollers = false; scroll.scrollerStyle = .legacy; scroll.borderType = .lineBorder
scroll.documentView = textView
let approve = Clicks(title: request.button, target: delegate, action: #selector(Delegate.approve))
let cancel = Clicks(title: "Cancel", target: delegate, action: #selector(Delegate.cancel))
cancel.keyEquivalent = "\r"
approve.hasDestructiveAction = request.destructive
// A click meant for whatever was here a moment ago must not approve anything.
approve.isEnabled = request.picture != nil
let height = min(max(needed, 70), (NSScreen.main?.visibleFrame.height ?? 800) * 0.6)
for view in [heading, source, scroll, note, approve, cancel] as [NSView] { view.translatesAutoresizingMaskIntoConstraints = false; content.addSubview(view) }
NSLayoutConstraint.activate([
  content.widthAnchor.constraint(equalToConstant: width),
  heading.topAnchor.constraint(equalTo: content.topAnchor, constant: 18), heading.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 20), heading.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -20),
  source.topAnchor.constraint(equalTo: heading.bottomAnchor, constant: 4), source.leadingAnchor.constraint(equalTo: heading.leadingAnchor), source.trailingAnchor.constraint(equalTo: heading.trailingAnchor),
  scroll.topAnchor.constraint(equalTo: source.bottomAnchor, constant: 12), scroll.leadingAnchor.constraint(equalTo: heading.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: heading.trailingAnchor),
  scroll.heightAnchor.constraint(equalToConstant: height),
  note.topAnchor.constraint(equalTo: scroll.bottomAnchor, constant: 12), note.leadingAnchor.constraint(equalTo: heading.leadingAnchor), note.trailingAnchor.constraint(equalTo: heading.trailingAnchor),
  approve.topAnchor.constraint(equalTo: note.bottomAnchor, constant: 14), approve.trailingAnchor.constraint(equalTo: heading.trailingAnchor), approve.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -18),
  cancel.centerYAnchor.constraint(equalTo: approve.centerYAnchor), cancel.trailingAnchor.constraint(equalTo: approve.leadingAnchor, constant: -10), cancel.widthAnchor.constraint(greaterThanOrEqualToConstant: 90),
])
content.layoutSubtreeIfNeeded()
let panel = Panel(contentRect: NSRect(origin: .zero, size: content.fittingSize), styleMask: [.titled, .closable, .nonactivatingPanel], backing: .buffered, defer: false)
panel.title = "Logos notes"
panel.contentView = content
panel.delegate = delegate
if let picture = request.picture {
  // The tests' build only: draws the window into a file and never shows it.
  #if SELFTEST
  panel.layoutIfNeeded()
  let image = content.bitmapImageRepForCachingDisplay(in: content.bounds)!
  content.cacheDisplay(in: content.bounds, to: image)
  try! image.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: picture))
  answer("drawn: " + textView.string)
  #else
  answer("declined")
  #endif
}
panel.level = .modalPanel
panel.hidesOnDeactivate = false
panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
panel.center()
panel.orderFrontRegardless()
NSSound(named: "Glass")?.play()
DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { approve.isEnabled = true }
DispatchQueue.main.asyncAfter(deadline: .now() + request.seconds) { answer("expired") }
app.run()
`;

/** Asks the person at this Mac. Any failure is a refusal. */
export function askOwner(request: ApprovalRequest, signal?: AbortSignal, seconds = APPROVAL_SECONDS): Promise<Approval> {
  return showWindow(request, seconds, signal);
}

/** Asks the person at this Mac whether they have dealt with an unclear result. */
export function askReviewed(findings: string): Promise<Approval> {
  return showWindow({
    title: "Have you checked this in Logos?", source: "the review command", button: REVIEW_BUTTON, destructive: false,
    items: [{ heading: "What was found", text: findings }], note: "This only allows new requests again. It changes nothing in Logos.",
  }, REVIEW_SECONDS);
}

async function showWindow(request: ApprovalRequest, seconds: number, signal?: AbortSignal): Promise<Approval> {
  const program = await buildSwift("approval", APPROVAL_SOURCE);
  return new Promise((resolve) => {
    const child = spawn(program, [], { stdio: ["pipe", "pipe", "ignore"], timeout: (seconds + 10) * 1000, signal });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stdin.on("error", () => {});
    child.once("error", () => resolve("declined"));
    child.once("close", (code) => resolve(code === 0 ? readAnswer(output) : "declined"));
    child.stdin.end(JSON.stringify({ ...request, seconds }));
  });
}

export function readAnswer(output: string): Approval {
  const answer = output.trim();
  return answer === "approved" || answer === "expired" ? answer : "declined";
}
