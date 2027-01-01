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
let steps: [(String, String)] = [
  ("keyboard on", click("keyboard")), ("keyboard off", click("keyboard")),
  ("keyboard on", click("keyboard")), ("Escape", "window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }))"),
  ("? on", click("ask")), ("? off", click("ask")),
  ("edit", click("edit")), ("cancel", click("cancel")),
  ("keyboard on", click("keyboard")), ("edit with the keyboard", click("edit")), ("cancel", click("cancel")),
]
func step(_ i: Int, _ usual: Double) {
  guard i < steps.count, let panel = delegate.pad?.panel, let page = delegate.pad?.page else { tell("steady done"); return }
  let id = CGWindowID(panel.windowNumber)
  DispatchQueue.global(qos: .userInteractive).async {
    let start = Date()
    var most = 0.0, least = 1.0, looks = 0, gone = 0, wide = false
    DispatchQueue.main.async { page.evaluateJavaScript(steps[i].1) { _, e in if let e { tell("steady error \(steps[i].0): \(e)") } } }
    while Date().timeIntervalSince(start) < 1 {
      let now = look(id)
      looks += 1
      most = max(most, now.missing - usual)
      least = min(least, now.alpha)
      wide = now.wide
      if now.missing - usual > 3 || now.alpha < 1 { gone += 1 }
    }
    let said: [String: Any] = ["step": steps[i].0, "missing": most.rounded(), "alpha": least, "looks": looks, "gone": gone, "wide": wide]
    if let json = try? JSONSerialization.data(withJSONObject: said) { tell("steady \(String(data: json, encoding: .utf8)!)") }
    DispatchQueue.main.async { step(i + 1, usual) }
  }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
  guard let panel = delegate.pad?.panel else { tell("steady error: no window"); return }
  step(0, look(CGWindowID(panel.windowNumber)).missing)
}
