import { LIBRARY_CONTROL } from "./reader-helper.js";

/**
 * Reads the list of results in a search tab. Logos gives other programs no text
 * for it, so its own window is pictured, behind the others, and the words are
 * recognised on this Mac. The picture stays in memory and goes nowhere.
 */
export const SEARCH_SOURCE = String.raw`import ScreenCaptureKit
import Vision
${LIBRARY_CONTROL}
/** The Logos window as it is drawn, also when other windows cover it. */
func picture() -> CGImage? {
  let main = frame(mainWindow()), done = DispatchSemaphore(value: 0)
  var window: SCWindow?, image: CGImage?
  SCShareableContent.getExcludingDesktopWindows(true, onScreenWindowsOnly: true) { content, _ in
    window = content?.windows.first { $0.owningApplication?.processID == logos.processIdentifier && $0.windowLayer == 0 && $0.frame == main }
    done.signal()
  }
  guard done.wait(timeout: .now() + 8) == .success, let window else { return nil }
  let options = SCStreamConfiguration()
  options.width = Int(main.width * 2)
  options.height = Int(main.height * 2)
  options.showsCursor = false
  SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: options) { shot, _ in image = shot; done.signal() }
  return done.wait(timeout: .now() + 8) == .success ? image : nil
}
/** A part of the window, in plain colors that can be read one by one. */
struct Part {
  let image: CGImage, width: Int, height: Int
  let pixels: [UInt8]
  init?(_ whole: CGImage, _ area: CGRect) {
    let main = frame(mainWindow()), scale = CGFloat(whole.width) / main.width
    let inside = CGRect(x: (area.minX - main.minX) * scale, y: (area.minY - main.minY) * scale, width: area.width * scale, height: area.height * scale).integral
    guard let cut = whole.cropping(to: inside) else { return nil }
    var bytes = [UInt8](repeating: 0, count: cut.width * cut.height * 4)
    guard let context = CGContext(data: &bytes, width: cut.width, height: cut.height, bitsPerComponent: 8, bytesPerRow: cut.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    context.draw(cut, in: CGRect(x: 0, y: 0, width: cut.width, height: cut.height))
    (image, width, height, pixels) = (cut, cut.width, cut.height, bytes)
  }
  /** The color of the letters in a box: the average of the pixels that differ most from the paper. */
  func ink(_ box: CGRect) -> [Int] {
    let paper = (0..<3).map { Int(pixels[(width * 4 + 4) + $0]) }
    var found: [(far: Int, at: Int)] = []
    for y in stride(from: max(0, Int(box.minY)), to: min(height, Int(box.maxY)), by: 2) {
      for x in stride(from: max(0, Int(box.minX)), to: min(width, Int(box.maxX)), by: 2) {
        let at = (y * width + x) * 4
        found.append(((0..<3).reduce(0) { $0 + abs(Int(pixels[at + $1]) - paper[$1]) }, at))
      }
    }
    let most = found.sorted { $0.far > $1.far }.prefix(max(1, found.count / 40))
    return most.isEmpty ? [0, 0, 0] : (0..<3).map { part in most.reduce(0) { $0 + Int(pixels[$1.at + part]) } / most.count }
  }
  /** How far the scroll bar is from the edge of the list. */
  static let bar: CGFloat = 8
  /** The part of the scroll bar that shows what is in view, or nothing when the whole list is. */
  func thumb() -> (top: CGFloat, size: CGFloat)? {
    let x = width - Int(Part.bar * 2), paper = (0..<3).map { Int(pixels[(width * 4 + 4) + $0]) }
    let rows = (0..<height).filter { y in (0..<3).reduce(0) { $0 + abs(Int(pixels[(y * width + x) * 4 + $1]) - paper[$1]) } > 12 }
    guard let from = rows.first, let to = rows.last, to - from > 20, to - from == rows.count - 1, to - from < height * 9 / 10 else { return nil }
    return (CGFloat(from) / 2, CGFloat(to - from) / 2)
  }
  func lines() -> [[String: Any]] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    // Corrections would turn names and Hebrew or Greek words into others.
    request.usesLanguageCorrection = false
    request.recognitionLanguages = ["en-US"]
    try? VNImageRequestHandler(cgImage: image).perform([request])
    return (request.results ?? []).compactMap { seen in
      guard let best = seen.topCandidates(1).first else { return nil }
      let b = seen.boundingBox, box = CGRect(x: b.minX * CGFloat(width), y: (1 - b.maxY) * CGFloat(height), width: b.width * CGFloat(width), height: b.height * CGFloat(height))
      return ["text": best.string, "sure": Double(best.confidence), "box": [box.minX, box.minY, box.width, box.height].map { Double($0) / 2 }, "ink": ink(box)]
    }
  }
}

func plain(_ text: String) -> String { String(text.lowercased().unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }) }
func searchIdentity(_ text: String) -> String {
  text.precomposedStringWithCanonicalMapping
    .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
    .trimmingCharacters(in: .whitespacesAndNewlines)
}

switch command {
// macOS needs half a minute for the first recognition by a new program. It is better spent before anything is open.
case "prepare":
  let page = CGContext(data: nil, width: 400, height: 80, bitsPerComponent: 8, bytesPerRow: 1600, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  page.setFillColor(.white)
  page.fill(CGRect(x: 0, y: 0, width: 400, height: 80))
  NSGraphicsContext.current = NSGraphicsContext(cgContext: page, flipped: false)
  NSAttributedString(string: "In the beginning", attributes: [.font: NSFont.systemFont(ofSize: 32)]).draw(at: CGPoint(x: 20, y: 20))
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = false
  request.recognitionLanguages = ["en-US"]
  try? VNImageRequestHandler(cgImage: page.makeImage()!).perform([request])
  answer(["outcome": CGPreflightScreenCaptureAccess() ? "done" : "no_permission", "detail": request.results?.first?.topCandidates(1).first?.string ?? ""])

case "results", "choose":
  guard background else { fail("a search is only read in the background") }
  requireWindow()
  guard CGPreflightScreenCaptureAccess() else { cleanUp(); answer(["outcome": "no_permission", "detail": "Screen Recording is not allowed"]) }
  guard wait(3, { onDesktop() ? true : nil }) != nil else { elsewhere() }
  let query = value("query")
  guard !plain(query).isEmpty else { fail("a search needs a word") }
  let exactQuery = searchIdentity(query)
  let renderedQuery = input["historyConfirmed"] == "yes" ? exactQuery.replacingOccurrences(of: "\"", with: "") : exactQuery
  // Verify the exact query semantics before treating a panel's rows as its results.
  guard let (field, list, scope) = wait(8, { () -> (CGRect, CGRect, [String])? in
    let all = parts(mainWindow())
    let fields = all.filter {
      guard role($0) == "AXTextField" else { return false }
      let shown = searchIdentity(string($0, "AXValue"))
      return shown == exactQuery || shown == renderedQuery
    }.map(frame)
    guard fields.count == 1 else { return nil }
    let field = fields[0]
    guard let list = all.filter({ role($0) == "AXTextArea" }).map(frame).first(where: { $0.minX <= field.minX && $0.maxX >= field.maxX && $0.minY >= field.maxY - 1 && $0.minY < field.maxY + 40 && $0.height > 150 }) else { return nil }
    return (field, list, all.filter { role($0) == "AXCheckBox" && frame($0).maxY <= field.minY + 2 && frame($0).minY > field.minY - 60 && list.minX <= frame($0).minX && frame($0).maxX <= list.maxX }.map { string($0, "AXTitle") })
  }) else { fail("Logos did not show this search") }
  /** The list when it no longer changes. */
  func settled(_ seconds: Double, unlike: [UInt8]? = nil) -> Part? {
    let until = Date().addingTimeInterval(seconds)
    var before: [UInt8] = []
    while Date() < until && Date() < deadline {
      requireActiveClient()
      guard let whole = picture() else { return nil }
      guard let part = Part(whole, list) else { return nil }
      if part.pixels == before && part.pixels != unlike { return part }
      before = part.pixels
      pause(0.25)
    }
    return nil
  }
  guard let whole = picture(), let head = Part(whole, CGRect(x: list.minX, y: field.minY, width: field.minX - list.minX, height: field.height)) else { fail("the Logos window could not be pictured") }
  let mode = head.lines().compactMap { $0["text"] as? String }.joined(separator: " ")
  if mode.localizedCaseInsensitiveContains("Smart") { answer(["outcome": "smart_search", "detail": "Smart search is active"]) }
  guard mode.localizedCaseInsensitiveContains("Precise") else { answer(["outcome": "search_mode_unknown", "detail": "Precise search could not be verified"]) }
  var pages: [[[String: Any]]] = []
  let until = Date().addingTimeInterval(25)
  var part: Part?
  // While Logos is still searching, the heading of the list has no number.
  while Date() < until {
    part = settled(10)
    guard let part else { break }
    let lines = part.lines()
    if lines.contains(where: { ($0["text"] as? String ?? "").range(of: "[0-9] results?$|[Nn]o results|Results [0-9]", options: .regularExpression) != nil }) { pages.append(lines); break }
    pause(0.4)
  }
  if pages.isEmpty { fail("Logos did not finish this search") }
  // Logos ignores the wheel here, and a click in the scroll bar moves the list to that spot. Each step is shorter than what is in view.
  let first = part?.thumb(), most = min(Int(value("pages")) ?? 1, 10)
  while let first, pages.count < most, let now = part {
    let middle = first.top + first.size / 2 + first.size * 0.75 * CGFloat(pages.count), end = list.height - first.size / 2
    if middle - first.size * 0.75 >= end { break }
    let spot = CGPoint(x: list.maxX - Part.bar, y: list.minY + min(middle, end))
    var next: Part?
    // The first click only wakes the list.
    for _ in 0..<3 where next == nil {
      requireActiveClient()
      guard let window = windowAt(spot) else { break }
      send(.leftMouseDown, spot, to: window); pause(0.03)
      send(.leftMouseUp, spot, to: window); pause(0.2)
      next = settled(1.2, unlike: now.pixels)
    }
    guard let next else { break }
    part = next
    pages.append(next.lines())
  }
  if command == "choose" {
    // The same search gives the same list. The last line of the result proves it, and then a click on the first one opens the book there.
    let heading = plain(value("heading"))
    guard pages.count == most, let from = Double(value("from")), let to = Double(value("to")), from > 0, from < Double(list.height), pages[most - 1].contains(where: { line in
      guard let box = line["box"] as? [Double], let text = line["text"] as? String else { return false }
      return abs(box[1] + box[3] / 2 - to) < 8 && plain(text) == plain(value("line"))
    }), heading.isEmpty || pages[most - 1].contains(where: { line in
      guard let box = line["box"] as? [Double], let text = line["text"] as? String, !plain(text).isEmpty else { return false }
      return abs(box[1] + box[3] / 2 - from) < 8 && heading.hasPrefix(plain(text))
    }) else { fail("the list of results has changed") }
    let before = places(closeButtons()), spot = CGPoint(x: list.minX + 40, y: list.minY + from)
    // The first click can be spent on waking the list.
    for _ in 0..<2 {
      requireCurrentCall()
      guard let window = windowAt(spot) else { break }
      send(.mouseMoved, spot, to: window); pause(0.1)
      requireCurrentCall()
      send(.leftMouseDown, spot, to: window); pause(0.03)
      send(.leftMouseUp, spot, to: window)
      if wait(2.5, { closeButtons().count > before.count ? true : nil }) != nil { break }
    }
    answer(["outcome": "done", "detail": "", "tabs": before.joined(separator: ";")])
  }
  // An absent or unreadable scrollbar is not evidence that the whole list fits.
  let endVerified = (first?.top ?? .infinity) <= 4 && (part?.thumb().map { $0.top + $0.size >= list.height - 4 } ?? false)
  answer(["outcome": "done", "detail": "", "scope": scope, "mode": mode, "pages": pages, "endVerified": endVerified])

default:
  fail("unknown command")
}
`;
