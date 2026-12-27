/**
 * The Swift that both helpers share: one changes notes, the other reads the
 * library. It answers on standard output, finds Logos, and sends events to
 * Logos alone, without the owner's pointer, keyboard, clipboard or front app.
 */
const control = (gate: string, sessionGate = "", actionGate = "") => String.raw`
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
${sessionGate}deadline += Double(input["text"]?.utf16.count ?? 0) * 0.015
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
${actionGate}  if mayAct() { return }
  // Once something may have changed, finishing is safer than stopping halfway. The database decides.
  if background && changed { return }
  inUse = background
  fail(background ? "Logos is being used" : "another app came to the front")
}
${gate}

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
`;

/** For the helper that changes notes: it does nothing at all at the wrong moment. */
export const CONTROL = control("requireFront()");
/** For the helper that reads: seeing which tab is its own changes nothing, so that is also done while the owner is in Logos. */
export const READING_CONTROL = control(`if command != "tab" { requireFront() }`, `
func locked() -> Bool {
  guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return true }
  guard let value = session["CGSSessionScreenIsLocked"] else { return false }
  return value as? Bool ?? true
}
func requireUnlocked() {
  if locked() { answer(["outcome": "locked", "detail": "the Mac is locked"]) }
}
func ownerTookOver() -> Bool {
  guard let marker = input["ownerMarker"] else { return false }
  return FileManager.default.fileExists(atPath: marker)
}
func requireOwnerIdle() {
  requireUnlocked()
  if ownerTookOver() && !inFront() { answer(["outcome": "owner_input", "detail": "Logos became the active app during the read"]) }
}
func requireActiveClient() {
  requireFront()
  if let marker = input["cancelMarker"], FileManager.default.fileExists(atPath: marker) {
    cleanUp()
    answer(["outcome": "cancelled", "detail": "the client left"])
  }
}
func requireCurrentCall() {
  requireActiveClient()
  if let seconds = input["callDeadline"].flatMap(Double.init), Date().timeIntervalSince1970 >= seconds {
    cleanUp()
    answer(["outcome": "no_time", "detail": "the call deadline passed"])
  }
}
requireUnlocked()
if command == "session" { answer(["outcome": "done", "detail": ""]) }
`, "  requireOwnerIdle()\n");

export const WINDOWS = String.raw`func windows() -> [AXUIElement] { attribute(app, "AXWindows") as? [AXUIElement] ?? [] }
func mainWindow() -> AXUIElement {
  let main = windows().filter { string($0, "AXSubrole") == "AXStandardWindow" }
  guard let largest = main.max(by: { frame($0).width * frame($0).height < frame($1).width * frame($1).height }) else { fail("Logos has no open window") }
  return largest
}
`;
