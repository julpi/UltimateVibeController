// Menu bar item for the deck on macOS. The deck starts this helper and keeps its stdin open;
// when the deck exits, stdin closes and the helper quits with it.
//
//   DeckMenu --config <config.json> [--example <sample.json>] [--pad <page.html>] [--label <launchd label>]
//   DeckMenu --render-icon <out.png> [--error]                    draw the icon, for checking
//
// The deck writes one line to stdin per change:
//   menu <json>    every text here in the deck's language, and the menus to choose from (Language,
//                  Region): { texts, menus: [{ key, title, items: [{ value, title, example, on }] }], error,
//                  onTop: whether the virtual pad stays over the other windows }
//   pad <json>     for the virtual pad's page, passed on as it is
//   open pad       open the virtual pad, like its menu item
//   error <why>    its layout is broken: the icon turns red and the menu says why; "ok" puts both back
//
// Menu: the virtual pad's window, launch at login (launchctl enable/disable of the deck's
// LaunchAgent), open the config file in its default app, the deck's menus (a choice prints
// "set <key> <value>"; the deck saves it and answers with a new "menu" line), and quit (prints
// "quit" so the deck shuts everything down).
// Prints "pad <json>" for what the virtual pad's page says (src/virtual-pad/index.js), and
// "system changed" when the Mac's own language or region changes.
import AppKit
import UniformTypeIdentifiers
import WebKit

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
  let onTop: Bool?
}

func tell(_ line: String) {
  print(line)
  fflush(stdout)
}

// ---------- the virtual pad ----------
// A panel in the shape of the pad. It never brings this helper to the front, so the app you work in
// stays the one the deck's keys go to, also while the panel has the focus: it then has the keyboard, and
// lends it to that app for what the deck types there. It has it when it opens, and after a click that
// presses nothing (page/pad.js); a click on a button of the pad leaves the keyboard where it is.
final class PadPanel: NSPanel {
  var takesKeyboard = false
  override var canBecomeKey: Bool { takesKeyboard }
  override var canBecomeMain: Bool { false }
}

final class PadPage: WKWebView {
  var pressed: NSEvent?  // the last mouse press, which moving the window needs
  // The first click counts, though the window is never the active one.
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func mouseDown(with event: NSEvent) {
    pressed = event
    window?.orderFrontRegardless()  // another window may be over it
    super.mouseDown(with: event)
  }
}

final class VirtualPad: NSObject, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate {
  static let shape = NSSize(width: 624, height: 1234)  // src/virtual-pad/drawing.js
  let file: URL
  var panel: PadPanel?
  var page: PadPage?
  var isOpen: Bool { panel != nil }

  // Over the other windows, or among them as any other.
  var onTop = true { didSet { if onTop != oldValue { arrange() } } }
  func arrange() {
    panel?.level = onTop ? .floating : .normal
    panel?.collectionBehavior = onTop ? [.canJoinAllSpaces, .fullScreenAuxiliary] : [.managed]
  }

  init(file: URL) { self.file = file }

  // Edit mode needs room beside the pad (page/edit.js): the window grows to the right, or to the left
  // where the screen ends, and is as it was afterwards. That size is not the one to remember.
  // `size`: what it was, to the pixel, or it would creep along with every change. `shift`: how far to
  // the left it went for the room.
  var narrow: (size: NSSize, shift: CGFloat)?
  var drawn = VirtualPad.shape  // what the page is drawn for now
  func reshape(_ shape: NSSize) {
    guard let panel, shape != drawn else { return }
    drawn = shape
    let wide = shape.width > Self.shape.width
    let now = panel.frame
    let was = narrow ?? (now.size, 0)
    var size = was.size
    var x = now.minX + was.shift
    narrow = nil
    if wide {
      let screen = (panel.screen ?? NSScreen.main)?.visibleFrame ?? now
      size.width = (size.height * shape.width / shape.height).rounded()
      if size.width > screen.width { size = NSSize(width: screen.width, height: screen.width * shape.height / shape.width) }
      let left = x
      x = max(screen.minX, min(left, screen.maxX - size.width))
      narrow = (was.size, left - x)
      panel.setFrameAutosaveName("")
    }
    // The limits come after the new size. While they are changed first, the page is drawn at the
    // smallest one for a moment.
    panel.setFrame(NSRect(x: x, y: now.maxY - size.height, width: size.width, height: size.height), display: true)
    panel.contentAspectRatio = shape
    panel.contentMinSize = NSSize(width: 200 * shape.width / Self.shape.width, height: 200 * Self.shape.height / Self.shape.width)
    if !wide { panel.setFrameAutosaveName("VirtualPad") }
    panel.invalidateShadow()
  }

