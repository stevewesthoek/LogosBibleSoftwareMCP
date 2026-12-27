import { READING_CONTROL, WINDOWS } from "../writer/logos-control.js";

/** Watches only Logos activation. The marker contains no app activity or book data. */
export const OWNER_SOURCE = String.raw`
import AppKit

let path = CommandLine.arguments[1]
let workspace = NSWorkspace.shared
let logos = "com.logos.desktop.logos"
let watching = workspace.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { note in
  if (note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.bundleIdentifier == logos {
    FileManager.default.createFile(atPath: path, contents: Data())
  }
}
Thread.detachNewThread { _ = FileHandle.standardInput.readDataToEndOfFile(); exit(0) }
FileHandle.standardOutput.write(Data([10]))
RunLoop.main.run()
`;

/** What both library helpers do: find the window, its tabs and its Print/Export window, without coming to the front. */
export const LIBRARY_CONTROL = String.raw`${READING_CONTROL}${WINDOWS}
import CryptoKit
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
/** Without the server that asked for it, nobody is there for the answer. What this program opened is closed, and Logos is free. */
Thread.detachNewThread { while true { if getppid() == 1 { cleanUp(); letGo(); exit(1) }; Thread.sleep(forTimeInterval: 0.3) } }
let printTitle = "Print/Export"
func printWindow() -> AXUIElement? { windows().first { string($0, "AXTitle") == printTitle } }
func closePrint(_ window: AXUIElement) {
  guard !locked(), !inFront(), !ownerTookOver(), let current = printWindow(), CFEqual(current, window) else { return }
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
/** Everything in the Print/Export window, without the rows of its long list of sections and the text on its pages. */
func parts(_ window: AXUIElement) -> [AXUIElement] {
  var stack = [window], found: [AXUIElement] = []
  while let e = stack.popLast() {
    if Date() > deadline { fail("Logos took too long to answer") }
    found.append(e)
    if !["AXOutline", "AXPage"].contains(role(e)) { stack += children(e).reversed() }
  }
  return found
}
/** Which page the preview shows, and how many there are. */
func pageLabel(_ all: [AXUIElement]) -> (at: Int, page: Int, of: Int)? {
  for (i, e) in all.enumerated() where role(e) == "AXStaticText" {
    let numbers = string(e, "AXValue").components(separatedBy: " of ").compactMap { Int($0) }
    if numbers.count == 2, string(e, "AXValue") == "\(numbers[0]) of \(numbers[1])" { return (i, numbers[0], numbers[1]) }
  }
  return nil
}
/** The pieces of text on one page. Unlike the window's own labels they are disabled, and before the page is shown they have no size. */
func pieces(_ window: AXUIElement, page: Int) -> [AXUIElement] {
  let sheets = parts(window).filter { role($0) == "AXPage" }
  guard page <= sheets.count else { return [] }
  var stack = [sheets[page - 1]], found: [AXUIElement] = []
  while let e = stack.popLast() {
    if Date() > deadline { fail("Logos took too long to answer") }
    let kind = role(e)
    if kind == "AXStaticText" { if frame(e).width > 0 && attribute(e, "AXEnabled") as? Bool == false { found.append(e) } } else { stack += children(e).reversed() }
  }
  return found
}
func about(_ e: AXUIElement, _ question: String, _ from: Int, _ count: Int) -> CFTypeRef? {
  var range = CFRange(location: from, length: count), answer: CFTypeRef?
  guard let asked = AXValueCreate(.cfRange, &range) else { return nil }
  return AXUIElementCopyParameterizedAttributeValue(e, question as CFString, asked, &answer) == .success ? answer : nil
}
func box(_ e: AXUIElement, _ from: Int, _ count: Int) -> CGRect {
  var rect = CGRect.zero
  if let found = about(e, "AXBoundsForRange", from, count) { AXValueGetValue(found as! AXValue, .cgRect, &rect) }
  return rect.isInfinite || rect.isNull ? .zero : rect
}
/** One page: its text with the letters it is set in, and where each piece and each line of it stands. */
func sheet(_ window: AXUIElement, page: Int) -> [String: Any] {
  var runs: [[Any]] = []
  let whole = parts(window).filter { role($0) == "AXPage" }[page - 1]
  if let count = attribute(whole, "AXNumberOfCharacters") as? Int, let styled = about(whole, "AXAttributedStringForRange", 0, count) as? NSAttributedString {
    styled.enumerateAttributes(in: NSRange(location: 0, length: styled.length)) { attributes, part, _ in
      let font = attributes[NSAttributedString.Key("AXFont")] as? [String: Any] ?? [:]
      runs.append([(styled.string as NSString).substring(with: part), font["AXFontSize"].flatMap { Double("\($0)") } ?? 0, font["AXFontName"] as? String ?? ""])
    }
  }
  let found = pieces(window, page: page).map { e -> [String: Any] in
    let text = string(e, "AXValue") as NSString, place = frame(e)
    // Word by word: the words of one piece can stand on both sides of those of another.
    var words: [[Double]] = [], from = 0
    for word in (text as String).split(omittingEmptySubsequences: false, whereSeparator: { $0 == " " || $0 == "\n" }) {
      let count = word.utf16.count
      if count > 0 {
        let spot = box(e, from, count)
        words.append([Double(from), Double(count), Double(spot.minX), Double(spot.minY), Double(spot.width), Double(spot.height)])
      }
      from += count + 1
    }
    return ["text": text, "frame": [place.minX, place.minY, place.width, place.height].map { Double($0) }, "words": words]
  }
  return ["runs": runs, "pieces": found]
}

/** The rows of the list of sections in the Print/Export window. Those under a closed one are not there. */
func sections(_ window: AXUIElement) -> [AXUIElement] { parts(window).filter { role($0) == "AXOutline" }.flatMap { attribute($0, "AXRows") as? [AXUIElement] ?? [] } }
func inside(_ row: AXUIElement, _ kind: String) -> AXUIElement? {
  var stack = children(row)
  while let e = stack.popLast() { if role(e) == kind { return e }; stack += children(e) }
  return nil
}
func title(_ row: AXUIElement) -> String { inside(row, "AXCheckBox").map { string($0, "AXTitle") } ?? "" }
func level(_ row: AXUIElement) -> Int { attribute(row, "AXDisclosureLevel") as? Int ?? 0 }

/** Opens the Print/Export window of the book in front in Logos. */
func openExport() -> AXUIElement {
  guard background else { fail("a book is only read in the background") }
  requireCurrentCall()
  requireWindow()
  guard wait(3, { onDesktop() ? true : nil }) != nil else { elsewhere() }
  if printWindow() != nil { fail("the Print/Export window is already open") }
  requireCurrentCall()
  takeKeys(requireCurrentCall)
  shortcut(35, requireCurrentCall)
  guard let window = wait(6, printWindow) else { fail("Logos did not open its Print/Export window") }
  cleanUp = { closePrint(window) }
  return window
}
func closeExport(_ window: AXUIElement) {
  requireFront()
  closePrint(window)
  guard wait(3, { printWindow() == nil ? true : nil }) != nil else { fail("the Print/Export window did not close") }
}

/**
 * The section that the preview starts from, as the list of sections ticks it, the headings that it is under, and those directly under it.
 * Their text is not in the preview. Nothing when the list does not say it in time: the text can be read all the same.
 */
func contents(_ window: AXUIElement) -> [String: Any] {
  let until = Date().addingTimeInterval(4)
  func rows() -> [AXUIElement] { sections(window) }
  guard let row = wait(1.5, { () -> AXUIElement? in
    for row in rows() {
      if Date() > until { return nil }
      if let box = inside(row, "AXCheckBox"), attribute(box, "AXValue") as? Int == 1 { return row }
    }
    return nil
  }) else { return [:] }
  var above: [String] = [], depth = level(row)
  let listed = rows()
  guard let own = listed.firstIndex(where: { CFEqual($0, row) }) else { return [:] }
  for prior in listed[..<own].reversed() where depth > 0 {
    if Date() > until { return ["section": title(row)] }
    let its = level(prior)
    if its < depth { above.insert(title(prior), at: 0); depth = its }
  }
  guard let triangle = inside(row, "AXDisclosureTriangle") else { return ["section": title(row), "above": above, "under": [String]()] }
  if attribute(triangle, "AXValue") as? Int != 1 {
    let before = rows().count
    requireActiveClient()
    guard pressed(triangle), wait(2, { rows().count > before ? true : nil }) != nil else { return ["section": title(row), "above": above] }
  }
  var under: [String] = []
  let all = rows()
  guard let at = all.firstIndex(where: { CFEqual($0, row) }) else { return ["section": title(row), "above": above] }
  for next in all[(at + 1)...] {
    if Date() > until { return ["section": title(row), "above": above] }
    if level(next) <= level(row) { break }
    if level(next) == level(row) + 1 { under.append(title(next)) }
  }
  return ["section": title(row), "above": above, "under": under]
}

/** Command and a key, sent to Logos alone. */
func shortcut(_ key: CGKeyCode, _ verify: () -> Void = requireFront) {
  verify()
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: down) else { fail("a key could not be sent") }
    event.flags = .maskCommand
    deliver(event)
    pause(0.03)
  }
}

/** A visit-local fingerprint of the accessibility element in this Logos process. */
func places(_ tabs: [AXUIElement]) -> [String] {
  guard let salt = input["ownerMarker"] else { return tabs.map { _ in "?" } }
  return tabs.map { button in
    let identity = "\(logos.processIdentifier):\(CFHash(button))"
    return SHA256.hash(data: Data((salt + "\n" + identity).utf8))
      .map { String(format: "%02x", $0) }.joined()
  }
}
func knownTabs(_ tabs: [String]) -> Bool { !tabs.contains("?") && Set(tabs).count == tabs.count }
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
func takeKeys(_ verify: () -> Void = requireFront) {
  verify()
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
  verify()
  send(.leftMouseDown, spot, to: window); pause(0.03)
  send(.leftMouseUp, spot, to: window)
  guard wait(2, { hasFocus() ? true : nil }) != nil else { fail("the Logos window does not take keys") }
}
func pressed(_ e: AXUIElement) -> Bool { AXUIElementPerformAction(e, kAXPressAction as CFString) == .success }
`;

