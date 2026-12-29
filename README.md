<div align="center">

# Ultimate Vibe Controller

### The Ultimate Vibe Controller: See all your Claude Code, Codex Desktop, and Antigravity sessions on a physical deck. Never touch your keyboard or alt-tab again.

<img src="docs/deck.webp" width="430" alt="The deck running: a finished session in green, ALL CLEAR on the alerts key, reasoning on high, and the model showing opus 5">

</div>

---

You run a lot of Claude, Codex, and Antigravity sessions. One is building, one is waiting on your
approval, one died twenty minutes ago and you haven't noticed.

This puts all of them on a macro pad. One key per session, colour-coded, so you know the state
of every one at a glance:

| | |
|---|---|
| 🔵 Blue, moving dots | Working |
| 🟡 **Yellow** | **Needs you.** Permission card, question, or a plan to approve |
| 🟢 Green | Done |
| ⚪ Grey | Done, and you've looked at it |
| 🔴 Red | Error |
| ⬛ Dashed | Empty slot |

Look at a key, tap it, and you're in that session. Easy peasy. No window switching, no alt-tab
archaeology.

If you use **Claude Desktop**, **OpenAI Codex Desktop**, and/or **Google Antigravity**, the deck
automatically follows whichever app is in front (and stays on whichever one you used last when
another window is focused). Each app keeps its own sticky slot layout, and the Page key + top strip
show whether the deck is currently driving **CLAUDE**, **CODEX**, or **ANTIGRAVITY**.

- **How slot jumping works:** Claude and Codex support direct deep links
  (`claude://code/continue?session=...` and `codex://threads/...`), so tapping a slot or **New**
  switches silently in the background. Antigravity doesn't expose a deep link for jumping to an
  existing conversation ID, so tapping an Antigravity slot opens its Conversations picker
  (`Ctrl+K`), types the title, and presses `Enter` (and **New** while filtered to a project opens
  `Ctrl+Shift+K`, types the project name, and presses `Enter`).

It drives the pad over raw USB HID, so the vendor's software is not installed and not running.

## What each key does

The top strip labels the two round buttons and the knob. The grid is six session slots and
nine controls.

<img src="docs/cheatsheet.png" width="600" alt="Cheat sheet: what a press and a hold do on every key, round button and the knob, in the default layout">

The same, with each app's keystrokes (regenerate the picture with `node tools/cheatsheet.js`):