  // A picture for a key: the page gets its path.
  func choose(control: String, field: String) {
    let open = NSOpenPanel()
    open.allowedContentTypes = [.png, .jpeg, .svg]
    ask(with: open) { [weak self] path in
      if let json = Self.json(["op": "chosen", "control": control, "field": field, "path": path]) { self?.toPage(json) }
    }
  }

  // A file to save a configuration in, or to load one from. The deck reads and writes it.
  func chooseFile(_ what: String, name: String) {
    let panel: NSSavePanel
    if what == "saveFile" {
      panel = NSSavePanel()
      panel.nameFieldStringValue = name.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
    } else {
      panel = NSOpenPanel()
    }
    panel.allowedContentTypes = [.json]
    ask(with: panel) { path in
      if let json = Self.json(["op": "edit", "do": what, "path": path]) { tell("pad \(json)") }
    }
  }

  static func json(_ message: [String: String]) -> String? {
    (try? JSONSerialization.data(withJSONObject: message)).flatMap { String(data: $0, encoding: .utf8) }
  }

  // A dialog needs this helper in front while it is open. The app that was there comes back after it.
  var asking = false
  func ask(with dialog: NSSavePanel, then done: @escaping (String) -> Void) {
    if asking { return }
    asking = true
    let front = NSWorkspace.shared.frontmostApplication
    dialog.level = .modalPanel
    if #available(macOS 14, *) { NSApp.activate() } else { NSApp.activate(ignoringOtherApps: true) }
    dialog.begin { [weak self] answer in
      self?.asking = false
      front?.activate()
      if answer == .OK, let path = dialog.url?.path { done(path) }
    }
  }

  // A press with a modifier runs once the modifier is let go: what the deck then types in the app would
  // be another shortcut with it. Held for long, it is given up. The deck hears of the press at once, to
  // know what it was for when its end comes.
  var presses = 0
  func press(_ message: [String: Any]) {
    func up() -> Bool { CGEventSource.flagsState(.combinedSessionState).isDisjoint(with: [.maskShift, .maskAlternate]) }
    let now = up()
    var message = message
    presses += 1
    let n = presses
    if !now { message["wait"] = n }
    guard let data = try? JSONSerialization.data(withJSONObject: message), let json = String(data: data, encoding: .utf8) else { return }
    tell("pad \(json)")
    if now { return }
    let start = Date()
    Timer.scheduledTimer(withTimeInterval: 0.02, repeats: true) { [weak self] timer in
      let late = self?.isOpen != true || Date().timeIntervalSince(start) > 5
      guard late || up() else { return }
      timer.invalidate()
      tell("pad {\"op\":\"pressed\",\"wait\":\(n),\"on\":\(!late)}")
    }
  }

