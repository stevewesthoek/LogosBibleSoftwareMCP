import { spawn } from "child_process";
import { buildSwift } from "./swift-build.js";
import { Stop } from "./types.js";
import type { AppStatus, NavigationHelper, PanelState, PressReply, RehearsalHelper, TypeReply, UiHelper } from "./types.js";

// The Accessibility helper: one command per run, as JSON on stdin, one JSON
// reply on stdout. The commands below are all it can do. It never asks for
// Accessibility access and never reads or writes note data by any other way.
// Element shapes were established on Logos 56.0.0.0242.
export const HELPER_SOURCE = String.raw`
import AppKit
import ApplicationServices

struct Fail: Error { let reason: String }
let bundleId = "com.logos.desktop.logos"
let parent = getppid()
var parentAlive: Bool { parent != 1 && getppid() == parent }

guard let request = try? JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as? [String: Any],
      let command = request["command"] as? String else { reply(["ok": false, "error": "invalid request"]) }

func reply(_ value: [String: Any]) -> Never {
  FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: value))
  exit(0)
}
func text(_ key: String) throws -> String {
  guard let value = request[key] as? String, !value.isEmpty else { throw Fail(reason: "missing " + key) }
  return value
}
/// Called before every action on Logos. Once the asking program is gone, its
/// lock is free and nobody is watching the result.
func requireParent() throws {
  guard parentAlive else { throw Fail(reason: "the program that asked has stopped") }
}
func pause(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }
func wait(_ seconds: Double, _ done: () throws -> Bool) rethrows -> Bool {
  let end = Date().addingTimeInterval(seconds)
  repeat { if try done() { return true }; pause(0.1) } while Date() < end
  return false
}

// MARK: Reading

func running() throws -> NSRunningApplication {
  let found = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
  guard found.count == 1 else { throw Fail(reason: "Logos is not running exactly once") }
  return found[0]
}
func attribute(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
  var value: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, name as CFString, &value) == .success ? value : nil
}
func string(_ e: AXUIElement, _ name: String) -> String { attribute(e, name) as? String ?? "" }
func children(_ e: AXUIElement, _ name: String = "AXChildren") -> [AXUIElement] { attribute(e, name) as? [AXUIElement] ?? [] }
func element(_ e: AXUIElement, _ name: String) -> AXUIElement? {
  guard let value = attribute(e, name), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
  return (value as! AXUIElement)
}
func frame(_ e: AXUIElement) -> CGRect {
  var origin = CGPoint.zero, size = CGSize.zero
  if let v = attribute(e, "AXPosition") { AXValueGetValue(v as! AXValue, .cgPoint, &origin) }
  if let v = attribute(e, "AXSize") { AXValueGetValue(v as! AXValue, .cgSize, &size) }
  return CGRect(origin: origin, size: size)
}
func actions(_ e: AXUIElement) -> [String] {
  var names: CFArray?
  return AXUIElementCopyActionNames(e, &names) == .success ? names as? [String] ?? [] : []
}
func label(_ e: AXUIElement) -> String {
  ["AXTitle", "AXDescription", "AXValue"].map { string(e, $0) }.first { !$0.isEmpty } ?? ""
}
func descendants(_ root: AXUIElement, limit: Int = 20000) -> [AXUIElement] {
  var queue = [root], found = [AXUIElement]()
  while let e = queue.popLast(), found.count < limit { found.append(e); queue += children(e).reversed() }
  return found
}
func captures(_ value: String, _ pattern: String) -> Int? {
  guard let match = try! NSRegularExpression(pattern: pattern).firstMatch(in: value, range: NSRange(value.startIndex..., in: value)),
        let range = Range(match.range(at: 1), in: value) else { return nil }
  return Int(value[range].replacingOccurrences(of: ",", with: ""))
}

/// Asks the app itself. NSWorkspace's answer never changes while a command
/// runs, so it cannot show that another app came forward.
func isFrontmost(_ app: AXUIElement) -> Bool { attribute(app, "AXFrontmost") as? Bool ?? false }

final class Logos {
  let process: NSRunningApplication
  let app: AXUIElement
  init() throws {
    guard AXIsProcessTrusted() else { throw Fail(reason: "no Accessibility access") }
    process = try running()
    app = AXUIElementCreateApplication(process.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 3)
  }
  var frontmost: Bool { isFrontmost(app) }

  func parts() throws -> [AXUIElement] {
    let windows = children(app, "AXWindows").filter { string($0, "AXSubrole") == "AXStandardWindow" }
    guard windows.count == 1 else { throw Fail(reason: "\(windows.count) Logos windows are open") }
    guard let split = children(windows[0]).first(where: { string($0, "AXRole") == "AXSplitGroup" }) else {
      throw Fail(reason: "the Logos window is not ready")
    }
    return children(split)
  }
  func newNoteButtons() throws -> [AXUIElement] {
    try parts().filter { string($0, "AXRole") == "AXButton" && string($0, "AXDescription") == "New note" }
  }
  func newNote() throws -> AXUIElement {
    let found = try newNoteButtons()
    guard found.count == 1 else { throw Fail(reason: "\(found.count) New note buttons are visible") }
    return found[0]
  }
  var menuOpen: Bool {
    children(app, "AXWindows").contains { window in
      string(window, "AXSubrole") != "AXStandardWindow" && children(window).contains { string($0, "AXValue") == "New note" }
    }
  }
  func panel() throws -> AXUIElement {
    let x = frame(try newNote()).minX
    let found = try parts().first { string($0, "AXRole") == "AXGroup" && frame($0).minX < x && frame($0).maxX > x }
    guard let found else { throw Fail(reason: "the Notes panel was not found") }
    return found
  }
  /// Close buttons of the tabs in the pane that shows this New note button, left to right.
  func tabs(of button: AXUIElement) throws -> [AXUIElement] {
    let b = frame(button)
    let bar = try parts().first {
      let f = frame($0)
      return string($0, "AXRole") == "AXScrollArea" && f.height == 36 && f.minX <= b.midX && f.maxX >= b.midX && f.minY < b.minY
    }
    guard let bar else { throw Fail(reason: "the tab bar was not found") }
    return children(bar)
      .filter { string($0, "AXRole") == "AXButton" && frame($0).size == CGSize(width: 24, height: 16) }
      .sorted { frame($0).minX < frame($1).minX }
  }
  func state(_ notebook: String) throws -> [String: Any] {
    let buttons = try newNoteButtons()
    var filters = [String](), sidebar = [Int](), results = [Int]()
    if buttons.count == 1 {
      let entry = "^" + NSRegularExpression.escapedPattern(for: notebook) + " ([0-9,]+) notes?$"
      for e in descendants(try panel()) {
        let l = label(e), role = string(e, "AXRole")
        if role == "AXStaticText", l.hasPrefix("Notebook: ") { filters.append(String(l.dropFirst(10))) }
        if role == "AXButton", let n = captures(l, entry) { sidebar.append(n) }
        if role == "AXStaticText", let n = captures(l, "^\\(([0-9,]+) results?\\)$") { results.append(n) }
      }
    }
    return [
      "ok": true, "frontmost": frontmost, "newNoteButtons": buttons.count,
      "help": buttons.count == 1 ? string(buttons[0], "AXHelp") : "", "dropdownOpen": menuOpen,
      "notebookFilters": filters, "sidebarCounts": sidebar, "resultCounts": results,
    ]
  }
}

// MARK: Acting

func bringForward(_ app: NSRunningApplication) -> Bool {
  guard let url = app.bundleURL else { return false }
  let options = NSWorkspace.OpenConfiguration()
  options.activates = true
  NSWorkspace.shared.openApplication(at: url, configuration: options)
  let target = AXUIElementCreateApplication(app.processIdentifier)
  return wait(5) { isFrontmost(target) }
}
/// Only for sidebar navigation, whose entries have no Accessibility action.
func clickSidebar(_ logos: Logos, _ e: AXUIElement) throws {
  let point = CGPoint(x: frame(e).midX, y: frame(e).midY)
  guard logos.frontmost else { throw Fail(reason: "Logos is not in front") }
  guard frame(e).width > 0, frame(try logos.panel()).contains(point) else { throw Fail(reason: "the sidebar entry is out of view") }
  var hit: AXUIElement?, owner: pid_t = 0
  AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit)
  guard let hit, AXUIElementGetPid(hit, &owner) == .success, owner == logos.process.processIdentifier else {
    throw Fail(reason: "another app covers the sidebar entry")
  }
  func isInside(_ inner: AXUIElement, _ outer: AXUIElement) -> Bool {
    var current: AXUIElement? = inner
    for _ in 0..<30 { guard let c = current else { return false }; if CFEqual(c, outer) { return true }; current = element(c, "AXParent") }
    return false
  }
  guard isInside(hit, e) || isInside(e, hit) else { throw Fail(reason: "something covers the sidebar entry") }
  try requireParent()
  let old = CGEvent(source: nil)?.location ?? point
  for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
    let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)!
    if type != .mouseMoved { event.setIntegerValueField(.mouseEventClickState, value: 1) }
    event.post(tap: .cghidEventTap)
    pause(0.06)
  }
  pause(0.2)
  CGWarpMouseCursorPosition(old)
}
func requireOnePanel(_ logos: Logos) throws {
  guard try logos.newNoteButtons().count <= 1 else {
    throw Fail(reason: "more than one Notes panel is visible; close all but one in Logos, then try again")
  }
}
/// Opens a new Notes panel, because older ones often hide their content from
/// Accessibility. Closes the panel it replaces only when its tab is certain:
/// the pane's only tab, or its last one while that was the wide, active tab.
func freshPanel(_ logos: Logos) throws {
  func gaps(_ t: [AXUIElement]) -> [CGFloat] { let x = t.map { frame($0).minX }; return zip(x.dropFirst(), x).map { $0 - $1 } }
  try requireOnePanel(logos)
  let old = try logos.newNoteButtons()
  let oldFrame = old.first.map(frame)
  let before = try old.first.map { try logos.tabs(of: $0) } ?? []
  let known = before.count == 1 || (gaps(before).last ?? 0) >= 150
  let beforeGaps = gaps(before)
  try requireParent()
  NSWorkspace.shared.open(URL(string: "logos4:NotesTool")!)
  let opened = try wait(8) {
    let now = try logos.newNoteButtons()
    guard let first = now.first else { return false }
    if old.isEmpty || now.count == 2 { return true }
    return try now.count == 1 && logos.tabs(of: first).count == before.count + 1
  }
  guard opened else { throw Fail(reason: "a new Notes panel did not open; close the old one in Logos, then try again") }
  pause(1.5)
  let now = try logos.newNoteButtons()
  var replaced: AXUIElement?
  if now.count == 2, known, let same = now.first(where: { frame($0) == oldFrame }) {
    let t = try logos.tabs(of: same)
    if t.count == before.count { replaced = t.last }
  } else if now.count == 1, known, !before.isEmpty {
    let t = try logos.tabs(of: now[0])
    let kept = max(0, before.count - 2)
    if t.count == before.count + 1, Array(gaps(t).prefix(kept)) == Array(beforeGaps.prefix(kept)) { replaced = t[before.count - 1] }
  }
  if let replaced {
    try requireParent()
    AXUIElementPerformAction(replaced, kAXPressAction as CFString)
    pause(1.5)
  }
  _ = try logos.newNote()
  guard try wait(8, { descendants(try logos.panel(), limit: 50).count > 5 }) else {
    // Logos shows an old panel again when it shares a pane with the active tab.
    // Its tab cannot be told apart from the others, so a person must close it.
    throw Fail(reason: "an older Notes panel is open and cannot be read; close its tab in Logos, then try again")
  }
}
func selectNotebook(_ logos: Logos, _ title: String) throws {
  let pattern = "^" + NSRegularExpression.escapedPattern(for: title) + " ([0-9,]+) notes?$"
  func buttons(_ match: (String) -> Bool) throws -> [AXUIElement] {
    descendants(try logos.panel()).filter { string($0, "AXRole") == "AXButton" && match(label($0)) }
  }
  let isEntry = { (l: String) in captures(l, pattern) != nil }
  if try buttons(isEntry).isEmpty {
    let heading = try buttons { $0 == "Notebooks" }
    guard heading.count == 1 else { throw Fail(reason: "the Notebooks list was not found") }
    try clickSidebar(logos, heading[0])
    _ = try wait(3) { try !buttons(isEntry).isEmpty }
  }
  let entries = try buttons(isEntry)
  guard entries.count == 1 else { throw Fail(reason: "\(entries.count) sidebar entries match the notebook") }
  try clickSidebar(logos, entries[0])
  let shown = try wait(5) { descendants(try logos.panel()).contains { label($0) == "Notebook: " + title } }
  guard shown else { throw Fail(reason: "the notebook was not selected") }
}
/// What the last look before a press saw.
struct Ready {
  var filters = [String]()
  var menuOpen = false
  var actions = [String]()
  var parentAlive = true
  var front = true
  var help = ""

  /// Why New note must not be pressed, or nil when it may be.
  func problem(help expected: String, notebook: String) -> String? {
    if filters != ["Notebook: " + notebook] { return "the notebook filter changed" }
    if menuOpen { return "the New note menu is open" }
    if actions != ["AXPress"] { return "the button does not offer exactly one press action" }
    if !parentAlive { return "the program that asked has stopped" }
    if !front { return "Logos is not in front" }
    if help != expected { return "the button's verse changed" }
    return nil
  }
}
/// The checks made right before a press. Both builds run exactly these.
func boundary(_ logos: Logos, help: String, notebook: String) -> (button: AXUIElement?, problem: String) {
  do {
    let button = try logos.newNote()
    let filters = descendants(try logos.panel()).map(label).filter { $0.hasPrefix("Notebook: ") }
    // Read in this order, so the front app and the verse are the newest facts.
    let seen = Ready(filters: filters, menuOpen: logos.menuOpen, actions: actions(button), parentAlive: parentAlive,
                     front: logos.frontmost, help: string(button, "AXHelp"))
    if let problem = seen.problem(help: help, notebook: notebook) { return (nil, problem) }
    return (button, "")
  } catch { return (nil, (error as? Fail)?.reason ?? "the panel could not be read") }
}

// The rehearsal build leaves out everything from here to the matching #endif:
// the press, the typing, and the commands that reach them.
#if !REHEARSAL
/// Only a success status means pressed. Any other may still have pressed.
func pressReply(_ status: AXError) -> [String: Any] {
  ["ok": true, "outcome": status == .success ? "pressed" : "unknown", "detail": "status \(status.rawValue)"]
}
func pressNewNote(_ logos: Logos, help: String, notebook: String) -> [String: Any] {
  let (button, problem) = boundary(logos, help: help, notebook: notebook)
  guard let button else { return ["ok": true, "outcome": "not_pressed", "detail": problem] }
  return pressReply(AXUIElementPerformAction(button, kAXPressAction as CFString))
}
/// One look at the new note's editor.
struct Editor {
  var front = false
  /// Role of the element with the keyboard focus. Empty when there is none.
  var role = ""
  var focus = CGRect.zero
  /// The same number means the same element has the focus.
  var body = 0
  /// The note's own "Add anchor" row, which moves together with its body.
  var add: CGRect?
  var anchors = [String]()
  /// Read only by a complete look.
  var notebooks: [String]?
  /// Nil when it could not be read, which is not the same as empty.
  var text: String?

  var offset: CGPoint { CGPoint(x: focus.minX - (add?.minX ?? 0), y: focus.minY - (add?.maxY ?? 0)) }

  /// Why the focus is not in the note's body, or nil when it is.
  var focusProblem: String? {
    if !front { return "Logos is not in front" }
    if role.isEmpty { return "nothing has the keyboard focus" }
    if role != "AXGroup" { return "the focus is on another element (\(role))" }
    if add == nil { return "the note's Add anchor row is missing" }
    if abs(offset.x) >= 3 || offset.y <= 0 || offset.y >= 60 {
      return "the focus is outside the note's body (\(Int(offset.x)) across, \(Int(offset.y)) down from its anchor row)"
    }
    return nil
  }
  /// Why this is not the intended note, or nil when it is.
  func noteProblem(reference: String, notebook: String) -> String? {
    if let focusProblem { return focusProblem }
    if anchors != [reference] { return "the note does not show exactly the intended verse" }
    if let notebooks, notebooks != ["Notebook: " + notebook] { return "the notebook filter changed" }
    if text == nil { return "the note's text could not be read" }
    return nil
  }
  func problem(reference: String, notebook: String, text expected: String) -> String? {
    if let problem = noteProblem(reference: reference, notebook: notebook) { return problem }
    if plain(text ?? "") != plain(expected) { return expected.isEmpty ? "the note's body is not empty" : "the note's body does not show the text typed so far" }
    return nil
  }
}
func plain(_ text: String) -> String {
  text.replacingOccurrences(of: "\u{00A0}", with: " ")
    .components(separatedBy: CharacterSet(charactersIn: "\n\u{200B}\u{FEFF}")).joined()
    .trimmingCharacters(in: .whitespaces)
}

/// Decides when to type. It sees the screen, the keyboard and the clock only
/// through these closures, so the tests can replay a moving editor through it.
struct Typist {
  let reference: String, notebook: String
  /// A complete look, and a fast one that leaves out the notebook.
  let look: () -> Editor, glance: () -> Editor
  let send: (UInt16) -> Bool
  let now: () -> Double, sleep: (Double) -> Void
  let alive: () -> Bool

  /// Waits until every look for a while shows the right editor, holding still.
  func settle(for calm: Double, within limit: Double, text: String) -> (editor: Editor?, problem: String) {
    let end = now() + limit
    var since: Double?, last: Editor?, problem = ""
    while now() < end {
      let e = look()
      let wrong = e.problem(reference: reference, notebook: notebook, text: text)
      let still = last.map { abs($0.focus.minX - e.focus.minX) < 1 && abs($0.focus.minY - e.focus.minY) < 1 && $0.body == e.body } ?? false
      if wrong != nil || !still { since = nil }
      problem = wrong ?? "the editor kept moving"
      if wrong == nil {
        if since == nil { since = now() }
        if now() - since! >= calm { return (e, "") }
      }
      last = wrong == nil ? e : nil
      sleep(0.1)
    }
    return (nil, problem)
  }

  func type(_ body: String) -> (typed: Int, problem: String) {
    var typed = 0, pauses = 0
    let characters = Array(body.utf16)
    let first = settle(for: 1, within: 8, text: "")
    guard var place = first.editor else { return (0, "the new note's editor was not ready: \(first.problem)") }
    let end = now() + 50
    // The most text the note has shown. Showing less means it was replaced.
    var longest = 0
    while typed < characters.count {
      guard alive() else { return (typed, "the program that asked has stopped") }
      guard now() < end else { return (typed, "typing took too long") }
      // Every key needs the same element, on the same verse, showing only what
      // was typed. Position alone would also fit another note opened here.
      let e = typed % 10 == 0 ? look() : glance()
      let sofar = String(decoding: characters[..<typed], as: UTF16.self)
      let shown = plain(e.text ?? "")
      let moved = abs(e.offset.x - place.offset.x) >= 1 || abs(e.offset.y - place.offset.y) >= 1
      let problem = e.noteProblem(reference: reference, notebook: notebook)
        ?? (e.body != place.body ? "another element took the focus" : nil)
        ?? (moved ? "the focus moved within the note" : nil)
        ?? (!plain(sofar).hasPrefix(shown) || shown.count < longest ? "the note shows other text than was typed" : nil)
      let behind = plain(sofar).count - shown.count > 25
      if problem != nil || behind {
        // Nothing is typed while the editor redraws. Typing goes on only when it
        // is calm again and shows exactly the text so far. An app coming in
        // front is a person at work, so that always ends the run.
        // Waiting for the screen to catch up is not an interruption.
        if problem != nil { pauses += 1 }
        let reason = problem ?? "the note stopped showing the typed text"
        guard e.front, pauses <= 3 else { return (typed, reason) }
        let again = settle(for: 0.5, within: 3, text: sofar)
        guard let editor = again.editor else { return (typed, "\(reason), and it did not recover: \(again.problem)") }
        place = editor
        longest = plain(sofar).count
        continue
      }
      longest = max(longest, shown.count)
      guard send(characters[typed]) else { return (typed, "a key event failed") }
      typed += 1
      sleep(0.03)
    }
    return (typed, "")
  }
}

/// All text in an element, or nil when any part did not answer. An element that
/// has no text or no children is not a failure.
func readText(_ root: AXUIElement) -> String? {
  var queue = [root], found = "", count = 0
  while let e = queue.popLast() {
    count += 1
    if count > 500 { return nil }
    for name in ["AXValue", "AXChildren"] {
      var value: CFTypeRef?
      switch AXUIElementCopyAttributeValue(e, name as CFString, &value) {
      case .cannotComplete, .invalidUIElement, .apiDisabled, .illegalArgument: return nil
      default: break
      }
      if let text = value as? String { found += text }
      if let inner = value as? [AXUIElement] { queue += inner.reversed() }
    }
  }
  return found
}

func typeBody(_ logos: Logos, reference: String, notebook: String, body: String) -> [String: Any] {
  // The caller's rule is stricter. This keeps out control characters and
  // anything that one key event could not carry.
  func allowed(_ v: UInt32) -> Bool { (0x20...0x7e).contains(v) || (0xc0...0x17e).contains(v) || [0x2018, 0x2019, 0x201c, 0x201d].contains(v) }
  guard body.unicodeScalars.allSatisfy({ allowed($0.value) }), body.utf16.count <= 500 else {
    return ["ok": true, "typed": 0, "complete": false, "detail": "the text is not allowed"]
  }
  var row: AXUIElement?, links = [AXUIElement](), bodies = [AXUIElement]()
  func focus(into e: inout Editor) {
    e.front = logos.frontmost
    guard let focused = element(logos.app, "AXFocusedUIElement") else { return }
    e.role = string(focused, "AXRole")
    e.focus = frame(focused)
    e.text = readText(focused)
    if let known = bodies.firstIndex(where: { CFEqual($0, focused) }) { e.body = known } else { e.body = bodies.count; bodies.append(focused) }
  }
  func look() -> Editor {
    var e = Editor()
    guard let panel = try? logos.panel() else { e.front = logos.frontmost; return e }
    let nodes = descendants(panel)
    let rows = nodes.filter { string($0, "AXRole") == "AXButton" && label($0) == "+ Add anchor" }
    row = rows.count == 1 ? rows[0] : nil
    if let row {
      let a = frame(row)
      e.add = a
      links = nodes.filter {
        string($0, "AXRole") == "AXLink" && frame($0).minX >= a.minX - 2 && frame($0).maxY <= a.minY && a.minY - frame($0).maxY < 60
      }
      e.anchors = links.map(label)
    }
    e.notebooks = nodes.map(label).filter { $0.hasPrefix("Notebook: ") }
    // Read last, so it is the newest part of the look.
    focus(into: &e)
    return e
  }
  func glance() -> Editor {
    // A redraw can replace the row, which then has no size.
    guard let row, frame(row).height > 0 else { return look() }
    var e = Editor()
    e.add = frame(row)
    // The links seen in the last complete look. One that was replaced has no
    // label any more, and one that shows another verse has another.
    e.anchors = links.map(label)
    focus(into: &e)
    return e
  }
  func send(_ character: UInt16) -> Bool {
    var unit = character
    for down in [true, false] {
      guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down) else { return false }
      event.flags = []
      event.keyboardSetUnicodeString(stringLength: 1, unicodeString: &unit)
      event.postToPid(logos.process.processIdentifier)
    }
    return true
  }
  let typist = Typist(reference: reference, notebook: notebook, look: look, glance: glance, send: send,
                      now: { ProcessInfo.processInfo.systemUptime }, sleep: pause, alive: { parentAlive })
  let (typed, problem) = typist.type(body)
  return ["ok": true, "typed": typed, "complete": problem.isEmpty, "detail": problem]
}

#if SELFTEST
/// Replays a scripted editor through the real Typist, with its own clock and
/// keyboard. Each frame changes some of a good editor's fields from "at"
/// milliseconds and "afterTyped" characters on, for "lasts" milliseconds. The
/// last active frame wins. Built only by the tests.
func simulate(_ frames: [[String: Any]], reference: String, notebook: String, body: String) -> [String: Any] {
  var clock = 0.0, output = "", firstKey = -1.0, sentWhileWrong = 0
  var began = [Int: Double]()
  func current(_ complete: Bool = true) -> Editor {
    var e = Editor(front: true, role: "AXGroup", focus: CGRect(x: 1723, y: 803.5, width: 587, height: 20), body: 0,
                   add: CGRect(x: 1723, y: 770.5, width: 64, height: 14.5), anchors: [reference], notebooks: complete ? ["Notebook: " + notebook] : nil, text: output)
    var active: [String: Any]?
    for (i, f) in frames.enumerated() where clock * 1000 >= f["at"] as? Double ?? 0 && output.count >= f["afterTyped"] as? Int ?? 0 {
      if began[i] == nil { began[i] = clock }
      if (clock - began[i]!) * 1000 < f["lasts"] as? Double ?? .infinity { active = f }
    }
    guard let f = active else { return e }
    let drift = (f["driftPerSecond"] as? Double ?? 0) * clock
    let shift = (f["shiftAll"] as? Double ?? 0) + drift
    e.focus.origin.y += shift + (f["shiftFocus"] as? Double ?? 0)
    e.add?.origin.y += shift
    if let v = f["front"] as? Bool { e.front = v }
    if let v = f["role"] as? String { e.role = v }
    if f["noRow"] as? Bool == true { e.add = nil }
    if let v = f["anchors"] as? [String] { e.anchors = v }
    if let v = f["notebook"] as? String, complete { e.notebooks = ["Notebook: " + v] }
    if let v = f["body"] as? Int { e.body = v }
    if let v = f["text"] as? String { e.text = v }
    if let v = f["shows"] as? Int { e.text = String(output.prefix(v)) }
    if f["unreadable"] as? Bool == true { e.text = nil }
    return e
  }
  let stopAfter = request["parentStopsAfter"] as? Int ?? .max
  let typist = Typist(
    reference: reference, notebook: notebook,
    look: { clock += 0.08; return current() }, glance: { clock += 0.005; return current(false) },
    send: { unit in
      if firstKey < 0 { firstKey = clock }
      if current(false).noteProblem(reference: reference, notebook: notebook) != nil { sentWhileWrong += 1 }
      output += String(decoding: [unit], as: UTF16.self)
      return true
    },
    now: { clock }, sleep: { clock += $0 }, alive: { output.count < stopAfter })
  let (typed, problem) = typist.type(body)
  return ["ok": true, "typed": typed, "complete": problem.isEmpty, "detail": problem, "output": output,
          "firstKeyMs": firstKey * 1000, "totalMs": clock * 1000, "sentWhileWrong": sentWhileWrong]
}
#endif
#endif

// MARK: Commands

do {
  switch command {
  case "status":
    let found = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
    let version = found.first?.bundleURL.flatMap { Bundle(url: $0)?.infoDictionary?["CFBundleShortVersionString"] as? String }
    reply(["ok": true, "running": found.count == 1, "pid": Int(found.first?.processIdentifier ?? 0), "version": version ?? "unknown", "trusted": AXIsProcessTrusted(),
           "frontApp": NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""])
  case "activate":
    try requireParent()
    guard bringForward(try running()) else { throw Fail(reason: "Logos did not come to the front") }
    reply(["ok": true])
  case "restore-front":
    let id = try text("bundleId")
    if id != bundleId, let app = NSRunningApplication.runningApplications(withBundleIdentifier: id).first { _ = bringForward(app) }
    reply(["ok": true])
  case "open-verse":
    let url = try text("url")
    guard url.range(of: "^logosref:Bible\\.[0-9]?[A-Za-z]+[0-9]+\\.[0-9]+$", options: .regularExpression) != nil else { throw Fail(reason: "not a verse link") }
    // Checked before the first change to Logos: the verse can hide one of two panels.
    try requireOnePanel(try Logos())
    try requireParent()
    guard NSWorkspace.shared.open(URL(string: url)!) else { throw Fail(reason: "the verse did not open") }
    pause(2)
    reply(["ok": true])
  case "fresh-panel":
    try freshPanel(try Logos())
    reply(["ok": true])
  case "select-notebook":
    try selectNotebook(try Logos(), try text("notebook"))
    reply(["ok": true])
  case "read-panel":
    reply(try Logos().state(try text("notebook")))
#if REHEARSAL
  case "check-boundary":
    let (button, problem) = boundary(try Logos(), help: try text("help"), notebook: try text("notebook"))
    reply(["ok": true, "ready": button != nil, "detail": problem])
#else
  case "press-new-note":
    let help = try text("help"), notebook = try text("notebook")
    guard let logos = try? Logos() else { reply(["ok": true, "outcome": "not_pressed", "detail": "Logos cannot be read"]) }
    reply(pressNewNote(logos, help: help, notebook: notebook))
  case "type-body":
    reply(typeBody(try Logos(), reference: try text("reference"), notebook: try text("notebook"), body: try text("body")))
#endif
#if SELFTEST
  case "simulate-typing":
    reply(simulate(request["frames"] as? [[String: Any]] ?? [], reference: try text("reference"), notebook: try text("notebook"), body: try text("body")))
  case "simulate-press":
    let s = request["seen"] as? [String: Any] ?? [:]
    let seen = Ready(filters: s["filters"] as? [String] ?? [], menuOpen: s["menuOpen"] as? Bool ?? false, actions: s["actions"] as? [String] ?? [],
                     parentAlive: s["parentAlive"] as? Bool ?? true, front: s["front"] as? Bool ?? true, help: s["help"] as? String ?? "")
    if let problem = seen.problem(help: try text("help"), notebook: try text("notebook")) { reply(["ok": true, "outcome": "not_pressed", "detail": problem]) }
    reply(pressReply(AXError(rawValue: Int32(request["status"] as? Int ?? 0)) ?? .failure))
  case "simulate-orphan":
    _ = wait(5) { !parentAlive }
    try requireParent()
    reply(["ok": true])
#endif
  default:
    throw Fail(reason: "unknown command")
  }
} catch { reply(["ok": false, "error": (error as? Fail)?.reason ?? "failed"]) }
`;

