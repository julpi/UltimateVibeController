// Menu bar item for the deck on macOS. The deck starts this helper and keeps its stdin open;
// when the deck exits, stdin closes and the helper quits with it.
//
//   DeckMenu --config <config.json> [--label <launchd label>]   run the menu bar item
//   DeckMenu --render-icon <out.png>                              draw the icon, for checking
//
// Menu: launch at login (launchctl enable/disable of the deck's LaunchAgent), open the config
// file in its default app, and quit (prints "quit" so the deck shuts everything down).
import AppKit

let args = CommandLine.arguments
func arg(_ name: String) -> String? {
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}

// The pad, as a template image: the case, the two round buttons and the knob on top, and the
// 3 x 5 key grid below. Template images follow the menu bar's light or dark look.
func deckIcon() -> NSImage {
  let image = NSImage(size: NSSize(width: 14, height: 18), flipped: true) { _ in
    NSColor.black.set()
    let body = NSBezierPath(roundedRect: NSRect(x: 0.75, y: 0.75, width: 12.5, height: 16.5), xRadius: 2.6, yRadius: 2.6)
    body.lineWidth = 1.2
    body.stroke()
    for x in [3.0, 6.0] { NSBezierPath(ovalIn: NSRect(x: x, y: 2.6, width: 2.0, height: 2.0)).fill() }
    let knob = NSBezierPath(ovalIn: NSRect(x: 8.6, y: 2.2, width: 2.8, height: 2.8))
    knob.lineWidth = 0.9
    knob.stroke()
    for row in 0..<5 {
      for col in 0..<3 {
        let r = NSRect(x: 3.0 + Double(col) * 2.9, y: 6.4 + Double(row) * 2.1, width: 1.9, height: 1.5)
        NSBezierPath(roundedRect: r, xRadius: 0.4, yRadius: 0.4).fill()
      }
    }
    return true
  }
  image.isTemplate = true
  return image
}

if let out = arg("--render-icon") {
  let icon = deckIcon()
  let scale = 8.0
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(14 * scale), pixelsHigh: Int(18 * scale),
                             bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                             colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  NSColor.white.setFill()
  NSRect(x: 0, y: 0, width: 14 * scale, height: 18 * scale).fill()
  icon.draw(in: NSRect(x: 0, y: 0, width: 14 * scale, height: 18 * scale))
  NSGraphicsContext.restoreGraphicsState()
  try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
  exit(0)
}

@discardableResult
func run(_ path: String, _ arguments: [String]) -> (status: Int32, output: String) {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: path)
  p.arguments = arguments
  let pipe = Pipe()
  p.standardOutput = pipe
  p.standardError = pipe
  do { try p.run() } catch { return (-1, "\(error)") }
  let data = pipe.fileHandleForReading.readDataToEndOfFile()
  p.waitUntilExit()
  return (p.terminationStatus, String(data: data, encoding: .utf8) ?? "")
}

final class Menu: NSObject, NSApplicationDelegate {
  let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
  let configPath = arg("--config") ?? ""
  let label = arg("--label")
  let loginItem = NSMenuItem(title: "Launch at Login", action: #selector(toggleLogin), keyEquivalent: "")
  var domain: String { "gui/\(getuid())" }

  func applicationDidFinishLaunching(_ note: Notification) {
    item.button?.image = deckIcon()
    item.button?.toolTip = "Vibe Controller"
    let menu = NSMenu()
    let title = NSMenuItem(title: "Vibe Controller is running", action: nil, keyEquivalent: "")
    title.isEnabled = false
    menu.addItem(title)
    menu.addItem(.separator())
    loginItem.target = self
    // Launch at login needs the LaunchAgent; run by hand, there is nothing to switch.
    if label != nil { menu.addItem(loginItem) }
    let open = NSMenuItem(title: "Open Config File", action: #selector(openConfig), keyEquivalent: ",")
    open.target = self
    menu.addItem(open)
    menu.addItem(.separator())
    let quit = NSMenuItem(title: "Quit Vibe Controller", action: #selector(quitAll), keyEquivalent: "q")
    quit.target = self
    menu.addItem(quit)
    menu.delegate = self
    item.menu = menu

    // The deck holds our stdin; when it goes away, so do we.
    DispatchQueue.global().async {
      while readLine() != nil {}
      DispatchQueue.main.async { NSApp.terminate(nil) }
    }
  }

  // A disabled service is not loaded at the next login; the running deck is left alone.
  func loginEnabled() -> Bool {
    guard let label else { return false }
    let out = run("/bin/launchctl", ["print-disabled", domain]).output
    return !out.contains("\"\(label)\" => disabled") && !out.contains("\"\(label)\" => true")
  }

  @objc func toggleLogin() {
    guard let label else { return }
    run("/bin/launchctl", [loginEnabled() ? "disable" : "enable", "\(domain)/\(label)"])
    loginItem.state = loginEnabled() ? .on : .off
  }

  @objc func openConfig() {
    let fm = FileManager.default
    if !fm.fileExists(atPath: configPath) {
      try? fm.createDirectory(atPath: (configPath as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
      fm.createFile(atPath: configPath, contents: "{}\n".data(using: .utf8))
    }
    // The app set for .json files; a plain text editor if none is.
    if run("/usr/bin/open", [configPath]).status != 0 { run("/usr/bin/open", ["-t", configPath]) }
  }

  @objc func quitAll() {
    print("quit")
    fflush(stdout)
  }
}

extension Menu: NSMenuDelegate {
  func menuWillOpen(_ menu: NSMenu) { loginItem.state = loginEnabled() ? .on : .off }
}

let app = NSApplication.shared
let delegate = Menu()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