  func open() {
    if let panel { panel.orderFrontRegardless(); keyboard(true); return }
    let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1200, height: 800)
    let height = min(620, screen.height - 40)
    let size = NSSize(width: (height * Self.shape.width / Self.shape.height).rounded(), height: height)
    let frame = NSRect(x: screen.maxX - size.width - 24, y: screen.minY + 24, width: size.width, height: size.height)
    let panel = PadPanel(contentRect: frame, styleMask: [.borderless, .resizable, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    panel.hidesOnDeactivate = false
    panel.animationBehavior = .none  // see keyboard()
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.contentAspectRatio = Self.shape
    panel.contentMinSize = NSSize(width: 200, height: 200 * Self.shape.height / Self.shape.width)
    panel.delegate = self
    // Where it was last time, unless that screen is gone.
    panel.setFrameUsingName("VirtualPad")
    panel.setFrameAutosaveName("VirtualPad")
    if !NSScreen.screens.contains(where: { $0.visibleFrame.intersects(panel.frame.insetBy(dx: 40, dy: 40)) }) { panel.setFrame(frame, display: false) }

    let settings = WKWebViewConfiguration()
    settings.websiteDataStore = .nonPersistent()
    settings.userContentController.add(self, name: "pad")
    let page = PadPage(frame: NSRect(origin: .zero, size: panel.frame.size), configuration: settings)
    page.autoresizingMask = [.width, .height]
    page.setValue(false, forKey: "drawsBackground")  // only the pad itself, no white around it
    page.navigationDelegate = self
    page.loadFileURL(file, allowingReadAccessTo: file)
    panel.contentView = page
    self.panel = panel
    self.page = page
    arrange()
    panel.orderFrontRegardless()
    keyboard(true)
  }

  func close() {
    guard let panel else { return }
    reshape(Self.shape)
    self.panel = nil
    page?.configuration.userContentController.removeScriptMessageHandler(forName: "pad")
    page = nil
    panel.delegate = nil
    panel.setFrameAutosaveName("")
    panel.close()
    lent = nil
    tell("pad {\"op\":\"close\"}")
  }

  // The keyboard goes back to the app in front when the panel leaves the screen, and only then: it is
  // put back at once, without the keyboard. An animation would show that as a fade.
  func keyboard(_ on: Bool) {
    guard let panel, let page, panel.takesKeyboard != on else { return }
    panel.takesKeyboard = on
    if on {
      panel.orderFrontRegardless()
      panel.makeKeyAndOrderFront(nil)
      panel.makeFirstResponder(page)
    } else if panel.isKeyWindow {
      panel.orderOut(nil)
      panel.orderFrontRegardless()
    }
    sayKeyboard()
  }
  func sayKeyboard() {
    let message = "{\"op\":\"keyboard\",\"on\":\(panel?.takesKeyboard == true)}"
    toPage(message)
    tell("pad \(message)")
  }

  // The keyboard is with the app in front for what the deck types. Meanwhile you may click elsewhere,
  // change to another app or write in this one, and then it is yours: the panel does not take it again,
  // or the rest of what you write would press the pad's keys.
  var lent: (app: pid_t?, clicks: Any?, clicked: Bool, typed: UInt32)? {
    didSet { if lent == nil, let clicks = oldValue?.clicks { NSEvent.removeMonitor(clicks) } }
  }
  // How many keys went down on a real keyboard, which ones nobody learns. What programs type, as the
  // deck does, is not in it. 0: the Mac does not say, and then the panel does not take the keyboard.
  var typedByHand = { CGEventSource.counterForEventType(.hidSystemState, eventType: .keyDown) }
  func lend() {
    guard panel?.takesKeyboard == true else { sayKeyboard(); return }
    lent = nil
    let clicks = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown]) { [weak self] _ in self?.lent?.clicked = true }
    lent = (NSWorkspace.shared.frontmostApplication?.processIdentifier, clicks, false, typedByHand())
    keyboard(false)
  }
  // `app`: the one the deck typed in, which that may have brought to the front.
  func takeBack(_ app: String?) {
    let front = NSWorkspace.shared.frontmostApplication
    let same = front?.processIdentifier == lent?.app || (app != nil && (front?.bundleIdentifier == app || front?.localizedName == app))
    let typed = typedByHand()
    let mine = lent != nil && lent?.clicked == false && same && typed > 0 && typed == lent?.typed
    lent = nil
    if mine { keyboard(true) } else { sayKeyboard() }
  }
  // You clicked another window.
  func windowDidResignKey(_ note: Notification) { keyboard(false) }

  // A key went down here and the keyboard has gone back since: its release is not sent to this window
  // any more, so it is looked up.
  func watch(control: String, key: CGKeyCode) {
    Timer.scheduledTimer(withTimeInterval: 0.03, repeats: true) { [weak self] timer in
      if self?.isOpen == true, CGEventSource.keyState(.combinedSessionState, key: key) { return }
      timer.invalidate()
      self?.toPage("{\"op\":\"released\",\"control\":\"\(control)\"}")
    }
  }

  func toPage(_ json: String) { page?.evaluateJavaScript("window.pad && pad.receive(\(json))") }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let m = message.body as? [String: Any], let op = m["op"] as? String else { return }
    switch op {
    case "drag": if let press = page?.pressed { panel?.performDrag(with: press) }
    case "keyboard":
      if m["lent"] != nil { lend() } else if m["back"] != nil { takeBack(m["app"] as? String) } else { lent = nil; keyboard(m["on"] as? Bool ?? false) }
    // Loaded, or loaded anew: it knows nothing of the keyboard yet.
    case "open": tell("pad {\"op\":\"open\"}"); sayKeyboard()
    case "watch": if let control = m["control"] as? String, let key = m["key"] as? Int { watch(control: control, key: CGKeyCode(key)) }
    case "close": close()
    case "shape": if let w = m["width"] as? Double, let h = m["height"] as? Double, w > 0, h > 0 { reshape(NSSize(width: w, height: h)) }
    case "press": press(m)
    case "file": if let what = m["do"] as? String { chooseFile(what, name: m["name"] as? String ?? "") }
    case "choose": if let control = m["control"] as? String, let field = m["field"] as? String { choose(control: control, field: field) }
    default:
      if let data = try? JSONSerialization.data(withJSONObject: m), let json = String(data: data, encoding: .utf8) { tell("pad \(json)") }
    }
  }

  func webView(_ page: WKWebView, didFinish navigation: WKNavigation!) { panel?.invalidateShadow() }
  // It says "open" again once it is loaded, and gets its faces anew.
  func webViewWebContentProcessDidTerminate(_ page: WKWebView) { reshape(Self.shape); page.loadFileURL(file, allowingReadAccessTo: file) }
  func webView(_ page: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    decisionHandler(action.request.url == file ? .allow : .cancel)
  }
}