/**
 * Reads one place in one book from the preview in Logos's own Print/Export
 * window. Nothing is printed, saved or copied. It never works in the
 * foreground, and it closes what it opened.
 */
export const READER_SOURCE = String.raw`${LIBRARY_CONTROL}
switch command {
case "open":
  let link = value("link")
  guard background, link.range(of: "^(logosres:[^;]+|logos4:Search;kind=Books;q=[^;]+$)", options: .regularExpression) != nil, let url = URL(string: link), let bundle = logos.bundleURL else { fail("the link is not one to a book or a search") }
  let version = Bundle(url: bundle)?.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
  guard !version.isEmpty, value("versions").split(separator: "\n").contains(Substring(version)) else {
    answer(["outcome": "version_not_checked", "detail": "Accept the running Logos version on the Mac before reading. See After a Logos update in the guide."])
  }
  requireCurrentCall()
  requireWindow()
  let main = mainWindow()
  let away = logos.isHidden ? "hidden" : attribute(main, "AXMinimized") as? Bool == true ? "minimized" : ""
  if printWindow() != nil { fail("the Print/Export window is already open") }
  if away.isEmpty && !onDesktop() { elsewhere() }
  requireFront()
  if away == "minimized" {
    // The link would bring the window back on its own desktop. If that is another one, it is put away again and no link is sent.
    cleanUp = { if !locked() && !inFront() && !ownerTookOver() { _ = AXUIElementSetAttributeValue(main, "AXMinimized" as CFString, kCFBooleanTrue) } }
    _ = AXUIElementSetAttributeValue(main, "AXMinimized" as CFString, kCFBooleanFalse)
    if wait(2, { onDesktop(main) ? true : nil }) == nil { elsewhere() }
  }
  let tabs = places(closeButtons()).joined(separator: ";")
  let configuration = NSWorkspace.OpenConfiguration()
  configuration.activates = false
  configuration.addsToRecentItems = false
  requireCurrentCall()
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
  let verified = knownTabs(before) && knownTabs(now)
  let mine = verified && now.count == before.count + 1 && Set(before).isSubset(of: Set(now)) && new.count == 1 ? new[0] : ""
  answer(["outcome": "done", "detail": "", "added": now.count - before.count, "mine": mine, "unchanged": verified && before == now, "ownerThere": inFront()])

case "read":
  let window = openExport()
  // Logos fills in the place that the link named. The preview shows the section around it, until that place is chosen.
  let whole = value("scope") == "section"
  var place = ""
  let asked = Date()
  guard let choice = wait(6, { () -> AXUIElement? in
    let all = parts(window)
    guard let field = all.firstIndex(where: { role($0) == "AXTextField" }) else { return nil }
    place = string(all[field], "AXValue")
    // A book opened from a search result can be at a spot without a name. Its section can be read all the same.
    if place.isEmpty && !(whole && Date().timeIntervalSince(asked) > 1.5) { return nil }
    return all[..<field].last { role($0) == "AXRadioButton" }
  }) else { fail("Logos has no text to export for this place") }
  // Before the place alone is chosen, because that takes the tick away.
  let listed = input["contents"] == "yes" ? contents(window) : [:]
  if !whole {
    requireActiveClient()
    guard attribute(choice, "AXEnabled") as? Bool != false, pressed(choice), wait(3, { attribute(choice, "AXValue") as? Int == 1 ? true : nil }) != nil else { fail("Logos does not export this place alone") }
  }
  let most = Int(value("pages")) ?? 1
  var sheets: [[String: Any]] = [], pages = 1, page = 1
  repeat {
    if page > 1 {
      let all = parts(window)
      // The button to the next page has no name. The one that prints does, and is never pressed.
      guard let label = pageLabel(all), let next = all[(label.at + 1)...].first(where: { role($0) == "AXButton" }), string(next, "AXTitle").isEmpty else { fail("the next page could not be shown") }
      requireActiveClient()
      guard pressed(next) else { fail("the next page could not be shown") }
    }
    // A page fills in parts. It is complete when three looks agree.
    var look = "", same = 0
    let until = Date().addingTimeInterval(15)
    while Date() < until && same < 2 {
      pause(page == 1 ? 0.25 : 0.1)
      requireActiveClient()
      let label = pageLabel(parts(window))
      let now = pieces(window, page: page).map { "\(frame($0)) \(string($0, "AXValue"))" }.joined(separator: "|") + "|\(label?.of ?? 0)"
      same = now == look && label?.page == page && now.contains("|") && !now.hasPrefix("|") ? same + 1 : 0
      look = now
      pages = label?.of ?? 1
    }
    if same < 2 { fail(look.count < 5 ? "Logos has no text to export for this place" : "the text kept changing") }
    sheets.append(sheet(window, page: page))
    page += 1
  } while page <= min(pages, most)
  if !whole && attribute(choice, "AXValue") as? Int != 1 { fail("Logos does not export this place alone") }
  closeExport(window)
  answer(["outcome": "done", "detail": "", "place": place, "pages": pages, "sheets": sheets].merging(listed) { a, _ in a })

// The headings of the book, two levels deep, without any text.
case "headings":
  let window = openExport()
  let until = Date().addingTimeInterval(12)
  var complete = true
  guard wait(6, { sections(window).isEmpty ? nil : true }) != nil else { fail("Logos lists no headings for this book") }
  // From the last one up, so that the rows that open do not move those that are still to do.
  for row in sections(window).filter({ level($0) == 0 }).reversed() {
    if Date() > until { complete = false; break }
    guard let triangle = inside(row, "AXDisclosureTriangle"), attribute(triangle, "AXValue") as? Int != 1 else { continue }
    requireActiveClient()
    let before = sections(window).count
    guard pressed(triangle), wait(min(1.5, max(0, until.timeIntervalSinceNow)), {
      attribute(triangle, "AXValue") as? Int == 1 && sections(window).count > before ? true : nil
    }) != nil else { complete = false; continue }
  }
  pause(0.2)
  var headings: [[String: Any]] = []
  for row in sections(window) where level(row) < 2 {
    if Date() > until { complete = false; break }
    headings.append(["title": title(row), "level": level(row)])
  }
  closeExport(window)
  answer(["outcome": "done", "detail": "", "headings": headings, "complete": complete])

// Leaves Logos as it was: without the tab that was opened, and out of sight if it was.
case "close":
  requireWindow()
  requireFront()
  let before = value("tabs").split(separator: ";").map(String.init), away = value("away"), mine = input["mine"] ?? ""
  let tabs = closeButtons()
  let locations = places(tabs), added = zip(tabs, locations).filter { $0.1 == mine }.map { $0.0 }
  guard knownTabs(before), knownTabs(locations),
        Set(locations).subtracting(mine.isEmpty ? [] : [mine]) == Set(before) else { fail("the tabs have changed or cannot be identified") }
  if !added.isEmpty {
    requireFront()
    guard tabs.count == before.count + 1, added.count == 1, pressed(added[0]) else { fail("the opened tab could not be told from the others") }
    guard wait(3, { places(closeButtons()) == before ? true : nil }) != nil else { fail("the original tabs could not be verified after closing the opened tab") }
  } else if locations != before { fail("the original tabs could not be verified") }
  requireFront()
  if away == "hidden" {
    guard logos.isHidden || logos.hide(), wait(2, { logos.isHidden ? true : nil }) != nil else { fail("Logos did not return to its hidden state") }
  }
  if away == "minimized" {
    let window = mainWindow()
    func minimized() -> Bool { attribute(window, "AXMinimized") as? Bool == true }
    guard minimized() || AXUIElementSetAttributeValue(window, "AXMinimized" as CFString, kCFBooleanTrue) == .success,
          wait(2, { minimized() ? true : nil }) != nil else { fail("the Logos window did not return to its minimized state") }
  }
  answer(["outcome": "done", "detail": ""])

// Returns a tab of the owner's to where it was.
case "back":
  requireWindow()
  takeKeys()
  shortcut(33)
  // Logos does not expose a reliable location for the active book panel here.
  answer(["outcome": "done", "detail": "", "positionVerified": false])

default:
  fail("unknown command")
}
`;
