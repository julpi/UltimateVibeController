// Menu bar item for the deck on macOS. The deck starts this helper and keeps its stdin open;
// when the deck exits, stdin closes and the helper quits with it.
//
//   DeckMenu --config <config.json> [--example <sample.json>] [--label <launchd label>]
//   DeckMenu --render-icon <out.png> [--error]                    draw the icon, for checking
//
// The deck writes one line to stdin per change:
//   menu <json>    every text here in the deck's language, and the menus to choose from (Language,
//                  Region): { texts, menus: [{ key, title, items: [{ value, title, example, on }] }], error }
//   error <why>    its layout is broken: the icon turns red and the menu says why; "ok" puts both back
//
// Menu: launch at login (launchctl enable/disable of the deck's LaunchAgent), open the config
// file in its default app, the deck's menus (a choice prints "set <key> <value>"; the deck saves it
// and answers with a new "menu" line), and quit (prints "quit" so the deck shuts everything down).
// Prints "system changed" when the Mac's own language or region changes.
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

// What a "menu" line holds. A menu's key and values are the deck's business: a new menu there needs
// no change here.
struct Content: Decodable {
  struct Item: Decodable { let value: String; let title: String; let example: String?; let on: Bool }
  struct Choice: Decodable { let key: String; let title: String; let items: [Item] }
  let texts: [String: String]
  let menus: [Choice]
  let error: String
}

func tell(_ line: String) {
  print(line)
  fflush(stdout)
}

final class Menu: NSObject, NSApplicationDelegate {
  // Shown until the deck sends its own, and with an older deck, which sends none.
  var texts: [String: String] = [
    "running": "Vibe Controller is running",
    "login": "Launch at Login",
    "config": "Open Config File",
    "sample": "Open Sample Config",
    "quit": "Quit Vibe Controller",
  ]
  func text(_ name: String) -> String { texts[name] ?? "" }
  let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
  let configPath = arg("--config") ?? ""
  let examplePath = arg("--example")
  let label = arg("--label")
  let errorItem = NSMenuItem(title: "", action: nil, keyEquivalent: "")
  let titleItem = NSMenuItem(title: "", action: nil, keyEquivalent: "")
  let loginItem = NSMenuItem(title: "", action: #selector(toggleLogin), keyEquivalent: "")
  let configItem = NSMenuItem(title: "", action: #selector(openConfig), keyEquivalent: ",")
  let sampleItem = NSMenuItem(title: "", action: #selector(openSample), keyEquivalent: "")
  let quitItem = NSMenuItem(title: "", action: #selector(quitAll), keyEquivalent: "q")
  let choicesEnd = NSMenuItem.separator()  // the deck's menus go right above it
  var choiceItems: [NSMenuItem] = []
  var layoutError: String?  // the deck's own sentence for the error, when it sends one
  var domain: String { "gui/\(getuid())" }

  func applicationDidFinishLaunching(_ note: Notification) {
    item.button?.image = deckIcon()
    item.button?.toolTip = "Vibe Controller"
    let menu = NSMenu()
    titleItem.isEnabled = false
    menu.addItem(titleItem)
    errorItem.isEnabled = false
    errorItem.isHidden = true
    menu.addItem(errorItem)
    menu.addItem(.separator())
    loginItem.target = self
    // Launch at login needs the LaunchAgent; run by hand, there is nothing to switch.
    if label != nil { menu.addItem(loginItem) }
    configItem.target = self
    menu.addItem(configItem)
    sampleItem.target = self
    if examplePath != nil { menu.addItem(sampleItem) }
    menu.addItem(choicesEnd)
    quitItem.target = self
    menu.addItem(quitItem)
    showTexts()
    menu.delegate = self
    item.menu = menu

    NotificationCenter.default.addObserver(forName: NSLocale.currentLocaleDidChangeNotification, object: nil, queue: .main) { _ in
      tell("system changed")
    }

    // The deck holds our stdin; when it goes away, so do we.
    DispatchQueue.global().async {
      while let line = readLine() {
        DispatchQueue.main.async { self.show(status: line) }
      }
      DispatchQueue.main.async { NSApp.terminate(nil) }
    }
  }

  func showTexts() {
    titleItem.title = text("running")
    loginItem.title = text("login")
    configItem.title = text("config")
    sampleItem.title = text("sample")
    quitItem.title = text("quit")
  }

  func show(content: Content) {
    texts.merge(content.texts) { _, new in new }
    layoutError = content.error.isEmpty ? nil : content.error
    showTexts()
    guard let menu = item.menu else { return }
    for old in choiceItems { menu.removeItem(old) }
    choiceItems = []
    for choice in content.menus {
      let sub = NSMenu()
      for (i, option) in choice.items.enumerated() {
        let entry = NSMenuItem(title: option.title, action: #selector(choose), keyEquivalent: "")
        entry.target = self
        entry.state = option.on ? .on : .off
        entry.representedObject = "set \(choice.key) \(option.value)"
        if let example = option.example { entry.attributedTitle = withExample(option.title, example) }
        sub.addItem(entry)
        // The first one follows the system; the rest is the list to choose from.
        if i == 0 { sub.addItem(.separator()) }
      }
      let parent = NSMenuItem(title: choice.title, action: nil, keyEquivalent: "")
      parent.submenu = sub
      menu.insertItem(parent, at: menu.index(of: choicesEnd))
      choiceItems.append(parent)
    }
  }

  // A name, and its example in grey, in a column of their own.
  func withExample(_ name: String, _ example: String) -> NSAttributedString {
    let columns = NSMutableParagraphStyle()
    columns.tabStops = [NSTextTab(textAlignment: .left, location: 270)]
    let base: [NSAttributedString.Key: Any] = [.font: NSFont.menuFont(ofSize: 0), .paragraphStyle: columns]
    let out = NSMutableAttributedString(string: name, attributes: base)
    out.append(NSAttributedString(string: "\t\(example)", attributes: base.merging([.foregroundColor: NSColor.secondaryLabelColor]) { $1 }))
    return out
  }

  @objc func choose(_ sender: NSMenuItem) {
    if let line = sender.representedObject as? String { tell(line) }
  }

  func show(status line: String) {
    if line.hasPrefix("menu ") {
      if let content = try? JSONDecoder().decode(Content.self, from: Data(line.dropFirst("menu ".count).utf8)) { show(content: content) }
      return
    }
    let failed = line.hasPrefix("error ")
    guard failed || line == "ok" else { return }
    let why = failed ? String(line.dropFirst("error ".count)) : ""
    item.button?.image = deckIcon(error: failed)
    item.button?.toolTip = failed ? "Vibe Controller: \(why)" : "Vibe Controller"
    let full = layoutError ?? why
    errorItem.title = failed ? (full.count > 115 ? String(full.prefix(114)) + "…" : full) : ""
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
    tell("quit")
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
