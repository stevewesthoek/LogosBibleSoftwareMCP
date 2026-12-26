import { spawn } from "child_process";
import { buildSwift } from "./swift-build.js";
import { Stop, type AppStatus, type Mode, type NotesUi, type StepReply } from "./types.js";

/**
 * Drives the Notes tool of Logos through its own menus and buttons. One run
 * makes at most one change, never repeats it, and answers with one line.
 *
 * Every target is opened by ID with Logos's own link, and then read back: the
 * panel must show that notebook and that note before anything is clicked.
 * Logos only describes its active panel to other programs, so what is read is
 * always what would be clicked.
 *
 * `changed` is set right before the click that can change something. Until
 * then every problem means `not_done`, afterwards it means `unknown`.
 */
export const HELPER_SOURCE = String.raw`
import AppKit
import ApplicationServices

let bundleId = "com.logos.desktop.logos"
var changed = false
var cleanUp: () -> Void = {}
var deadline = Date().addingTimeInterval(50)

var letGo: () -> Void = {}
func answer(_ value: [String: Any]) -> Never {
  letGo()
  let data = try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
  FileHandle.standardOutput.write(data + Data([10]))
  exit(0)
}
var problem: String?
/** The owner is using Logos, so it is left alone. */
var inUse = false
func fail(_ detail: String) -> Never {
  // Cleaning up can fail as well. The first problem is the one to report.
  let first = problem == nil
  problem = problem ?? detail
  // After a possible change the screen stays as it is, for the owner to see.
  if first && !changed { cleanUp() }
  answer(["outcome": changed ? "unknown" : inUse ? "in_use" : "not_done", "detail": problem!])
}

guard let input = try? JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as? [String: String],
      let command = input["command"] else { fail("the request could not be read") }
deadline += Double(input["text"]?.utf16.count ?? 0) * 0.015
func value(_ key: String) -> String {
  guard let v = input[key] else { fail("the request has no \(key)") }
  return v
}
func identifier(_ key: String) -> String {
  let v = value(key)
  guard v.range(of: "^[0-9a-f]{32}$", options: .regularExpression) != nil else { fail("the \(key) is not a Logos ID") }
  return v
}

func attribute(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
  var v: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}
func string(_ e: AXUIElement, _ name: String) -> String { attribute(e, name) as? String ?? "" }
func children(_ e: AXUIElement) -> [AXUIElement] { attribute(e, "AXChildren") as? [AXUIElement] ?? [] }
func role(_ e: AXUIElement) -> String { string(e, "AXRole") }
func label(_ e: AXUIElement) -> String { ["AXTitle", "AXDescription", "AXValue", "AXHelp"].lazy.map { string(e, $0) }.first { !$0.isEmpty } ?? "" }
func frame(_ e: AXUIElement) -> CGRect {
  var p = CGPoint.zero, s = CGSize.zero
  if let v = attribute(e, "AXPosition") { AXValueGetValue(v as! AXValue, .cgPoint, &p) }
  if let v = attribute(e, "AXSize") { AXValueGetValue(v as! AXValue, .cgSize, &s) }
  return CGRect(origin: p, size: s)
}
/** Everything inside an element, in reading order. */
func inside(_ root: AXUIElement) -> [AXUIElement] {
  var stack = [root], found: [AXUIElement] = []
  while let e = stack.popLast() {
    if Date() > deadline { fail("Logos took too long to answer") }
    found.append(e)
    stack += children(e).reversed()
  }
  return found
}
func pause(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }
func wait<T>(_ seconds: Double, _ find: () -> T?) -> T? {
  let until = Date().addingTimeInterval(seconds)
  while true {
    if let found = find() { return found }
    if Date() > until || Date() > deadline { return nil }
    pause(0.15)
  }
}

let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
if command == "status" {
  let app = running.count == 1 ? running[0] : nil
  var version = ""
  if let url = app?.bundleURL, let info = NSDictionary(contentsOf: url.appendingPathComponent("Contents/Info.plist")) {
    version = info["CFBundleShortVersionString"] as? String ?? ""
  }
  answer(["running": app != nil, "pid": Int(app?.processIdentifier ?? 0), "version": version, "trusted": AXIsProcessTrusted(),
          "frontApp": NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""])
}
if command == "restore" {
  let app = NSRunningApplication.runningApplications(withBundleIdentifier: value("bundleId")).first
  answer(["outcome": app?.activate() == true ? "done" : "not_done", "detail": ""])
}

guard running.count == 1 else { fail("Logos is not running once") }
guard AXIsProcessTrusted() else { fail("Accessibility access is missing") }
let logos = running[0]
let app = AXUIElementCreateApplication(logos.processIdentifier)
AXUIElementSetMessagingTimeout(app, 3)
guard let mode = input["mode"], ["background", "foreground"].contains(mode) else { fail("the request has no mode") }
/** Leaves the owner's pointer, keyboard, clipboard and front app alone. */
let background = mode == "background"
func inFront() -> Bool {
  if !background { return attribute(app, "AXFrontmost") as? Bool ?? false }
  // Logos is told that it is active, so only macOS can say who really is. Both
  // answers are asked for, because either can be missing or a moment old.
  RunLoop.current.run(mode: .default, before: Date())
  if NSWorkspace.shared.frontmostApplication?.processIdentifier == logos.processIdentifier { return true }
  var focused: CFTypeRef?, pid: pid_t = 0
  guard AXUIElementCopyAttributeValue(AXUIElementCreateSystemWide(), "AXFocusedApplication" as CFString, &focused) == .success, let focused else { return false }
  return AXUIElementGetPid(focused as! AXUIElement, &pid) == .success && pid == logos.processIdentifier
}
if command == "activate" {
  if background { fail("Logos is not brought to the front in this mode") }
  // After a long rest Logos can need a while to answer. Asking again is harmless.
  for _ in 0..<4 where !inFront() {
    _ = logos.activate()
    if wait(3, { inFront() ? true : nil }) == nil { _ = AXUIElementSetAttributeValue(app, "AXFrontmost" as CFString, kCFBooleanTrue) }
    _ = wait(1, { inFront() ? true : nil })
  }
  if !inFront() { fail("Logos did not come to the front") }
  answer(["outcome": "done", "detail": ""])
}
/** Whether Logos may be operated now: in front in one mode, and left alone by the owner in the other. */
func mayAct() -> Bool { inFront() != background }
func requireFront() {
  if mayAct() { return }
  // Once something may have changed, finishing is safer than stopping halfway. The database decides.
  if background && changed { return }
  inUse = background
  fail(background ? "Logos is being used" : "another app came to the front")
}
requireFront()

let pointerBefore = CGEvent(source: nil)?.location
func restorePointer() { if !background, let p = pointerBefore { CGWarpMouseCursorPosition(p) } }
func post(_ type: CGEventType, _ point: CGPoint) {
  guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left) else { fail("the pointer could not be used") }
  if type != .mouseMoved { event.setIntegerValueField(.mouseEventClickState, value: 1) }
  event.post(tap: .cghidEventTap)
}
/** Whether Logos itself is what a click at this point would reach. */
func reachable(_ point: CGPoint) -> Bool {
  var hit: AXUIElement?, owner: pid_t = 0
  guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit) == .success, let hit else { return false }
  return AXUIElementGetPid(hit, &owner) == .success && owner == logos.processIdentifier
}
typealias SetWindowLocation = @convention(c) (CGEvent, CGPoint) -> Void
/** Fills in where in its window an event happens. Without it, a window ignores an event sent to its app alone. */
let setWindowLocation = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGEventSetWindowLocation").map { unsafeBitCast($0, to: SetWindowLocation.self) }
/** The Logos window that handles a click here: an open menu, or else the main window. */
func windowAt(_ point: CGPoint) -> (id: Int, frame: CGRect)? {
  let main = frame(mainWindow())
  let listed = (CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] ?? []).compactMap { w -> (id: Int, frame: CGRect)? in
    guard w[kCGWindowOwnerPID as String] as? pid_t == logos.processIdentifier, w[kCGWindowIsOnscreen as String] as? Bool == true,
          let id = w[kCGWindowNumber as String] as? Int, let b = w[kCGWindowBounds as String], let f = CGRect(dictionaryRepresentation: b as! CFDictionary) else { return nil }
    return (id, f)
  }
  let menus = windows().filter { string($0, "AXSubrole") != "AXStandardWindow" }.map(frame).filter { $0.width < 600 && $0.contains(point) }
  return listed.first { menus.contains($0.frame) } ?? listed.first { $0.frame == main && main.contains(point) }
}
/** Sends a pointer event to Logos alone. The owner's pointer does not move. */
func send(_ type: CGEventType, _ point: CGPoint, to window: (id: Int, frame: CGRect)) {
  guard let setWindowLocation, let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left) else { fail("this macOS does not support working in the background") }
  // A window behind another app only accepts a click made with Command.
  event.flags = .maskCommand
  if type != .mouseMoved { event.setIntegerValueField(.mouseEventClickState, value: 1) }
  address(event, point, to: window)
}
func address(_ event: CGEvent, _ point: CGPoint, to window: (id: Int, frame: CGRect)) {
  for field in [CGEventField(rawValue: 51)!, .mouseEventWindowUnderMousePointer, .mouseEventWindowUnderMousePointerThatCanHandleThisEvent] { event.setIntegerValueField(field, value: Int64(window.id)) }
  setWindowLocation?(event, CGPoint(x: point.x - window.frame.minX, y: point.y - window.frame.minY))
  event.postToPid(logos.processIdentifier)
}
/**
 * Tells Logos, and nobody else, that its window is the active one. Its panels
 * only take the cursor and keys then. The front app and its keyboard stay the owner's.
 */
func tellActive(_ active: Bool) {
  guard let window = windowAt(CGPoint(x: frame(mainWindow()).midX, y: frame(mainWindow()).minY + 5)) else { fail("the Logos window is not on the desktop in use. It can stay behind other windows") }
  let event = NSEvent.otherEvent(with: .appKitDefined, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.id, context: nil,
                                 subtype: (active ? NSEvent.EventSubtype.applicationActivated : .applicationDeactivated).rawValue, data1: 0, data2: 0)
  guard let sent = event?.cgEvent else { fail("this macOS does not support working in the background") }
  sent.postToPid(logos.processIdentifier)
  pause(0.2)
  if !active { return }
  keyWindow = window.id
  // The first click only makes the window take keys, so it goes to the empty title bar.
  let title = CGPoint(x: window.frame.midX, y: window.frame.minY + 8)
  send(.leftMouseDown, title, to: window); pause(0.06)
  send(.leftMouseUp, title, to: window); pause(0.3)
}
/** Sends a key to Logos alone. In the background it must name the window. */
var keyWindow: Int?
func deliver(_ event: CGEvent) {
  if background, let keyWindow {
    for field in [CGEventField(rawValue: 51)!, .mouseEventWindowUnderMousePointer, .mouseEventWindowUnderMousePointerThatCanHandleThisEvent] { event.setIntegerValueField(field, value: Int64(keyWindow)) }
  }
  event.postToPid(logos.processIdentifier)
}
func click(_ point: CGPoint, _ what: String, stillThere: () -> Bool = { true }, changes: Bool = false) {
  requireFront()
  if background {
    guard let window = windowAt(point) else { fail("\(what) is not in a visible Logos window") }
    send(.mouseMoved, point, to: window); pause(0.15)
    guard stillThere() else { fail("\(what) moved") }
    requireFront()
    if changes { changed = true }
    send(.leftMouseDown, point, to: window); pause(0.06)
    send(.leftMouseUp, point, to: window); pause(0.2)
    return
  }
  post(.mouseMoved, CGPoint(x: point.x - 5, y: point.y - 2)); pause(0.15)
  post(.mouseMoved, point); pause(0.3)
  guard stillThere() else { fail("\(what) moved") }
  guard reachable(point) else { fail("\(what) is covered") }
  if let now = CGEvent(source: nil)?.location, abs(now.x - point.x) > 2 || abs(now.y - point.y) > 2 { fail("the pointer was moved by someone else") }
  requireFront()
  if changes { changed = true }
  post(.leftMouseDown, point); pause(0.1)
  post(.leftMouseUp, point); pause(0.2)
}
func click(_ e: AXUIElement, _ what: String, changes: Bool = false) {
  let f = frame(e)
  guard f.width > 0, f.height > 0 else { fail("\(what) is not visible") }
  click(CGPoint(x: f.midX, y: f.midY), what, stillThere: { frame(e) == f }, changes: changes)
}
func press(_ key: CGKeyCode, changes: Bool = false) {
  requireFront()
  if changes { changed = true }
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: down) else { fail("a key could not be pressed") }
    event.flags = []
    deliver(event)
    pause(0.03)
  }
}
func type(_ text: String) {
  requireFront()
  for unit in text.utf16 {
    var c = unit
    for down in [true, false] {
      guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down) else { fail("a key could not be pressed") }
      event.flags = []
      event.keyboardSetUnicodeString(stringLength: 1, unicodeString: &c)
      deliver(event)
    }
    pause(0.02)
  }
}
func menuItem(_ title: String) -> AXUIElement {
  guard let bar = attribute(app, "AXMenuBar") else { fail("Logos has no menu bar") }
  let edit = children(bar as! AXUIElement).filter { string($0, "AXTitle") == "Edit" }
  let items = edit.flatMap { children($0) }.flatMap { children($0) }.filter { string($0, "AXTitle") == title }
  guard items.count == 1, attribute(items[0], "AXEnabled") as? Bool == true else { fail("Edit > \(title) is not available") }
  return items[0]
}
func choose(_ title: String, changes: Bool = false) {
  let item = menuItem(title)
  requireFront()
  if changes { changed = true }
  guard AXUIElementPerformAction(item, kAXPressAction as CFString) == .success else { fail("Edit > \(title) could not be chosen") }
}
func focused() -> AXUIElement? { attribute(app, "AXFocusedUIElement").map { $0 as! AXUIElement } }
func isInside(_ e: AXUIElement, _ outer: AXUIElement) -> Bool {
  var current: AXUIElement? = e
  while let c = current {
    if CFEqual(c, outer) { return true }
    current = attribute(c, "AXParent").map { $0 as! AXUIElement }
  }
  return false
}

/** The pieces a line is typed in. Logos rewrites a quote or list mark that ends a piece, so pieces end between letters where they can. */
func pieces(_ line: String) -> [String] {
  var found: [String] = [], part = "", size = 0, safe: String.Index?
  for character in line {
    let units = String(character).utf16.count
    if size + units > 16, !part.isEmpty {
      let cut = safe ?? part.endIndex
      found.append(String(part[..<cut]))
      part = String(part[cut...])
      size = part.utf16.count
      safe = nil
    }
    if character.isLetter, part.last?.isLetter == true { safe = part.endIndex }
    part.append(character)
    size += units
  }
  return part.isEmpty ? found : found + [part]
}
/**
 * Types text straight into Logos. The clipboard is not used. Every piece is
 * sent only while the cursor is still where it should be and the owner is not
 * in Logos, so nothing can end up in another note.
 */
func enterKeys(_ text: String, changes: Bool, at place: () -> Bool, until arrived: () -> Bool) -> Bool {
  func check() {
    if inFront() { fail("Logos was used while the text was being entered") }
    if !place() { fail("the cursor moved while the text was being entered") }
  }
  func send(_ piece: String) {
    let units = Array(piece.utf16)
    for down in [true, false] {
      guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down) else { fail("a key could not be pressed") }
      event.flags = []
      event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
      deliver(event)
    }
    pause(0.012)
  }
  check()
  if changes { changed = true }
  for (index, line) in text.components(separatedBy: "\n").enumerated() {
    if index > 0 { check(); press(36) }
    for piece in pieces(line) {
      check()
      if piece.last!.isLetter { send(piece); continue }
      // A letter after it keeps the last character as it is, and is taken away again.
      send(piece + "x")
      press(51)
    }
  }
  return wait(15, { arrived() ? true : nil }) != nil
}
/** Puts text where the cursor is. */
func enter(_ text: String, changes: Bool, at place: () -> Bool, until arrived: () -> Bool) -> Bool {
  background ? enterKeys(text, changes: changes, at: place, until: arrived) : paste(text, changes: changes, until: arrived)
}

/** Pastes plain text, and gives the clipboard back afterwards. */
func paste(_ text: String, changes: Bool, until arrived: () -> Bool) -> Bool {
  let board = NSPasteboard.general
  let saved = (board.pasteboardItems ?? []).map { item -> NSPasteboardItem in
    let copy = NSPasteboardItem()
    for t in item.types { if let d = item.data(forType: t) { copy.setData(d, forType: t) } }
    return copy
  }
  board.clearContents()
  let item = NSPasteboardItem()
  item.setString(text, forType: .string)
  // Asks clipboard managers not to keep it.
  item.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.TransientType"))
  item.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType"))
  board.writeObjects([item])
  let mine = board.changeCount
  let restore = {
    guard board.changeCount == mine else { return }
    board.clearContents()
    if !saved.isEmpty { board.writeObjects(saved) }
  }
  let earlier = cleanUp
  cleanUp = { restore(); earlier() }
  let paste = menuItem("Paste")
  guard board.changeCount == mine else { fail("the clipboard changed") }
  requireFront()
  if changes { changed = true }
  let sent = AXUIElementPerformAction(paste, kAXPressAction as CFString) == .success
  let ok = sent && wait(10, { arrived() ? true : nil }) != nil
  pause(0.2)
  restore()
  cleanUp = earlier
  return ok
}

// ---- The Notes panel ----

func windows() -> [AXUIElement] { attribute(app, "AXWindows") as? [AXUIElement] ?? [] }
func mainWindow() -> AXUIElement {
  let main = windows().filter { string($0, "AXSubrole") == "AXStandardWindow" }
  guard let largest = main.max(by: { frame($0).width * frame($0).height < frame($1).width * frame($1).height }) else { fail("Logos has no open window") }
  return largest
}
/** The active Notes panel. Logos does not describe the others. */
func activePanel() -> AXUIElement? {
  let found = windows().flatMap(inside).filter { role($0) == "AXGroup" && (string($0, "AXTitle") == "Notes Tool" || string($0, "AXDescription") == "Notes Tool") && !children($0).isEmpty }
  return found.count == 1 ? found[0] : nil
}
/** The panels that Logos does not describe now. */
func panelAreas() -> [AXUIElement] { inside(mainWindow()).filter { role($0) == "AXTextArea" && frame($0).width > 100 } }
func newNoteButtons() -> [AXUIElement] { inside(mainWindow()).filter { role($0) == "AXButton" && string($0, "AXDescription") == "New note" } }
func closeButtons() -> [AXUIElement] { inside(mainWindow()).filter { role($0) == "AXButton" && frame($0).size == CGSize(width: 24, height: 16) } }
/** Letters and digits only: how text is laid out on screen does not matter for recognising it. */
func letters(_ text: String) -> String { String(String.UnicodeScalarView(text.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) })) }
func visible(_ text: String) -> String { text.filter { !$0.isWhitespace } }
func normal(_ text: String) -> String { text.replacingOccurrences(of: "\u{2013}", with: "-").replacingOccurrences(of: "\u{a0}", with: " ").trimmingCharacters(in: .whitespaces) }
func shows(_ panel: AXUIElement, notebook title: String) -> Bool {
  inside(panel).filter { role($0) == "AXStaticText" && normal(string($0, "AXValue")) == normal("Notebook: \(title)") }.count == 1
}

/** Everything in the active panel now. Logos replaces its elements while it loads, so none are kept. */
func inPanel() -> [AXUIElement] { activePanel().map(inside) ?? [] }

struct Editor {
  let elements: [AXUIElement]
  let notebook: AXUIElement
  let menu: AXUIElement
  /** The note's own text, with everything around it left out. */
  var body: AXUIElement? {
    // The text area follows the anchors and is the last group that can take the cursor and has content.
    guard let clear = elements.lastIndex(where: { role($0) == "AXButton" && label($0) == "Clear formatting" }) else { return nil }
    let last = elements.lastIndex { role($0) == "AXButton" && label($0) == "Add label" } ?? elements.count
    return elements[clear..<last].first { e in
      guard role(e) == "AXGroup", frame(e).width > 100 else { return false }
      var settable: DarwinBoolean = false
      return AXUIElementIsAttributeSettable(e, "AXFocused" as CFString, &settable) == .success && settable.boolValue
    }
  }
  /** Also compares punctuation. Only for telling two texts with the same letters apart. */
  func showsExactly(_ text: String, in body: AXUIElement) -> Bool { visible(self.text(body)) == visible(text) }
  func shows(_ text: String, in body: AXUIElement) -> Bool {
    let found = letters(self.text(body))
    // Logos shows a hint in a blank note.
    return found == letters(text) || (text.isEmpty && found == "Takeanote")
  }
  private func text(_ body: AXUIElement) -> String {
    var found = ""
    func read(_ e: AXUIElement) {
      if role(e) == "AXListMarker" { return }
      if role(e) == "AXStaticText" { found += string(e, "AXValue") + "\n"; return }
      children(e).forEach(read)
    }
    read(body)
    return found
  }
}
/** The open note in the active panel. */
func editor() -> Editor? {
  guard let panel = activePanel() else { return nil }
  let all = inside(panel)
  guard let split = all.lastIndex(where: { role($0) == "AXSplitter" }) else { return nil }
  let right = Array(all[(split + 1)...])
  let sets = right.indices.filter { role(right[$0]) == "AXButton" && label(right[$0]) == "Set Notebook" }
  guard sets.count == 1, let font = right.firstIndex(where: { role($0) == "AXPopUpButton" && string($0, "AXDescription") == "Font" || string($0, "AXHelp") == "Font" }), font > sets[0] else { return nil }
  let named = right[..<sets[0]].last { role($0) == "AXButton" }
  let plain = right[(sets[0] + 1)..<font].filter { role($0) == "AXButton" && frame($0).width == 24 }
  guard let named, plain.count == 3 else { return nil }
  return Editor(elements: right, notebook: named, menu: plain[2])
}

var opened: AXUIElement?
/** Closes the panel this run opened. A panel of the owner's stays open. */
func closeOpened() {
  guard let tab = opened, mayAct() else { return }
  _ = AXUIElementPerformAction(tab, kAXPressAction as CFString)
  opened = nil
}

/** Opens a notebook, and a note in it, by ID, and returns the panel that shows them. */
func open(notebook: (id: String, title: String), note: String? = nil) -> AXUIElement {
  requireFront()
  let tabs = closeButtons()
  var link = "logos4:NotesTool;SelectedNotebookId=\(notebook.id);"
  if let note { link += "EditNoteId=\(note);" }
  link += "IsSidebarExpanded=true;IsTrashExpanded=false;IsEditorFullSize=false;ShowFullAnchorText=true;Sort=placement;ViewMode=full"
  let configuration = NSWorkspace.OpenConfiguration()
  configuration.activates = !background
  configuration.addsToRecentItems = false
  guard let url = URL(string: link), let bundle = logos.bundleURL else { fail("the link could not be made") }
  NSWorkspace.shared.open([url], withApplicationAt: bundle, configuration: configuration)
  cleanUp = {
    restorePointer()
    guard mayAct() else { return }
    press(53); pause(0.2); closeOpened()
  }
  func right() -> AXUIElement? {
    guard let panel = activePanel() else { return nil }
    return shows(panel, notebook: notebook.title) ? panel : nil
  }
  func findOpened() {
    let added = closeButtons().filter { b in !tabs.contains { CFEqual($0, b) } }
    if added.count == 1 { opened = added[0] }
  }
  pause(0.5)
  _ = wait(2) { () -> Bool? in findOpened(); return opened != nil ? true : nil }
  if background {
    letGo = { letGo = {}; if !inFront() { tellActive(false) } }
    tellActive(true)
  }
  var panel = opened != nil && !background ? wait(6, right) : nil
  // In the background a panel can be given the focus without a click.
  for _ in 0..<3 where background && panel == nil {
    panel = wait(1, right)
    for area in panelAreas() where panel == nil {
      _ = AXUIElementSetAttributeValue(area, "AXFocused" as CFString, kCFBooleanTrue)
      panel = wait(1, right)
    }
  }
  if opened == nil && !background {
    // Logos showed the notebook in a panel that was already open. A click in
    // its empty header makes that the active one. Its description can be
    // frozen, and then it does not report that it took the focus either.
    for button in newNoteButtons() where panel == nil {
      let f = frame(button)
      click(CGPoint(x: f.minX - 60, y: f.maxY + 25), "the Notes panel")
      panel = wait(1.5) { () -> AXUIElement? in
        guard let p = right(), let f = focused(), CFEqual(f, p) else { return nil }
        return p
      }
    }
    findOpened()
  }
  guard let panel else { fail("Logos did not show \"\(notebook.title)\". If a Notes panel is open, close it and try again") }
  return panel
}
func notebookTarget() -> (id: String, title: String) { (identifier("notebookId"), value("notebook")) }

/** Opens the note, and makes sure that it is the one shown. */
func openNote() -> (editor: Editor, body: AXUIElement) {
  let notebook = notebookTarget(), wanted = value("current")
  _ = open(notebook: notebook, note: identifier("noteId"))
  let found = wait(6) { () -> (Editor, AXUIElement)? in
    guard let e = editor(), normal(label(e.notebook)) == normal(notebook.title), let body = e.body, e.shows(wanted, in: body) else { return nil }
    return (e, body)
  }
  guard let found else { fail("Logos did not show the note with the expected text") }
  return found
}
/** Opens the menu of the open note and returns one of its items. */
func noteMenu(_ e: Editor, _ item: String) -> AXUIElement {
  click(e.menu, "the note's menu")
  let items = wait(3) { () -> [AXUIElement]? in
    guard let panel = activePanel() else { return nil }
    let buttons = inside(panel).filter { role($0) == "AXButton" }
    // While a menu is open, Logos describes nothing else.
    return buttons.contains { label($0) == "Close this note" } && !buttons.contains { label($0) == "Set Notebook" } ? buttons.filter { label($0) == item } : nil
  }
  guard let items, items.count == 1 else { fail("the note's menu has no \(item)") }
  return items[0]
}
func matches(_ row: String, _ title: String) -> Bool {
  let row = normal(row), title = normal(title)
  return row.hasPrefix(title + " ") && row.dropFirst(title.count).range(of: "^ [0-9][0-9.,]* notes?$", options: .regularExpression) != nil
}
/** The notebook list of the panel, with the heading's buttons. */
func notebookList() -> [AXUIElement] {
  guard let tab = wait(5, { () -> [AXUIElement]? in
    let found = inPanel().filter { role($0) == "AXButton" && label($0) == "Notebooks" }
    return found.count == 1 && frame(found[0]).width > 0 ? found : nil
  }) else { fail("the Notebooks button was not found") }
  func heading() -> AXUIElement? { inPanel().first { role($0) == "AXStaticText" && string($0, "AXValue") == "Notebooks" && !isInside($0, tab[0]) } }
  if heading() == nil { click(tab[0], "the Notebooks button") }
  guard let heading = wait(3, heading) else { fail("the notebook list did not open") }
  let y = frame(heading).midY, x = frame(heading).minX
  return inPanel().filter { role($0) == "AXButton" && label($0).isEmpty && frame($0).width == 24 && abs(frame($0).midY - y) < 14 && frame($0).minX > x && frame($0).minX < x + 400 }
}
/** Opens the menu of the selected notebook and returns one of its items. */
func notebookMenu(_ title: String, _ item: String) -> AXUIElement {
  _ = notebookList()
  func more() -> AXUIElement? {
    let buttons = inPanel().filter { role($0) == "AXButton" }
    let rows = buttons.filter { matches(label($0), title) }
    guard rows.count == 1 else { return nil }
    let row = frame(rows[0])
    let found = buttons.filter { label($0).isEmpty && frame($0).width == 24 && frame($0).midY > row.minY && frame($0).midY < row.maxY }
    return found.count == 1 ? found[0] : nil
  }
  guard let first = wait(3, more) else { fail("the notebook was not found exactly once in the list") }
  guard let area = activePanel().map(frame) else { fail("the Notes panel closed") }
  let trash = inPanel().first { role($0) == "AXButton" && label($0) == "Trash" }.map { frame($0).minY } ?? area.maxY
  var button = first
  for _ in 0..<40 where frame(button).maxY > trash || frame(button).minY < area.minY + 110 {
    requireFront()
    let down = frame(button).maxY > trash
    let over = CGPoint(x: frame(button).midX - 60, y: (area.minY + 110 + trash) / 2)
    let turn = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: down ? -80 : 80, wheel2: 0, wheel3: 0)
    if background {
      guard let window = windowAt(over) else { fail("the notebook list is not in a visible Logos window") }
      turn?.location = over
      if let turn { address(turn, over, to: window) }
    } else {
      post(.mouseMoved, over)
      turn?.post(tap: .cghidEventTap)
    }
    pause(0.15)
    guard let again = more() else { fail("the notebook list changed") }
    button = again
  }
  guard frame(button).maxY <= trash, frame(button).minY >= area.minY + 110 else { fail("the notebook is outside the visible list") }
  click(button, "the notebook's menu")
  let items = wait(3) { () -> [AXUIElement]? in
    guard let panel = activePanel() else { return nil }
    let buttons = inside(panel).filter { role($0) == "AXButton" }
    return buttons.map(label) == ["Rename", "Share", "Delete"] ? buttons.filter { label($0) == item } : nil
  }
  guard let items, items.count == 1 else { fail("the notebook's menu is not as expected") }
  return items[0]
}
/** Puts a title in the field that is being edited, and confirms it. */
func enterTitle(from current: String?, _ title: String) {
  func field() -> AXUIElement? {
    guard let f = focused(), role(f) == "AXTextField" else { return nil }
    return current == nil || normal(string(f, "AXValue")) == normal(current!) ? f : nil
  }
  guard let f = wait(3, field) else { fail("the title could not be edited") }
  choose("Select All")
  pause(0.2)
  // Leaving the field can also save what is in it.
  guard enter(title, changes: true, at: { focused().map { CFEqual($0, f) } ?? false }, until: { string(f, "AXValue") == title }), let now = focused(), CFEqual(now, f) else { fail("the title was not entered exactly") }
  press(36, changes: true)
  guard wait(4, { () -> Bool? in
    guard let panel = activePanel() else { return nil }
    let all = inside(panel)
    return !all.contains { role($0) == "AXTextField" } && all.contains { role($0) == "AXButton" && matches(label($0), title) } ? true : nil
  }) != nil else { fail("Logos did not show the new title") }
}
func waitUntilSaved() {
  _ = wait(5) { () -> Bool? in
    guard let e = editor() else { return true }
    return e.elements.contains { role($0) == "AXGroup" && ["All changes saved", "Last saved"].contains(where: label($0).hasPrefix) } ? true : nil
  }
  pause(0.5)
}
func finish() -> Never {
  restorePointer()
  // Closing a panel too early loses what Logos has not saved yet, so the
  // caller asks for it once the change is in the database.
  let place = opened.map { "\(Int(frame($0).minX)),\(Int(frame($0).minY)),\(closeButtons().count)" } ?? ""
  answer(["outcome": "done", "detail": "", "panel": place])
}

switch command {
case "close":
  let wanted = value("panel"), all = closeButtons()
  let tab = all.filter { "\(Int(frame($0).minX)),\(Int(frame($0).minY)),\(all.count)" == wanted }
  guard tab.count == 1 else { fail("the panel is no longer in its place") }
  opened = tab[0]
  closeOpened()
  answer(["outcome": "done", "detail": ""])

case "createNotebook":
  let title = value("title")
  _ = open(notebook: notebookTarget())
  let buttons = notebookList()
  guard buttons.count == 2 else { fail("the New notebook button was not found") }
  click(buttons.min { frame($0).minX < frame($1).minX }!, "the New notebook button", changes: true)
  enterTitle(from: nil, title)
  finish()

case "renameNotebook":
  let notebook = notebookTarget(), title = value("title")
  _ = open(notebook: notebook)
  let item = notebookMenu(notebook.title, "Rename")
  click(item, "Rename")
  enterTitle(from: notebook.title, title)
  finish()

case "trashNotebook":
  let notebook = notebookTarget()
  _ = open(notebook: notebook)
  let item = notebookMenu(notebook.title, "Delete")
  click(item, "Delete", changes: true)
  guard wait(5, { () -> Bool? in
    guard let panel = activePanel() else { return nil }
    let all = inside(panel)
    return all.contains { label($0) == "Trash" } && !all.contains { role($0) == "AXButton" && matches(label($0), notebook.title) } ? true : nil
  }) != nil else { fail("Logos still shows the notebook") }
  finish()

case "startNote":
  let notebook = notebookTarget(), anchor = value("anchor")
  let area = frame(open(notebook: notebook))
  let mine = newNoteButtons().filter { frame($0).midX > area.minX && frame($0).midX < area.maxX && frame($0).maxY <= area.minY + 40 && frame($0).minY > area.minY - 80 }
  guard mine.count == 1 else { fail("the New note button was not found") }
  let main = frame(mine[0])
  let arrow = inside(mainWindow()).filter { role($0) == "AXButton" && frame($0).width == 24 && abs(frame($0).minX - main.maxX) < 4 && abs(frame($0).midY - main.midY) < 4 }
  guard arrow.count == 1 else { fail("the New note menu was not found") }
  click(arrow[0], "the New note menu")
  let item = wait(3) { () -> AXUIElement? in
    let found = windows().filter { string($0, "AXSubrole") != "AXStandardWindow" && frame($0).width < 600 }.flatMap(inside)
      .filter { role($0) == "AXStaticText" && string($0, "AXValue") == "New note" }
    return found.count == 1 ? found[0] : nil
  }
  // This menu closes with a click elsewhere, not with Escape.
  let earlier = cleanUp
  cleanUp = { if mayAct() { click(CGPoint(x: main.minX - 60, y: main.maxY + 25), "the Notes panel") }; earlier() }
  guard let item else { fail("the menu has no New note") }
  let f = frame(item)
  click(CGPoint(x: f.minX + 20, y: f.midY), "New note", stillThere: { frame(item) == f }, changes: true)
  cleanUp = earlier
  guard let blank = wait(6, { () -> Editor? in
    guard let e = editor(), normal(label(e.notebook)) == normal(notebook.title), let body = e.body, e.shows("", in: body),
          let f = focused(), isInside(f, body) || isInside(body, f) else { return nil }
    return e
  }) else { fail("Logos did not open a blank note") }
  if !anchor.isEmpty {
    click(noteMenu(blank, "Add anchor"), "Add anchor")
    func radios() -> [AXUIElement]? {
      let found = (editor()?.elements ?? []).filter { role($0) == "AXRadioButton" }
      return found.isEmpty ? nil : found
    }
    // The first choice is the passage Logos is reading. The unnamed one takes any passage.
    guard let typed = wait(4, radios)?.filter({ label($0).isEmpty }), typed.count == 1 else { fail("the anchor field was not found") }
    click(typed[0], "the anchor choice")
    let r = frame(typed[0])
    click(CGPoint(x: r.maxX + 110, y: r.midY), "the anchor field", stillThere: { frame(typed[0]) == r })
    type(anchor)
    guard let suggestion = wait(6, { () -> AXUIElement? in
      let list = (editor()?.elements ?? []).filter { role($0) == "AXList" && frame($0).minY > r.midY && frame($0).minY < r.midY + 60 }
      guard let first = list.flatMap(inside).first(where: { role($0) == "AXLink" }), normal(label(first)) == anchor else { return nil }
      return first
    }) else { fail("Logos did not offer the passage \(anchor)") }
    click(suggestion, "the passage")
    guard let done = wait(4, { () -> AXUIElement? in
      let all = editor()?.elements ?? []
      let field = all.contains { role($0) == "AXStaticText" && normal(string($0, "AXValue")) == anchor && abs(frame($0).midY - r.midY) < 12 }
      let list = all.contains { role($0) == "AXList" && frame($0).minY > r.midY && frame($0).minY < r.midY + 60 }
      let buttons = all.filter { role($0) == "AXButton" && label($0) == "Done" }
      return field && !list && buttons.count == 1 ? buttons[0] : nil
    }) else { fail("the passage was not taken over") }
    click(done, "Done")
    guard wait(5, { () -> Bool? in
      let all = editor()?.elements ?? []
      return !all.contains { role($0) == "AXRadioButton" } && all.contains { role($0) == "AXLink" && normal(label($0)) == anchor } ? true : nil
    }) != nil else { fail("Logos did not show the anchor") }
  }
  waitUntilSaved()
  finish()

case "enterText":
  let text = value("text"), current = value("current")
  let (_, body) = openNote()
  func hasCursor() -> Bool { focused().map { isInside($0, body) } ?? false }
  // In the background a cursor can be shown before Logos takes keys. A click settles it.
  if background || wait(1.5, { hasCursor() ? true : nil }) == nil {
    let f = frame(body), shown = f.intersection(activePanel().map(frame) ?? .null)
    guard !shown.isNull, shown.height > 0 else { fail("the note's text is not visible") }
    // The start of a long note can be scrolled away. Then the margin is clicked, where no link can be.
    let start = CGPoint(x: f.minX + 30, y: f.minY + 9)
    click(shown.contains(start) ? start : CGPoint(x: f.minX + 3, y: shown.midY), "the note's text")
  }
  guard wait(1.5, { hasCursor() ? true : nil }) != nil else { fail("the note's text did not take the cursor") }
  if !current.isEmpty { choose("Select All"); pause(0.3) }
  guard hasCursor() else { fail("the cursor left the note") }
  // With the same letters as before, only the punctuation shows that the new
  // text is there. Until then the clipboard must not be given back.
  let sameLetters = !current.isEmpty && letters(text) == letters(current)
  guard enter(text, changes: true, at: hasCursor, until: { editor().flatMap { e in e.body.map { sameLetters ? e.showsExactly(text, in: $0) : e.shows(text, in: $0) } } ?? false }) else { fail("Logos did not show the new text") }
  waitUntilSaved()
  finish()

case "moveNote":
  let to = value("to")
  let (e, _) = openNote()
  guard let set = e.elements.first(where: { role($0) == "AXButton" && label($0) == "Set Notebook" }) else { fail("the notebook menu was not found") }
  click(set, "the notebook menu")
  guard wait(3, { () -> Bool? in focused().map { role($0) == "AXTextField" && string($0, "AXValue").isEmpty } == true ? true : nil }) != nil else { fail("the notebook menu did not open") }
  type(to)
  guard let row = wait(4, { () -> AXUIElement? in
    guard let f = focused(), string(f, "AXValue") == to, let panel = activePanel() else { return nil }
    let y = frame(f).maxY
    let rows = inside(panel).filter { role($0) == "AXButton" && matches(label($0), to) && frame($0).minY > y && frame($0).minX < frame(f).maxX && frame($0).maxX > frame(f).minX }
    return rows.count == 1 ? rows[0] : nil
  }) else { fail("the other notebook was not offered exactly once") }
  pause(0.3)
  click(row, "the other notebook", changes: true)
  guard wait(5, { editor().map { normal(label($0.notebook)) == normal(to) } == true ? true : nil }) != nil else { fail("Logos did not show the note in the other notebook") }
  waitUntilSaved()
  finish()

case "trashNote":
  let (e, _) = openNote()
  click(noteMenu(e, "Delete this note"), "Delete this note", changes: true)
  guard wait(5, { () -> Bool? in activePanel() != nil && editor() == nil ? true : nil }) != nil else {
    // Another note may be opened in its place. The database decides.
    finish()
  }
  finish()

default:
  fail("unknown command")
}
`;

