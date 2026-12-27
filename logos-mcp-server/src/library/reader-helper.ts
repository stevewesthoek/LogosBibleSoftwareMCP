import { READING_CONTROL, WINDOWS } from "../writer/logos-control.js";

/**
 * Reads one place in one book from the preview in Logos's own Print/Export
 * window. Nothing is printed, saved or copied. It never works in the
 * foreground, and it closes what it opened.
 */
export const READER_SOURCE = String.raw`${READING_CONTROL}${WINDOWS}
// ---- Reading a book ----

/** The buttons that close tabs, from left to right. Logos gives them no name, but their size is their own. */
func closeButtons() -> [AXUIElement] {
  var stack = [mainWindow()], found: [AXUIElement] = []
  while let e = stack.popLast() {
    if Date() > deadline { fail("Logos took too long to answer") }
    let kind = role(e)
    if kind == "AXButton" { if frame(e).size == CGSize(width: 24, height: 16) { found.append(e) } }
    else if !["AXTextArea", "AXOutline", "AXStaticText", "AXImage"].contains(kind) { stack += children(e).reversed() }
  }
  return found
}
let printTitle = "Print/Export"
func printWindow() -> AXUIElement? { windows().first { string($0, "AXTitle") == printTitle } }
func closePrint(_ window: AXUIElement) {
  if let button = attribute(window, "AXCloseButton") { _ = AXUIElementPerformAction(button as! AXUIElement, kAXPressAction as CFString) }
}
func onDesktop(_ window: AXUIElement = mainWindow()) -> Bool {
  let main = frame(window)
  return (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []).contains { w in
    guard w[kCGWindowOwnerPID as String] as? pid_t == logos.processIdentifier, let b = w[kCGWindowBounds as String] else { return false }
    return CGRect(dictionaryRepresentation: b as! CFDictionary) == main
  }
}
/** macOS does not show the windows of another desktop (Space) to other programs. Nothing is done there, and Logos is not fetched. */
func elsewhere() -> Never {
  cleanUp()
  answer(["outcome": "elsewhere", "detail": "Logos has no window on the desktop in use"])
}
func requireWindow() { if windows().isEmpty { elsewhere() } }
/** Everything in the Print/Export window, without the rows of its long list of sections. */
func parts(_ window: AXUIElement) -> [AXUIElement] {
  var stack = [window], found: [AXUIElement] = []
  while let e = stack.popLast() {
    if Date() > deadline { fail("Logos took too long to answer") }
    found.append(e)
    if role(e) != "AXOutline" { stack += children(e).reversed() }
  }
  return found
}
/** The pieces of text in the preview. Unlike the window's own labels, they are disabled. */
func preview(_ window: AXUIElement) -> [String] {
  parts(window).filter { role($0) == "AXStaticText" && attribute($0, "AXEnabled") as? Bool == false }.map { string($0, "AXValue") }
}

/** Command and a key, sent to Logos alone. */
func shortcut(_ key: CGKeyCode) {
  requireFront()
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: down) else { fail("a key could not be sent") }
    event.flags = .maskCommand
    deliver(event)
    pause(0.03)
  }
}

/** Where each tab is, so that a later step can tell which one is new. */
func places(_ tabs: [AXUIElement]) -> [String] {
  // Counted from the window, which the owner may move.
  let main = frame(mainWindow())
  return tabs.map { "\(Int(frame($0).minX - main.minX)),\(Int(frame($0).minY - main.minY))" }
}
/** An empty spot in the bar at the left of the Logos window: the middle of the widest gap between its buttons. */
func emptySpot() -> CGPoint? {
  let main = frame(mainWindow()), x = main.minX + 22
  var stack = [mainWindow()], taken: [CGRect] = []
  while let e = stack.popLast() {
    let f = frame(e)
    if children(e).isEmpty || role(e) == "AXButton" { if f.minX <= x && f.maxX >= x { taken.append(f) } } else { stack += children(e) }
  }
  var from = main.minY + 80, best: (size: CGFloat, y: CGFloat) = (0, 0)
  for f in taken.sorted(by: { $0.minY < $1.minY }) + [CGRect(x: x, y: main.maxY - 20, width: 1, height: 1)] {
    if f.minY - from > best.size { best = (f.minY - from, (f.minY + from) / 2) }
    from = max(from, f.maxY)
  }
  return best.size > 60 ? CGPoint(x: x, y: best.y) : nil
}
func hasFocus() -> Bool { attribute(app, "AXFocusedWindow") != nil }
/**
 * Tells Logos alone that it is active, so that it takes a key. After its window
 * was out of sight that is not enough, and the window needs one click. It never
 * goes to the title bar: that can drag the window along when the owner moves
 * the mouse at that moment.
 */
func takeKeys() {
  let main = frame(mainWindow())
  guard let window = windowAt(CGPoint(x: main.midX, y: main.minY + 5)) else { elsewhere() }
  func tell(_ kind: NSEvent.EventSubtype) {
    let event = NSEvent.otherEvent(with: .appKitDefined, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.id, context: nil, subtype: kind.rawValue, data1: 0, data2: 0)
    event?.cgEvent?.postToPid(logos.processIdentifier)
    pause(0.25)
  }
  letGo = { letGo = {}; if !inFront() { tell(.applicationDeactivated) } }
  keyWindow = window.id
  tell(.applicationActivated)
  if hasFocus() { return }
  guard let spot = emptySpot(), let there = windowAt(spot), there.id == window.id else { fail("the Logos window does not take keys") }
  requireFront()
  send(.leftMouseDown, spot, to: window); pause(0.03)
  send(.leftMouseUp, spot, to: window)
  guard wait(2, { hasFocus() ? true : nil }) != nil else { fail("the Logos window does not take keys") }
}
func pressed(_ e: AXUIElement) -> Bool { AXUIElementPerformAction(e, kAXPressAction as CFString) == .success }

switch command {
case "open":
  let link = value("link")
  guard background, link.range(of: "^logosres:[^;]+", options: .regularExpression) != nil, let url = URL(string: link), let bundle = logos.bundleURL else { fail("the link is not one to a book") }
  requireWindow()
  let main = mainWindow()
  let away = logos.isHidden ? "hidden" : attribute(main, "AXMinimized") as? Bool == true ? "minimized" : ""
  if printWindow() != nil { fail("the Print/Export window is already open") }
  if away.isEmpty && !onDesktop() { elsewhere() }
  requireFront()
  if away == "minimized" {
    // The link would bring the window back on its own desktop. If that is another one, it is put away again and no link is sent.
    cleanUp = { if !inFront() { _ = AXUIElementSetAttributeValue(main, "AXMinimized" as CFString, kCFBooleanTrue) } }
    _ = AXUIElementSetAttributeValue(main, "AXMinimized" as CFString, kCFBooleanFalse)
    if wait(2, { onDesktop(main) ? true : nil }) == nil { elsewhere() }
  }
  let tabs = places(closeButtons()).joined(separator: ";")
  let configuration = NSWorkspace.OpenConfiguration()
  configuration.activates = false
  configuration.addsToRecentItems = false
  requireFront()
  // The link is lost when this program ends before macOS has passed it on.
  let passed = DispatchSemaphore(value: 0)
  var refused = true
  NSWorkspace.shared.open([url], withApplicationAt: bundle, configuration: configuration) { app, _ in refused = app == nil; passed.signal() }
  guard passed.wait(timeout: .now() + 10) == .success, !refused else { fail("macOS did not pass the link on to Logos") }
  answer(["outcome": "done", "detail": "", "tabs": tabs, "away": away])

// Whether the link has opened a new tab, and where. A book that is already open keeps its own. This only looks.
case "tab":
  requireWindow()
  let before = value("tabs").split(separator: ";").map(String.init), now = places(closeButtons())
  let new = now.filter { !before.contains($0) }
  answer(["outcome": "done", "detail": "", "added": now.count - before.count, "mine": now.count == before.count + 1 && new.count == 1 ? new[0] : "", "ownerThere": inFront()])

case "read":
  guard background else { fail("a book is only read in the background") }
  requireWindow()
  guard wait(3, { onDesktop() ? true : nil }) != nil else { elsewhere() }
  if printWindow() != nil { fail("the Print/Export window is already open") }
  takeKeys()
  cleanUp = { if let window = printWindow() { closePrint(window); pause(0.25) } }
  shortcut(35)
  guard let window = wait(6, printWindow) else { fail("Logos did not open its Print/Export window") }
  // The preview fills in parts. It is complete when three looks agree.
  var lines: [String] = [], same = 0
  let until = Date().addingTimeInterval(15)
  while Date() < until && same < 2 {
    pause(0.25)
    requireFront()
    let now = preview(window)
    same = now == lines && !now.isEmpty ? same + 1 : 0
    lines = now
  }
  let all = parts(window)
  let place = all.first { role($0) == "AXTextField" }.map { string($0, "AXValue") } ?? ""
  let pages = all.lazy.map { string($0, "AXValue") }.first { $0.range(of: "^[0-9]+ of [0-9]+$", options: .regularExpression) != nil } ?? ""
  if same < 2 { fail(lines.isEmpty ? "Logos shows no text to export for this place" : "the text kept changing") }
  closePrint(window)
  guard wait(3, { printWindow() == nil ? true : nil }) != nil else { fail("the Print/Export window did not close") }
  answer(["outcome": "done", "detail": "", "place": place, "pages": pages, "lines": lines])

// Leaves Logos as it was: without the tab that was opened, and out of sight if it was.
case "close":
  requireWindow()
  let before = value("tabs").split(separator: ";").map(String.init), away = value("away"), mine = input["mine"] ?? ""
  if mine.isEmpty, let window = printWindow() { closePrint(window); pause(0.25) }
  let tabs = closeButtons()
  // Once the owner has been in Logos, only the tab at exactly the remembered place is closed. Until then, it is the one that was not there before.
  let added = zip(tabs, places(tabs)).filter { mine.isEmpty ? !before.contains($0.1) : $0.1 == mine }.map { $0.0 }
  if mine.isEmpty ? tabs.count > before.count : !added.isEmpty {
    guard tabs.count == before.count + 1, added.count == 1, pressed(added[0]) else { fail("the opened tab could not be told from the others") }
    guard wait(3, { closeButtons().count == before.count ? true : nil }) != nil else { fail("the opened tab did not close") }
  } else if tabs.count > before.count { fail("the opened tab could not be told from the others") }
  requireFront()
  if away == "hidden" { _ = logos.hide() }
  if away == "minimized" { _ = AXUIElementSetAttributeValue(mainWindow(), "AXMinimized" as CFString, kCFBooleanTrue) }
  answer(["outcome": "done", "detail": ""])

// Returns a tab of the owner's to where it was.
case "back":
  requireWindow()
  takeKeys()
  shortcut(33)
  answer(["outcome": "done", "detail": ""])

default:
  fail("unknown command")
}
`;
