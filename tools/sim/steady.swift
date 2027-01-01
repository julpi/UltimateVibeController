// Added to a copy of DeckMenu.swift by steady.js, right before it runs: clicks in the pad's window as
// a person would and looks at the window all the while, as it is on the screen. An app may look at its
// own windows without asking for a permission.
typealias WindowPicture = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
// By name, as new SDKs leave it out.
let windowPicture = unsafeBitCast(dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage"), to: WindowPicture.self)

// How much of the pad is see-through, in percent, and how see-through the window is. The pad is the
// left 624 of 1234 in the window, however wide that is.
func look(_ id: CGWindowID) -> (missing: Double, alpha: Double, wide: Bool) {
  let info = (CGWindowListCopyWindowInfo([.optionIncludingWindow], id) as? [[String: Any]])?.first
  let shown = info?[kCGWindowIsOnscreen as String] as? Bool ?? false
  let alpha = shown ? info?[kCGWindowAlpha as String] as? Double ?? 0 : 0
  guard let image = windowPicture(.null, 8, id, 1 | 16)?.takeRetainedValue() else { return (100, alpha, false) }
  let h = 200, w = Int(Double(h) * 624 / 1234)
  let all = Int(Double(h) * Double(image.width) / Double(image.height))
  var pixels = [UInt8](repeating: 0, count: w * h)
  pixels.withUnsafeMutableBytes { bytes in
    let c = CGContext(data: bytes.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(),
                      bitmapInfo: CGImageAlphaInfo.alphaOnly.rawValue)
    c?.draw(image, in: CGRect(x: 0, y: 0, width: all, height: h))
  }
  return (Double(pixels.filter { $0 < 128 }.count) * 100 / Double(w * h), alpha, all > w * 3 / 2)
}

func click(_ id: String) -> String { "document.getElementById('\(id)').click()" }
// What is clicked, and what has to come of it: a wide window or not, with the keyboard or not.
struct Step { let name: String; let js: String; let wide: Bool; let keys: Bool }
let keyboardOn = Step(name: "keyboard on", js: click("keyboard"), wide: false, keys: true)
let escape = "window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }))"
let keyboard = [
  keyboardOn, Step(name: "keyboard off", js: click("keyboard"), wide: false, keys: false),
  keyboardOn, Step(name: "Escape", js: escape, wide: false, keys: false),
]
let edit = Step(name: "edit", js: click("edit"), wide: true, keys: false)
let cancel = Step(name: "cancel", js: click("cancel"), wide: false, keys: false)
// More than once, as it may go well by chance.
let beside = [
  Step(name: "? on", js: click("ask"), wide: true, keys: false), Step(name: "? off", js: click("ask"), wide: false, keys: false),
  edit, cancel,
]
let steps = keyboard + beside + beside + beside + [keyboardOn, edit, cancel]
var first = NSRect.zero
func step(_ i: Int, _ usual: Double) {
  guard i < steps.count, let panel = delegate.pad?.panel, let page = delegate.pad?.page else {
    let moved = (delegate.pad?.panel?.frame ?? .zero) == first ? "" : " error: the window is not where it was"
    tell("steady\(moved.isEmpty ? " done" : moved)")
    return
  }
  let id = CGWindowID(panel.windowNumber)
  DispatchQueue.global(qos: .userInteractive).async {
    let start = Date()
    var most = 0.0, least = 1.0, looks = 0, gone = 0, wide = false
    DispatchQueue.main.async { page.evaluateJavaScript(steps[i].js) { _, e in if let e { tell("steady error \(steps[i].name): \(e)") } } }
    while Date().timeIntervalSince(start) < 1 {
      let now = look(id)
      looks += 1
      most = max(most, now.missing - usual)
      least = min(least, now.alpha)
      wide = now.wide
      if now.missing - usual > 3 || now.alpha < 1 { gone += 1 }
    }
    DispatchQueue.main.async {
      let arrived = wide == steps[i].wide && panel.takesKeyboard == steps[i].keys
      let said: [String: Any] = ["step": steps[i].name, "of": steps.count, "arrived": arrived, "missing": most.rounded(), "alpha": least, "looks": looks, "gone": gone, "wide": wide]
      if let json = try? JSONSerialization.data(withJSONObject: said) { tell("steady \(String(data: json, encoding: .utf8)!)") }
      step(i + 1, usual)
    }
  }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
  guard let panel = delegate.pad?.panel else { tell("steady error: no window"); return }
  first = panel.frame
  let usual = look(CGWindowID(panel.windowNumber)).missing
  if usual > 20 { tell("steady error: no picture of the window"); return }
  step(0, usual)
}
// Only one Vibe Controller is in the menu bar at a time (src/only-one.js): this one shows no icon there.
delegate.item.isVisible = false