export type HelperBuild = "creation" | "rehearsal";

/** Compiles one build of the helper. Never touches Logos. */
export function buildHelper(build: HelperBuild, dir?: string): Promise<string> {
  return buildSwift(`ui-helper-${build}`, HELPER_SOURCE, build === "rehearsal" ? ["-D", "REHEARSAL"] : [], dir);
}

/** Runs one helper command. Rejects on any reply that is not a plain success. */
export function runHelper(binary: string, request: object, timeout: number): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [], { stdio: ["pipe", "pipe", "ignore"], timeout, killSignal: "SIGKILL" });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stdin.on("error", () => {});
    child.once("error", reject);
    child.once("close", (code) => {
      let reply: Record<string, unknown> | null = null;
      try {
        reply = JSON.parse(output);
      } catch {
        // Reported below.
      }
      if (code === 0 && reply?.ok === true) resolve(reply);
      else reject(new Stop("helper_stopped", `The Logos helper stopped: ${typeof reply?.error === "string" ? reply.error : "no answer"}.`));
    });
    child.stdin.end(JSON.stringify(request));
  });
}

type Run = <T>(command: string, args?: object, timeout?: number) => Promise<T>;

function navigation(build: HelperBuild): { run: Run; helper: NavigationHelper } {
  let binary = "";
  const run: Run = async <T>(command: string, args: object = {}, timeout = 15_000) =>
    (await runHelper(binary, { command, ...args }, timeout)) as T;
  return {
    run,
    helper: {
      prepare: async () => { binary = await buildHelper(build); },
      status: () => run<AppStatus>("status"),
      activate: async () => { await run("activate"); },
      openVerse: async (url) => { await run("open-verse", { url }); },
      freshPanel: async () => { await run("fresh-panel", {}, 30_000); },
      selectNotebook: async (notebook) => { await run("select-notebook", { notebook }, 20_000); },
      readPanel: (notebook) => run<PanelState>("read-panel", { notebook }),
      restoreFront: async (bundleId) => { await run("restore-front", { bundleId }); },
    },
  };
}

export function createUiHelper(): UiHelper {
  const { run, helper } = navigation("creation");
  return {
    ...helper,
    // A helper that dies or times out here may have pressed, so it rejects
    // and the caller treats that as a possible note.
    pressNewNote: (expect) => run<PressReply>("press-new-note", expect),
    typeBody: (request) => run<TypeReply>("type-body", request, 65_000),
  };
}

export function createRehearsalHelper(): RehearsalHelper {
  const { run, helper } = navigation("rehearsal");
  return { ...helper, checkBoundary: (expect) => run<{ ready: boolean; detail: string }>("check-boundary", expect) };
}