final class Menu: NSObject, NSApplicationDelegate {
  // Shown until the deck sends its own, and with an older deck, which sends none.
  var texts: [String: String] = [
    "running": "Vibe Controller is running",
    "pad": "Virtual Pad",
    "onTop": "Virtual Pad Always on Top",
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
  let pad = arg("--pad").map { VirtualPad(file: URL(fileURLWithPath: $0)) }
  let padItem = NSMenuItem(title: "", action: #selector(togglePad), keyEquivalent: "")
  let onTopItem = NSMenuItem(title: "", action: #selector(toggleOnTop), keyEquivalent: "")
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
    padItem.target = self
    if pad != nil {
      menu.addItem(padItem)
      onTopItem.target = self
      menu.addItem(onTopItem)
      menu.addItem(.separator())
    }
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
    padItem.title = text("pad")
    onTopItem.title = text("onTop")
    loginItem.title = text("login")
    configItem.title = text("config")
    sampleItem.title = text("sample")
    quitItem.title = text("quit")
  }

  func show(content: Content) {
    texts.merge(content.texts) { _, new in new }
    layoutError = content.error.isEmpty ? nil : content.error
    if let onTop = content.onTop { pad?.onTop = onTop }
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
    if line.hasPrefix("pad ") {
      pad?.toPage(String(line.dropFirst("pad ".count)))
      return
    }
    if line == "open pad" {
      pad?.open()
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

  @objc func togglePad() {
    guard let pad else { return }
    if pad.isOpen { pad.close() } else { pad.open() }
  }

  // The deck saves it and says it back.
  @objc func toggleOnTop() {
    guard let pad else { return }
    pad.onTop.toggle()
    tell("set virtualPadOnTop \(pad.onTop)")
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
  func menuWillOpen(_ menu: NSMenu) {
    loginItem.state = loginEnabled() ? .on : .off
    padItem.state = pad?.isOpen == true ? .on : .off
    onTopItem.state = pad?.onTop == true ? .on : .off
  }
}

let app = NSApplication.shared
let delegate = Menu()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