| Key | Tap | Hold |
|---|---|---|
| **Slots 1-6** | Jump to that session (`claude://`, `codex://`, or Antigravity `Ctrl+K`) | Hide it until it does something new |
| **New** | New session in the current project's folder | |
| **Approve** | Approve the open card (Claude: `Ctrl+Enter`, Codex: `Enter`, Antigravity: `Alt+Enter`) | |
| **Reject** | Deny it (Claude/Codex: `Esc`, Antigravity: `Alt+Shift+Backspace`) | Clear the message box |
| **Ship** | Types `push` | |
| **Needs you** | Jump to whoever has waited longest (optional scroll to the bottom: set a key in `claudeShortcuts.bottom`) | |
| **Project** | Next of your 5 recent projects | Back to all projects |
| **Model** | Cycle models (Claude / Codex) or open model selector (Antigravity: `Ctrl+/`) | Back to default model |
| **Plan** | Types `/plan` | `/code-review` (Claude), `/review` (Codex), `/boost` (Antigravity) |
| **Page** | Slots 1-6 / 7-12 | Cycle auto → Claude → Codex → Antigravity → remote PCs (only apps that are running) |
| **Voice** (round) | Tap to start talking, tap again to send (Claude: `Ctrl+D`, Codex: `Ctrl+Shift+D`, Antigravity: `Ctrl+M`). Tap twice for a [voice call](#voice-calls) (Claude on macOS) | Push-to-talk: talk while it is down, let go to send. While already listening: send, with extra time to finish |
| **Stop** (round) | Halt the agent (Claude: `Esc`, Codex: double `Esc`, Antigravity: `Ctrl+D`) | |
| **Knob** | Turn: reasoning low → max (Claude/Codex), applied once the knob rests (`effortApplyMs`). Same colours in every app: grey, green, amber, red, and purple for the model's top level; hollow bars mean not applied yet · Press: nothing for now | |

## Setup

You need **Node 20+** (**Node 24+** for Codex and Antigravity SQLite reading), **Windows** or
**macOS**, any of the **Claude**, **Codex**, or **Antigravity** desktop apps, and a VSD N1 /
MiraBox Stream Dock N1 (USB `5548:1002`). The steps below are for Windows; see [macOS](#macos) for
the Mac (macOS currently ships with Claude Desktop tested).

```powershell
git clone https://github.com/DandanITman/UltimateVibeController
cd UltimateVibeController
npm install
```

**1. Check the hardware talks.** Draws a numbered grid on the pad.

```powershell
node tools/selftest.js
```

Is "1" on the top-left key, and does each number fill its key? If not, see
[Tuning](#tuning) below. If the screens stay on the pad's built-in calculator, that's
covered in [Troubleshooting](#troubleshooting).

**2. Install the status hooks.** This is what makes the slots live.

- **Claude Code:** Copy [`hooks/claude-deck-hook.mjs`](hooks/claude-deck-hook.mjs) to
  `~/.claude/hooks/` and register it in `~/.claude/settings.json` for these events:

  ```
  SessionStart  UserPromptSubmit  PreToolUse  PostToolUse  PostToolUseFailure
  PermissionRequest  PermissionDenied  Stop  StopFailure  SessionEnd  Notification
  ```

- **Codex Desktop:** Run `.\install.ps1 -InstallCodexHook` below, which copies
  [`hooks/codex-deck-hook.mjs`](hooks/codex-deck-hook.mjs) to `~/.codex/hooks/` and merges it into
  `~/.codex/hooks.json` without touching your existing hooks. If Codex prompts you to trust the new
  hook, approve it under **Settings → Hooks**.

- **Antigravity App:** Run `.\install.ps1 -InstallAntigravityHook` below, which copies
  [`hooks/antigravity-deck-hook.mjs`](hooks/antigravity-deck-hook.mjs) to `~/.gemini/config/hooks/`
  and registers `"vibe-controller"` in `~/.gemini/config/hooks.json` without touching your existing
  hooks.

**3. Run it.**

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
# or also install/merge the Codex and/or Antigravity hooks:
powershell -ExecutionPolicy Bypass -File .\install.ps1 -InstallCodexHook -InstallAntigravityHook
```

Starts now and at every login, no console window. Remove with `.\install.ps1 -Uninstall`.

## macOS

Same pad, same hook, same keys. Only the key sender, the paths and the autostart differ.

**1. Install and check the hardware.**

```bash
git clone https://github.com/DandanITman/UltimateVibeController
cd UltimateVibeController
npm install
node tools/selftest.js
```

Check the same things as on Windows: the numbered grid, the brightness ramp, and your key
presses in the output.

**2. Install the status hook.** Copy `hooks/claude-deck-hook.mjs` to `~/.claude/hooks/` and
register it in `~/.claude/settings.json` for the same events as on Windows. Use the absolute
path to `node`, because Claude may not run hooks with your shell's `PATH`:

```json
{ "type": "command", "command": "/path/to/node \"$HOME/.claude/hooks/claude-deck-hook.mjs\"", "async": true, "timeout": 5 }
```

**3. Run it at login.**

```bash
./install.sh
```

This installs a LaunchAgent (`~/Library/LaunchAgents/com.vibecontroller.deck.plist`) that
starts the deck now and at every login, and restarts it if it exits. Remove it with
`./install.sh --uninstall`.

**4. Grant Accessibility.** The action keys press keys in Claude through System Events. Turn
on the `node` binary that `install.sh` printed in System Settings > Privacy & Security >
Accessibility. If you run the deck or `tools/try-key.js` from a terminal, that terminal needs
Accessibility too.

The deck keeps its config and log in `~/Library/Application Support/ClaudeDeck/`.

### Remote Control sessions (`claude rc`), macOS

Sessions that `claude rc` starts have no window to type into, so the deck reaches them through a
Claude Code plugin in this repo, [`plugin/`](plugin): commands go straight to one session, with
Claude Desktop open or closed. Install it for one project folder:

```bash
claude plugin marketplace add /path/to/UltimateVibeController --scope local
claude plugin install deck-link@vibe-controller --scope local
```

or leave out `--scope local` to have it in every folder. It does nothing in other kinds of session.

- An rc session takes a slot like any other, with an **RC** tag. Tap it and the action keys drive
  it: the tag and a ring turn white. Tap a desktop session, or bring the Claude app to the front, to
  go back. With Claude Desktop closed, a single rc session is picked for you; with several, tap one.
- **Approve** and **Reject** show the tool, what it wants to do, and the session. They answer
  that one request, and you can still answer it on the phone instead: the first answer counts. Long
  commands are cut on the key; the phone shows them whole. Questions and plans only show as
  "needs you": answer those on the phone.
- **Stop**, **Model**, **Effort** and **Ship** work as usual. **Plan** asks in words, because
  these sessions have no `/plan`. Model and effort changes last for that session, and wait for the
  running turn to end. **Voice** is not available, and **New** still opens a desktop session.

`tools/trial.sh start` runs the deck from this checkout instead of the installed one, `stop` goes
back; so does logging out.

## Menu bar

While the deck runs, a small pad icon sits in the menu bar. Its menu has:

- **Launch at Login**: on by default. Off runs `launchctl disable` on the deck's LaunchAgent, so it
  is not started at the next login; the running deck is left alone.
- **Open Config File**: opens `config.json` in the app set for `.json` files (a text editor if
  none is), creating it if missing.
- **Open Sample Config**: opens `config.example.json`, every setting at its default, copied next to
  `config.json` each time the deck starts. Copy the lines you want into `config.json`; edits to the
  sample itself are not read.
- **Quit Vibe Controller**: unloads the LaunchAgent (so it is not restarted), puts the pad to
  sleep and removes the icon. Start it again by logging in again, or with
  `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.vibecontroller.deck.plist`.

The icon is a small Swift helper (`src/menubar/DeckMenu.swift`), compiled with `swiftc` (Xcode
Command Line Tools) into the deck folder the first time the deck starts, and again whenever the
source changes. Set `"menubar": false` in `config.json` to go without it.

### Mac shortcuts

The Mac app does not answer to the Windows shortcuts. The deck sends these instead:

| Key | Mac | Notes |
|---|---|---|
| Approve | `Cmd+Enter`, twice | Claude ignores the first press after a card appears, and any press while the message box holds text |
| Reject | `Cmd+.` | `Esc` does not deny a tool card on the Mac |
| Stop | `Esc` | |
| Voice | `Cmd+D` | |
| Reject (hold) | `Cmd+A`, `Backspace` | |

`node tools/try-key.js '#.'` sends one shortcut to Claude after a 3 s countdown, to test it.
The argument is a SendKeys string: `^` Ctrl, `+` Shift, `%` Option, `#` Cmd, plus
`{WAIT 450}` for a pause.

If you changed one of these shortcuts in Claude's settings (dictation, for example), set
`claudeShortcuts` in the config to match: see [Tuning](#tuning).

## Dictating prompts

There are two ways to use **Voice**:

- **Tap to start and stop**: tap it, talk, tap it again. The second tap stops dictation and hits
  Enter for you.
- **Push-to-talk**: hold it down, talk, let go. Letting go stops dictation and hits Enter. There is
  no time limit on the hold.

Dictation starts the moment the button goes down, so both begin the same way; a press shorter than
0.7 s counts as a tap. The strip screen above it turns red and says LISTENING while recording, so
you can see the state rather than guess.

For a long prompt started with a tap, **hold** the button to finish instead of tapping it. That
waits an extra second and a half before pressing Enter, so a transcript that is still catching up
has time to land.

Your words go into Claude's, Codex's, or Antigravity's composer through each app's built-in
dictation, so you can say anything, slash commands included.

Still sending too early? Raise `voiceSendMs` (second tap, or push-to-talk let go) or
`voiceHoldSendMs` (second press held) in the config.

Push-to-talk works on any key or round button whose `single` is `voice.toggle` and whose `long` is
`voice.send-slow` or left out. Set `long` to `none` to turn it off. A `double` or `triple` on the
same button does not delay the start: dictation starts on the first press, and is stopped without
sending when the double or triple runs.

## Voice calls

Tap **Voice** twice quickly to start a spoken conversation with the Claude session on screen
(the app's **Talk to Claude** button), and twice again to end it. macOS only.

The first tap starts dictation as usual; the second one stops it, sends nothing and starts the
call. While you are dictating, a tap still stops and sends at once.

The app has no shortcut for this, so the deck finds the button by its accessibility name and
presses it. If Anthropic renames it, change the names at the top of
[`src/call-button-mac.jxa`](src/call-button-mac.jxa); the deck's log lists the voice-like buttons
it saw when none matched.

## Choosing what Voice does

Every part of the Voice button can be changed in `config.json`, without a restart. The button is
`round1` in the [`layout`](#layout) section; the same lines work on any key. Pick one:

| Setup | `round1` |
|---|---|
| Tap or hold to dictate, double press for a call (default) | `{ "face": "voice", "single": "voice.toggle", "double": "voice.call", "long": "voice.send-slow" }` |
| Click for a call, hold to dictate | `{ "face": "voice", "single": "voice.call", "long": "voice.hold" }` |
| The same, with a double press for hands-free dictation | `{ "face": "voice", "single": "voice.call", "double": "voice.toggle", "long": "voice.hold" }` |
| Click to dictate, hold for a call | `{ "face": "voice", "single": "voice.toggle", "long": "voice.call" }` |
| Dictation only | `{ "face": "voice", "single": "voice.toggle", "long": "voice.send-slow" }` |

For example:

```json
{ "layout": { "version": 1, "controls": {
  "round1": { "face": "voice", "single": "voice.call", "long": "voice.hold" }
} } }
```

With a click for a call, a click also sends a dictation that is on, and in an app without calls it
is plain Voice. A double press on such a button makes the click wait `tapWindowMs` first.

The timings, in milliseconds:

- `tapWindowMs` (350): how close together the presses of a double are, on every control.
- `voiceHoldStartMs` (250): with `voice.hold` under a call, how long the button is down before
  dictation starts. Let go before 0.7 s, it is a click: that dictation is dropped, not sent.
- `voiceSendMs` (1000) and `voiceHoldSendMs` (2500): the wait before Enter, for the text to land.

## Tuning

Everything lives in `%LOCALAPPDATA%\ClaudeDeck\config.json` (on macOS,
`~/Library/Application Support/ClaudeDeck/config.json`). All optional.
[`config.example.json`](config.example.json) lists every setting at its default (macOS values for
the shortcuts); `npm run check:config` fails if it drifts from the code, so run it after adding or
changing a setting.

```json
{
  "brightness": 70,
  "keyPx": 96,
  "stripPx": 80,
  "slotScheme": "identity",
  "windowHours": 12,
  "projectCount": 5,
  "effortApplyMs": 700,
  "voiceSendMs": 1000,
  "voiceHoldSendMs": 2500,
  "voiceHoldStartMs": 250
}
```

- **`keyPx`** — key image size. 96 comes from the vendor's N1 class; other drivers claim 100.
  If your art looks cropped or small, try the other.
- **`slotScheme`** — `identity` means slot 1 is top-left. If your images land on the wrong
  rows, use `flip-rows`.
- **`windowHours`** — how far back a session counts as current.
- **`holdCancelMs`**: keys with a hold carry a short bar inside their right edge (in the key's
  border colour, grey otherwise). It lights once a press has become a hold (0.7 s) and fades
  again past this time (default `5000`); releasing after that does nothing, so a long press
  is a way to change your mind.
- **`dimUnavailable`**: draw keys that can do nothing right now under a black veil of this
  opacity, from 0 to 1 (try `0.6`); 0 or unset turns it off. Approve and Reject dim when no
  session is waiting on you, Stop when none is working, Needs you when nothing needs you, and
  Project when there are no projects. Dimmed keys still respond to presses.
- **`pageCycle`**: which apps holding Page cycles through. `"all"` (the default) offers every
  supported app; `"running"` offers only the ones that are open (on macOS the list follows apps
  opening and quitting; on Windows it is checked once a minute). On a closed app (macOS), New opens
  it first and waits for it to load; Voice opens it, and dictation starts on the next press.
- **Model and effort on a closed app (macOS)**: while an app is closed, the Model key and the
  knob keep your pick (shown as NEXT SESSION / yellow), and the deck remembers the last model and
  effort it saw in each app (`state/deck-picks.json`). New or Voice on a closed app opens it on a
  new session, applies them (Claude, as `/model` and `/effort`), and for Voice starts dictation
  last; the Voice strip shows OPENING until then.
- **`codexShortcuts`**: override the keys sent to the Codex app, as SendKeys strings (`^` Ctrl,
  `+` Shift, `%` Alt/Option, `#` Cmd on macOS): `focus` (put the cursor in the message box; none
  on macOS), `clear`, `dictate`, `recentModels`. `""` turns a step off.
- **`layout`**: what every key, round button and knob gesture does, and what each key shows.
  See [Layout](#layout) below.
- **`gestures`** (older, still read): per action, e.g. `{ "gestures": { "plan": { "double": "ship" } } }`
  binds a double press on whichever key shows Plan. It applies to every control the `layout`
  section does not set; prefer `layout`.
- **`codexModels`** — optional array of Codex model slugs (e.g. `["gpt-5.3-codex", "gpt-5-mini"]`)
  to override the automatic list read from `~/.codex/models_cache.json`.
- **`claudeShortcuts`**: overrides for the keys the deck sends to Claude, for when you
  changed a shortcut in Claude's settings. Keys are `approve`, `reject`, `clear` (Reject
  held), `stop` and `dictate`; values are SendKeys strings, as for `tools/try-key.js`. For
  example, if Claude's dictation shortcut is Option+Cmd+D:
  `"claudeShortcuts": { "dictate": "%#d" }`. Read on every press, so no restart is needed.

### Layout

The pad's layout lives in the `layout` section of `config.json`, next to the other settings.
List only the controls you want to change: each one listed replaces that control's default as a
whole, and every other control keeps the default
([`src/default-layout.json`](src/default-layout.json), also in full in `config.example.json`).
The deck picks up a saved change at once; no restart.

```json
{
  "layout": {
    "version": 1,
    "controls": {
      "key7":  { "face": "approve", "single": "approve" },
      "key8":  { "face": "new", "single": "new" },
      "key14": { "face": "plan", "single": "plan", "double": "ship", "long": "code-review" },
      "knob":  { "triple": "fireworks", "double": "next", "left": "effort.down", "right": "effort.up" }
    }
  }
}
```

- **Controls**: `key1` ... `key15` (3 columns x 5 rows, top-left first, left to right),
  `round1` and `round2` (the round buttons), `knob`, and `strip1` ... `strip3` (the small screens
  above: a face only; `strip1` sits above `round1`, `strip2` above `round2`, `strip3` above the
  knob, and each shows the hold mark and greying of the control below it).
- **Gestures**: `single`, `double`, `triple`, `long` (held past 0.7 s, let go before
  `holdCancelMs`), and for the knob also `left` and `right` (one per detent). Each takes an action
  name (the list is in [`src/actions.js`](src/actions.js)); `null` or a missing gesture does
  nothing. A tap count with no binding falls back to the nearest bound one below it (a triple on a
  key with only a double is a double), and taps beyond a key's highest count are absorbed. A long
  press never becomes a tap. A key acts as soon as it reaches its highest bound count (single-only
  keys at once); taps count while they come within `tapWindowMs` (350 ms) of each other.
- **`face`**: what the key shows: `slot`, `new`, `approve`, `reject`, `ship`, `plan`, `voice`,
  `stop`, `model`, `effort`, `next`, `page`, `project` or `blank` (strips: `voice`, `stop`,
  `effort`, `blank`). Left out, it is the face of the key's single action. The hold mark appears
  when `long` is bound; greying out follows the single action.
- **`slot`**: the session slot (1, 2, ...) a `slot` face shows and the slot actions act on. Page 2
  adds the highest slot number any control reaches on page 1 (6 by default); the Page key shows
  the ranges. Sessions only take slots a key shows (up to `slotCount`); the rest count as
  overflow on the Page key. A `slot` on a control that neither shows nor acts on a slot is ignored.
- **`null`** for a control leaves it dark and doing nothing.
- **Mistakes never stop the deck**: an unknown control, action or face, or a missing slot number,
  is logged in `deck.log` by name and only that part is dropped. While `config.json` is not valid
  JSON (half saved, a stray comma), the last layout that was stays in force.

## Troubleshooting

**The pad shows a calculator and ignores everything.** It's in the wrong mode. The deck
handles this, but if you're writing your own: `CONNECT` must be sent **before** `MOD`. See
the notes below, this one is nasty.

**Keys are blank.** Check `%LOCALAPPDATA%\ClaudeDeck\deck.log`. If the pad wasn't found,
replug it and make sure nothing else has it open (the vendor app included).

**A `claude rc` session is on the pad but its keys do nothing.** The `deck-link` plugin is loaded
when a session starts, so start a new one after installing it. `deck.log` says
`link: session … connected` for each session that can be driven.

**Slots are empty.** For Claude, check `~/.claude/settings.json` mentions `claude-deck-hook`.
For Codex, run `.\install.ps1 -InstallCodexHook`. For Antigravity, run
`.\install.ps1 -InstallAntigravityHook` (Codex and Antigravity both require Node 24+ so
`node:sqlite` can read their local session databases).

**Slots show recent sessions after closing and reopening an app.** Slots aren't tied to open tabs —
they show every unarchived session active within `windowHours` (12 hours by default) in sticky
positions. Hold a slot key to hide it until it gets new activity, or lower `windowHours` in
`config.json`.

**Keys do nothing.** The key sender needs to find the Claude, Codex, or Antigravity window, so the
desktop app must be running, not just the CLI.

## Notes from reverse-engineering this thing

Nobody publishes a driver for `5548:1002`. The vendor's own SDK doesn't list it. So this was
worked out from their SDK's N1 class, a disassembly of their closed transport library, four
community drivers for sibling pads, and a lot of staring at a calculator.

Full byte-level detail is in [`reference/protocol-notes.md`](reference/protocol-notes.md).
The highlights:

**`CONNECT` before `MOD`, or nothing works.** The pad ignores a mode switch until the host has
announced itself. Get this backwards and the pad accepts every write without error, draws
nothing, reports no key presses — **but still obeys brightness perfectly.** So the obvious
"is it listening?" test passes while nothing else does, and you'll go hunting for a wrong
mode byte that was right all along. Ten were tried. The first one was correct.

**Diagnose in this order.** Does brightness change? That's framing. Do key presses arrive?
That's mode. Only then worry about image bytes. Skipping a step costs an afternoon.

**The pad has 18 screens, not 15.** Slots 16-18 are the little strip above the grid, and they
label the two round buttons and the knob.

**A knob turn reports byte 10 as `0x00`, always.** Treat that as "not pressed" and your knob
is silently dead.

**Don't touch `LOG`.** It writes the boot logo to ROM and the vendor's own source warns that
bad data may brick the device.

## How it works

```
device.js       opens the pad, chunks writes, turns reports into events
protocol.js     the byte layouts. The only file that knows the wire format.
controls.js     the physical pad: keys, round buttons, knob, strip screens
default-layout.json  which action each control runs, and what each key shows
layout.js       resolves the layout in force
actions.js      everything the deck can do, by name
gestures.js     single, double, triple and long press
providers/      Claude, Codex, and Antigravity session readers, links, models, keystroke maps
render.js       draws each key as SVG, rasterises to JPEG
store.js        builds the session list from a provider snapshot (sticky slots, projects)
main.js         the app: front-app switching, key handling, drawing loop, actions
```

Key faces are drawn in a fixed 144-unit square and scaled on output, so the layout holds at
any key size.

Nothing talks to the internet. It reads local files and sends keystrokes. The one exception
is the optional remote-PC agent, which you configure and point at your own machines.

### Tools

| | |
|---|---|
| `node tools/selftest.js` | Bring the pad up, draw a numbered grid |
| `node tools/faces.js --demo` | Render the Claude deck to an HTML page |
| `node tools/faces.js --demo --provider codex` | Render the Codex deck to an HTML page |
| `node tools/faces.js --demo --provider antigravity` | Render the Antigravity deck to an HTML page |
| `node tools/probe.js watch` | Dump raw input reports, changed bytes marked |
| `node tools/learn.js` | Learn the button layout by watching you press them |
| `node tools/brightness.js` | Is the pad listening at all? |
| `node tools/strategies.js` | Try whole startup sequences when it won't wake up |

## A warning if you screenshot your own deck

The slots show your real session titles. Blur them before posting.

## Credits

The protocol came from reading other people's work:
[MiraboxSpace/StreamDock-Device-SDK](https://github.com/MiraboxSpace/StreamDock-Device-SDK),
[4ndv/mirajazz](https://github.com/4ndv/mirajazz),
[stevemurr/streamdock](https://github.com/stevemurr/streamdock),
[bitfocus/companion-surface-mirabox-stream-dock](https://github.com/bitfocus/companion-surface-mirabox-stream-dock),
and [rahimnathwani/dockctl](https://github.com/rahimnathwani/dockctl).

## License

MIT. Do what you like with it.
