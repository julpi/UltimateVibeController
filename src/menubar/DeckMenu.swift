// Menu bar item for the deck on macOS. The deck starts this helper and keeps its stdin open;
// when the deck exits, stdin closes and the helper quits with it.
//
//   DeckMenu --config <config.json> [--example <sample.json>] [--label <launchd label>]
//   DeckMenu --render-icon <out.png> [--error]                    draw the icon, for checking
//
// The deck writes one line to stdin when its layout breaks or is fixed: "error <why>" turns the
// icon red and shows why in the menu, "ok" puts both back.
//
// Menu: launch at login (launchctl enable/disable of the deck's LaunchAgent), open the config
// file in its default app, and quit (prints "quit" so the deck shuts everything down).
import AppKit

let args = CommandLine.arguments
func arg(_ name: String) -> String? {
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}

// The pad, stylized, as a template image: the rounded case, and the knob as a larger circle on
// its top-right corner (flush with the case's top and right edges), where the case's outline
// stops just short of it. Template images follow
// the menu bar's light or dark look; in the error look it is plain red instead.
func deckIcon(error: Bool = false) -> NSImage {
  let image = NSImage(size: NSSize(width: 12, height: 18), flipped: true) { _ in
    (error ? NSColor.systemRed : NSColor.black).set()
    let body = NSBezierPath(roundedRect: NSRect(x: 0.75, y: 0.75, width: 10.5, height: 16.5), xRadius: 2.6, yRadius: 2.6)
    body.lineWidth = 1.5
    body.stroke()
    // Cut the outline around the knob, leaving a small gap, then draw the knob.
    let knobRect = NSRect(x: 6.0, y: 0.0, width: 6.0, height: 6.0)
    NSGraphicsContext.current?.compositingOperation = .clear
    NSBezierPath(ovalIn: knobRect.insetBy(dx: -0.9, dy: -0.9)).fill()
    NSGraphicsContext.current?.compositingOperation = .sourceOver
    let knob = NSBezierPath(ovalIn: knobRect.insetBy(dx: 0.7, dy: 0.7))
    knob.lineWidth = 1.4
    knob.stroke()
    return true
  }
  image.isTemplate = !error
  return image
}

if let out = arg("--render-icon") {
  let icon = deckIcon(error: args.contains("--error"))
  let scale = 8.0
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(12 * scale), pixelsHigh: Int(18 * scale),
                             bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                             colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  NSColor.white.setFill()
  NSRect(x: 0, y: 0, width: 12 * scale, height: 18 * scale).fill()
  icon.draw(in: NSRect(x: 0, y: 0, width: 12 * scale, height: 18 * scale))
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
  let examplePath = arg("--example")
  let label = arg("--label")
  let errorItem = NSMenuItem(title: "", action: nil, keyEquivalent: "")
  let loginItem = NSMenuItem(title: "Launch at Login", action: #selector(toggleLogin), keyEquivalent: "")
  var domain: String { "gui/\(getuid())" }

  func applicationDidFinishLaunching(_ note: Notification) {
    item.button?.image = deckIcon()
    item.button?.toolTip = "Vibe Controller"
    let menu = NSMenu()
    let title = NSMenuItem(title: "Vibe Controller is running", action: nil, keyEquivalent: "")
    title.isEnabled = false
    menu.addItem(title)
    errorItem.isEnabled = false
    errorItem.isHidden = true
    menu.addItem(errorItem)
    menu.addItem(.separator())
    loginItem.target = self
    // Launch at login needs the LaunchAgent; run by hand, there is nothing to switch.
    if label != nil { menu.addItem(loginItem) }
    let open = NSMenuItem(title: "Open Config File", action: #selector(openConfig), keyEquivalent: ",")
    open.target = self
    menu.addItem(open)
    if examplePath != nil {
      let sample = NSMenuItem(title: "Open Sample Config", action: #selector(openSample), keyEquivalent: "")
      sample.target = self
      menu.addItem(sample)
    }
    menu.addItem(.separator())
    let quit = NSMenuItem(title: "Quit Vibe Controller", action: #selector(quitAll), keyEquivalent: "q")
    quit.target = self
    menu.addItem(quit)
    menu.delegate = self
    item.menu = menu

    // The deck holds our stdin; when it goes away, so do we.
    DispatchQueue.global().async {
      while let line = readLine() {
        DispatchQueue.main.async { self.show(status: line) }
      }
      DispatchQueue.main.async { NSApp.terminate(nil) }
    }
  }

  func show(status line: String) {
    let failed = line.hasPrefix("error ")
    guard failed || line == "ok" else { return }
    let why = failed ? String(line.dropFirst("error ".count)) : ""
    item.button?.image = deckIcon(error: failed)
    item.button?.toolTip = failed ? "Vibe Controller: \(why)" : "Vibe Controller"
    errorItem.title = failed ? "Default layout in use: \(why.count > 90 ? String(why.prefix(89)) + "…" : why)" : ""
    errorItem.isHidden = !failed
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

  // Every setting at its default, refreshed by the deck at each start; edits there are not read.
  @objc func openSample() {
    guard let examplePath else { return }
    if run("/usr/bin/open", [examplePath]).status != 0 { run("/usr/bin/open", ["-t", examplePath]) }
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