const BINARY = "logos-notes-ui";
const STATUS_TIMEOUT_MS = 20_000;
const STEP_TIMEOUT_MS = 75_000;
/** Text is typed in the background, so a long one needs longer. The helper allows itself the same. */
const TYPING_MS_PER_CHARACTER = 15;

/** How Logos writes a passage in its own fields. */
export function shownReference(reference: string): string {
  return reference.replace(/^Psalms /, "Psalm ").replace(/^(Obadiah|Philemon|2 John|3 John|Jude) 1:/, "$1 ");
}

function run(binary: string, request: Record<string, string>, timeout: number): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [], { stdio: ["pipe", "pipe", "ignore"], timeout, killSignal: "SIGKILL" });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (part: string) => (out += part));
    child.stdin.on("error", () => {});
    child.on("error", reject);
    child.on("close", () => {
      try {
        resolve(JSON.parse(out) as Record<string, unknown>);
      } catch {
        reject(new Error("the helper stopped without an answer"));
      }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

/** Controls the Logos app on this Mac. */
export function createUi(): NotesUi {
  const binary = () => buildSwift(BINARY, HELPER_SOURCE);
  let mode: Mode = "background";
  let panel = "";
  const step = async (command: string, request: Record<string, string>): Promise<StepReply> => {
    const path = await binary();
    try {
      const { outcome, detail, ...more } = await run(path, { ...request, command, mode }, STEP_TIMEOUT_MS + (request.text?.length ?? 0) * TYPING_MS_PER_CHARACTER);
      // A step that worked in the panel an earlier one opened leaves that one to be closed.
      if (more.panel) panel = String(more.panel);
      if (outcome === "done" || outcome === "not_done" || outcome === "in_use") return { outcome, detail: String(detail) };
      return { outcome: "unknown", detail: String(detail) };
    } catch (error) {
      return { outcome: "unknown", detail: error instanceof Error ? error.message : String(error) };
    }
  };
  return {
    prepare: async (wanted) => {
      mode = wanted;
      await binary();
    },
    status: async () => (await run(await binary(), { command: "status" }, STATUS_TIMEOUT_MS)) as unknown as AppStatus,
    activate: async () => {
      const { outcome, detail } = await step("activate", {});
      if (outcome !== "done") throw new Stop("logos_not_in_front", `Logos could not be brought to the front: ${detail}.`);
    },
    restoreFront: async (bundleId) => void (await step("restore", { bundleId })),
    tidy: async () => {
      // While the owner is in Logos it stays open, and is tried again after the next change.
      if (panel && (await step("close", { panel })).outcome === "in_use") return;
      panel = "";
    },
    createNotebook: ({ title, beside }) => step("createNotebook", { title, notebookId: beside.id, notebook: beside.title }),
    renameNotebook: ({ notebook, title }) => step("renameNotebook", { notebookId: notebook.id, notebook: notebook.title, title }),
    trashNotebook: ({ notebook }) => step("trashNotebook", { notebookId: notebook.id, notebook: notebook.title }),
    startNote: ({ notebook, anchor }) => step("startNote", { notebookId: notebook.id, notebook: notebook.title, anchor: anchor ? shownReference(anchor) : "" }),
    enterText: ({ note, text }) => step("enterText", { ...noteFields(note), text }),
    moveNote: ({ note, to }) => step("moveNote", { ...noteFields(note), to: to.title }),
    trashNote: ({ note }) => step("trashNote", noteFields(note)),
  };
}

const noteFields = (note: { id: string; text: string; notebook: { id: string; title: string } }) =>
  ({ noteId: note.id, current: note.text, notebookId: note.notebook.id, notebook: note.notebook.title });
