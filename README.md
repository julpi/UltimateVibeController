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

A thick white border marks the session the keys act on: the chat on screen in the Claude app, or the
`claude rc` session you chose. No key has it when that session is on another page or not listed, when
no chat is open, while the app is still opening one, or when the app does not tell which one is on
screen (always so in Codex and Antigravity).
While a Mac is still opening the chat you pressed, a key that would type into it flashes red and sends
nothing: press it again once the chat is there.
A session inside a project has it on its own key, so you see it once you open the project.

The same, with each app's keystrokes (regenerate the picture with `node tools/cheatsheet.js`):

| Key | Tap | Hold |
|---|---|---|
| **Slots 1-6** (in Codex, key 1 on the first page is your Dot) | Jump to that session (`claude://`, `codex://`, or Antigravity `Ctrl+K`), or go inside a Claude project | Hide it until it does something new |
| **New** | New session in the current project's folder | |
| **Approve** | Approve the open card (Claude: `Ctrl+Enter`, Codex: `Enter`, Antigravity: `Alt+Enter`) | |
| **Reject** | Deny it (Claude/Codex: `Esc`, Antigravity: `Alt+Shift+Backspace`) | Clear the message box |
| **Ship** | Types `push` | |
| **Needs you** | Jump to whoever has waited longest (optional scroll to the bottom: set a key in `claudeShortcuts.bottom`) | |
| **Project** | Next of your 5 recent projects (and your assistant, where the app has one) | Back to all projects |
| **Model** | Cycle models (Claude / Codex) or open model selector (Antigravity: `Ctrl+/`) | Back to default model |
| **Plan** | Types `/plan` | `/code-review` (Claude), `/review` (Codex), `/boost` (Antigravity) |
| **Page** | Next page of sessions (1-6, 7-12) | Cycle auto → Claude → Codex → Antigravity → remote PCs (only apps that are running) |
| **Voice** (round) | Tap to start talking, tap again to send (Claude: `Ctrl+D`, Codex: `Ctrl+Shift+D`, Antigravity: `Ctrl+M`). Tap twice for a [voice call](#voice-calls) (Claude on macOS) | Push-to-talk: talk while it is down, let go to send. While already listening: send, with extra time to finish |
| **Stop** (round) | Halt the agent (Claude: `Esc`, Codex: double `Esc`, Antigravity: `Ctrl+D`) | |
| **Knob** | Turn: reasoning low → max (Claude/Codex), applied once the knob rests (`effortApplyMs`). Same colours in every app: grey, green, amber, red, and purple for the model's top level (yours: [`effortColors`](#layout)); hollow bars mean not applied yet · Press: nothing for now | |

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
Claude Desktop open or closed. Install it for every folder:

```bash
claude plugin marketplace add /path/to/UltimateVibeController --scope user
claude plugin install deck-link@vibe-controller --scope user
```

or with `--scope local` for the one project folder you are in. In the Claude app's own sessions it
passes on their questions with choices and nothing else (see below); in other kinds of session it
does nothing.

Every running `claude rc` session is on the deck, with or without the plugin, for as long as it
runs. The plugin loads when a session starts, so one that was already running, or that runs in a
folder without the plugin, has an outlined **RC** tag: you see whether it works, waits or is idle,
and its key can show it in the Claude app, but the action keys cannot drive it. Restart `claude rc`
for that.

- An rc session takes a slot like any other, with an **RC** tag. Tap it and the action keys drive
  it: the tag turns white. If the Claude app is open, it shows that session too; if it is
  closed, it stays closed. Tap a desktop session, or open another chat in the app, to go back.
  With Claude Desktop closed, a single rc session is picked for you; with several, tap one.
- **Approve** and **Reject** show the tool, what it wants to do, and the session. They answer
  that one request, and you can still answer it on the phone instead: the first answer counts. Long
  commands are cut on the key; the phone shows them whole. Plans only show as "needs you":
  answer those on the phone.
- **Hold Approve** to see every way to allow the request, on the session keys: **Allow once**, which is
  what a tap on Approve does, and what else the request offers, **Always allow** and **Allow, then
  Auto**. A choice acts at once. Each has its own icon, and the small circle on Approve carries the
  icon of the one its tap runs. Amber means a choice reaches further than this one request, and the
  chip says how far: the whole session, Accept edits for the session, this project, or everywhere.
  Where Always allow switches the session to Accept edits, it does only that and saves no rule. The
  first key leads back to your sessions.
- **Hold Reject** while a request waits to reject it with a note: a small window opens on the Mac to
  type or dictate in, and Claude gets your words. At any other time the hold clears the message box
  of the app, as before. Holds you set yourself on these two keys stay yours. Both need version 0.3.0
  of the plugin.
- A **question with choices** turns those two keys into **Answer** and **Skip** (hold it), and changes
  nothing else. **Answer** puts the choices on the session keys. A press chooses, or ticks on a
  pick-many question, and nothing goes out until **Send**. Several questions come one after the
  other: **Next** goes on, and **Send all** on the last one sends them. Answer and Next are purple;
  only the Send that sends is green. A chip on the first key says where it
  leads: **Previous**, the question before, or **Sessions**, out of the questions, keeping your
  choices. **Other**, or Voice, opens a small window on the Mac to type or dictate your own answer
  in. The knob reads the question and each choice in full. This needs version 0.2.1 of the plugin:
  `claude plugin update deck-link@vibe-controller --scope user` (the scope you installed it with),
  then restart `claude rc`.
- **Questions in the Claude app** work the same way, in every folder that has the plugin: **Answer**
  and **Skip** come up while the chat that asks is the one open in the app. In another chat, its key
  says "question" and nothing else changes. Nothing is typed into the app. `desktopQuestions` in
  `config.json` turns this off.
- **Stop**, **Model**, **Effort** and **Ship** work as usual. **Plan** asks in words, because
  these sessions have no `/plan`. Model and effort changes last for that session, and wait for the
  running turn to end. **Voice** is not available, and **New** still opens a desktop session.
- Requests from claude.ai connectors only show as "needs you": they can need an approval that the
  deck cannot give, so answer them on the phone. MCP servers you added to Claude Code yourself are
  not affected.

`tools/trial.sh start` runs the deck from this checkout instead of the installed one, `stop` goes
back; so does logging out.

## Menu bar

While the deck runs, a small pad icon sits in the menu bar. Its menu has:

- **Virtual Pad**: opens the pad in a window, see [below](#virtual-pad).
- **Launch at Login**: on by default. Off runs `launchctl disable` on the deck's LaunchAgent, so it
  is not started at the next login; the running deck is left alone.
- **Open Config File**: opens `config.json` in the app set for `.json` files (a text editor if
  none is), creating it if missing.
- **Open Sample Config**: opens `config.example.json`, every setting at its default, copied next to
  `config.json` each time the deck starts. Copy the lines you want into `config.json`; edits to the
  sample itself are not read.
- **Language**: of every text the deck shows, on the pad and in this menu. **Use System** (the
  default) follows the Mac's own language, or English where the deck does not have it.
- **Region**: how dates, times and numbers are written, apart from the language, with an example
  beside each country. **Use System** (the default) follows the Mac's own region.
- **Quit Vibe Controller**: unloads the LaunchAgent (so it is not restarted), puts the pad to
  sleep and removes the icon. Start it again by logging in again, or with
  `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.vibecontroller.deck.plist`.

The icon is a small Swift helper (`src/menubar/DeckMenu.swift`), compiled with `swiftc` (Xcode
Command Line Tools) into the deck folder the first time the deck starts, and again whenever the
source changes. Set `"menubar": false` in `config.json` to go without it.

### Virtual pad

The pad in a window, for when the real one is out of reach or not
plugged in. With a pad plugged in, both show the same and either can be pressed.

| | Mouse | Keyboard |
|---|---|---|
| Press, hold, double press | the same with a click | the letter shown on each key |
| Press the knob | click it | `Y` |
| Turn the knob | scroll over it, drag around it, or click its arrows | arrow keys |
| Hold at once | Shift and a click | Shift and the letter |
| Double tap at once | Option (Alt) and a click | Option and the letter |
| Triple tap at once | Option, Shift and a click | Option, Shift and the letter |

**?**, on the window or typed while it has the focus, shows beside the pad what every button does and
which key it is, read from the layout in force. Its small arrow folds that legend to a narrow strip, which
unfolds it again; the letters stay on the buttons as long as **?** is on. A press with a modifier runs when
you let the modifier go, unless the chat, the request or the button has changed by then. On a button that
has nothing for it, it does nothing. Dictation that lasts as long as you hold needs the real hold: with
Shift, Voice starts and the next press sends it.

The window has the focus when it opens and after a click on its edge, its free space or what is at its
bottom; then the keys are the pad's. A click on a button of the pad only presses it and leaves the focus
where it was, so you go on writing in Claude. Either way the app you work in stays in front, and the keys
act on the chat you see. `Esc`, or a click in another window, gives the keyboard back.

With the focus on the pad, a press that types something in the app lends it the keyboard for that and gets
it back after it. That takes about half a second, because Claude ignores its shortcuts just after it gets
the keyboard, and a letter you type in that time goes to the app. The window then leaves the keyboard there,
so that the rest of what you write does not press the pad's keys: click it to go on with them. For the same
reason its keys start to work half a second after it got the keyboard again, and turn red until then. A press on
the real pad while the window has the keyboard takes the same half second once; the app then keeps it. If you open another chat meanwhile, or
the request on screen is another one, nothing is typed and the key turns red.

Drag the edge of the pad to move the window, the window's own edges to resize it. It stays over the other
windows; **Virtual Pad Always on Top** in the menu, or `"virtualPadOnTop": false` in `config.json`, makes
it one among them.

### Language and region

A choice in either menu shows on the pad at once. It is saved as `"language"` and `"region"` in
`config.json`, where both can also be written by hand, on Windows too:

- **`language`**: `"system"`, `"en"` or `"it"`.
- **`region`**: `"system"`, a country (`"IT"`, `"CH"`), or a full locale where a country has more than
  one way (`"fr-CA"`). Formats come from Node, which knows every country. Separators or date styles
  changed by hand in System Settings are not read. So far the only things on the pad this can touch
  are large counts: it shows no date, clock time or decimal yet.

Project and session names, tool requests, models and effort levels (`high`, `xhigh`) come from the
apps and stay as they are. So do names you give keys yourself (`label`). The log, the setup scripts
and the files for layout editors are in English.

To add a language, copy `src/lang/en.json` to `src/lang/<code>.json` and translate the values: it is
on the menu by itself. Code that draws a text reads it with `t('some.key')` from `src/locale.js`, and
prints a number, date or time with `number()`, `date()` or `time()` from there. `npm test` fails when
a language lacks a text, when a text is written into the drawing code, or when a word does not fit
its screen. On the deck itself a text a language lacks is shown in English, and one missing in English
too as its key.

### Mac shortcuts

The Mac app does not answer to the Windows shortcuts. The deck sends these instead:

| Key | Mac | Notes |
|---|---|---|
| Approve | `Cmd+Enter`, twice | Claude ignores the first press after a card appears, and any press while the message box holds text |
| Reject | `Cmd+.` | `Esc` does not deny a tool card on the Mac |
| Stop | `Esc` | |
| Voice | `Cmd+D` | |
| Reject (hold) | `Cmd+A`, `Backspace` | |

**Hold Approve** while a chat on screen has a permission card open to get the card's other choices on
the session keys, as for a [`claude rc`](#remote-control-sessions-claude-rc-macos) request. The page opens at once,
and its keys light up when the card has been read, with Always allow and Allow, then Auto if the card
offers them. The card's menu opens for a moment on the Mac, because that is the only way to see what
is in it. If the card cannot be read, the page answers nothing; go back and tap Approve or Reject as usual. It
needs the current [`hooks/claude-deck-hook.mjs`](hooks/claude-deck-hook.mjs), which tells one request from the next. **FROM NOW ON** marks a
choice that lasts, without saying more than the card does. **Hold Reject** opens the card's own note
field with the cursor in it, and nothing is denied until you send it. The deck presses the card's
buttons by their names, in English or Italian, through Accessibility
([`src/app-card.js`](src/app-card.js)), and only on the request shown on the pad. When the app ignores
a press the key flashes red and the log says why. macOS only.

In that note's field the app takes `Cmd+Enter` as Deny and send. So once the pad has opened a note, Approve
and Reject press the card's own buttons for that request, and flash red while the field is open.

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
  "environmentPeek": true,
  "groupProjects": true,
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
  opacity, from 0 to 1 (default `0.6`); 0 turns it off. They follow what
  the keys act on, and change with it, whether you move on the pad or in the app:
  - Approve and Reject light while the chat on screen in the Claude app has an open card (a
    permission or a plan), and Stop while that chat is working. A question with choices lights only
    Needs you: you answer it in the app. A card in another chat
    lights Needs you, not them: go to it with Needs you or its session key. A chat that ended its
    turn and waits for your reply lights only Needs you.
  - Once the keys drive a `claude rc` session (you tapped it, Needs you took you there, or it is the
    only one and the Claude app is closed), its own permission request or turn decides. Opening a
    chat in the app, or going to the app, hands the keys back to the chat on screen.
  - Ship, Plan and Review dim with Approve, Reject and Stop when no chat is open in the Claude app,
    or the app is closed, and no `claude rc` session is chosen. Then none of them sends anything.
  - Needs you dims when nothing needs you, and Project when there are no projects.

  Which chat is on screen comes from the Claude app's log (`main.log`). When that does not tell, and
  in the other apps, a card in any chat of the app counts.
  Dimmed keys still respond to presses, except that Approve, Reject and Stop send nothing while what
  they are for is in a chat that is not on screen, nor Approve and Reject while the chat on screen
  only has a question open.
- **`pageCycle`**: which apps holding Page cycles through. `"all"` (the default) offers every
  supported app; `"running"` offers only the ones that are open (on macOS the list follows apps
  opening and quitting; on Windows it is checked once a minute). On a closed app (macOS), New opens
  it first and waits for it to load; Voice opens it, and dictation starts on the next press.
- **Model and effort on a closed app (macOS)**: while an app is closed, the Model key and the
  knob keep your pick (shown as NEXT SESSION / yellow), and the deck remembers the last model and
  effort it saw in each app (`state/deck-picks.json`). New or Voice on a closed app opens it on a
  new session, applies them (Claude, as `/model` and `/effort`), and for Voice starts dictation
  last; the Voice strip shows OPENING until then.
- **`desktopQuestions`**: `false` keeps questions from the Claude app's own chats off the pad, so you
  answer them in the app. Those of `claude rc` sessions still come. `true` by default.
- **`codexShortcuts`**: override the keys sent to the Codex app, as SendKeys strings (`^` Ctrl,
  `+` Shift, `%` Alt/Option, `#` Cmd on macOS): `focus` (put the cursor in the message box; none
  on macOS), `clear`, `dictate`, `recentModels`, `effortUp`, `effortDown`. `""` turns a step off.
  Codex has no default key for the last two, so assign them once in its **Settings > Keyboard
  Shortcuts**: "Increase reasoning effort" to Ctrl+Option+Cmd+Up and "Decrease reasoning effort" to
  Ctrl+Option+Cmd+Down (Ctrl+Alt+Shift+Up and Down on Windows). Until then the knob does nothing in
  Codex. In a chat the deck cannot identify, the strip shows the steps (`+1`) instead of the level.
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
    "pages": 3,
    "controls": {
      "key7":  { "face": "approve", "single": "approve" },
      "key8":  { "face": "new", "single": "new" },
      "key10": { "single": "ship", "image": "icons/rocket.png" },
      "key14": { "face": "plan", "single": "plan", "double": "ship", "long": "code-review" },
      "knob":  { "triple": "fireworks", "double": "next", "left": "effort.down", "right": "effort.up" },
      "strip2": { "face": "effort", "span": 2 }
    }
  }
}
```

- **Controls**: `key1` ... `key15` (3 columns x 5 rows, top-left first, left to right),
  `round1` and `round2` (the round buttons), `knob`, and `strip1` ... `strip3` (the small screens
  above: a face and a width; `strip1` sits above `round1`, `strip2` above `round2`, `strip3` above
  the knob).
- **Gestures**: `single`, `double`, `triple`, `long` (held past 0.7 s, let go before
  `holdCancelMs`), and for the knob also `left` and `right` (one per detent). Each takes an action
  name from the [table below](#actions); `null` or a missing gesture does
  nothing. A tap count with no binding falls back to the nearest bound one below it (a triple on a
  key with only a double is a double), and taps beyond a key's highest count are absorbed. A long
  press never becomes a tap. A key acts as soon as it reaches its highest bound count (single-only
  keys at once); taps count while they come within `tapWindowMs` (350 ms) of each other. A control
  whose tap is `approve` or `reject` has no double or triple press: an answer neither waits for a second
  tap nor is given by one meant as something else.
- **`face`**: what the key shows: `slot`, `new`, `approve`, `reject`, `ship`, `plan`, `voice`,
  `stop`, `model`, `effort`, `next`, `page`, `project`, `assistant` or `blank`. Left out, it is the face of the
  key's single action. The hold mark appears when `long` is bound; greying out follows the single
  action.
- **`slot`**: which session of the page a `slot` face shows and the slot actions act on (1, 2, ...).
  A page holds as many sessions as the layout uses slot numbers, and they are counted without
  gaps: with slots 1, 2 and 4, slot 4 shows the third session. Two keys showing the same slot are
  a mistake: the first in key order keeps it, the later one is turned off.
- **`pages`**: how many pages of sessions there are, 1 to 10 (2 by default). Six session keys on
  10 pages reach 60 sessions. `page.toggle` and `page.prev` turn the page and skip empty pages
  past the second; without either on some control there is one page. Sessions that fit nowhere
  count as overflow on the Page key.
- **`effortColors`**: the colour of each effort level, as `#rgb` or `#rrggbb`, the same in every app.
  List only the ones to change:

  ```json
  "layout": {
    "version": 1,
    "effortColors": { "medium": "#3b82f6", "top": "#ffffff" }
  }
  ```

  The names are `none`, `minimal`, `low`, `medium`, `high`, `xhigh` and `max`, any other level an app
  offers, and `top`: the highest level the model offers, whatever it is called. A level you colour
  shows its colour even where it is the highest, unless you set `top` too. A model
  with a single level has no top one: that level keeps its own colour. A value that is not a
  colour is named in `deck.log`, and the default stays.
- **Strip widgets**: each strip screen's `face` is one of `effort`, `voice`, `stop`, `model`,
  `next` (how many sessions need you), `project`, `page`, `sessions` (a dot per session, in its
  state's colour) or `blank`, whatever the control below it does. `"span": 2` or `3` makes a widget
  cover the screens to its right as well: `strip1` with 3 fills the strip, `strip1` or `strip2`
  with 2 leaves one screen for another widget. A widget that names what a control below it does
  also shows that control's hold mark and greying.
- **`image`, `icon`, `label`** (keys only): your own picture, symbol and name. Paths start at the
  folder `config.json` is in; PNG, JPEG or SVG, up to 2 MB. On a key with a fixed face (New,
  Ship, a `blank` key, ...) an `image` fills the key, with the key's name on a dark band; `label`
  changes the name, and `"label": ""` leaves the picture alone (a name of only spaces is ignored). An `icon` replaces only the symbol
  on the standard cap. On a live face (`slot`, `model`, `effort`, `next`, `page`, `project`, `assistant`) an
  `image` sits dimmed behind it, and `icon` and `label` are ignored. A saved change to a picture
  shows at once; one that is missing, too large or unreadable is logged, and the key shows its
  normal face.
- **`apps`**: what differs in one app. The deck uses it while it is on that app (`claude`, `codex`
  or `antigravity`), over the layout above; each control listed replaces that control as a whole,
  and `pages` can differ too. Here Codex gets a Ship key
  where the others have Plan:

  ```json
  "layout": {
    "version": 1,
    "apps": { "codex": { "controls": { "key14": { "single": "ship" } } } }
  }
  ```

  An app that is misspelled or cannot be read is ignored and named in `deck.log`; that app keeps
  the common layout.
- **`assistant.open`**, "Assistant or session", as a key's `single`: the key of your assistant, on
  `key1` by default. It is one setting for every app. On the first page, in an app that has an
  assistant (Codex: your Dot), the key is the assistant's. On the other pages, and in an app without
  one, it is an ordinary session key: `slot` says which session (left out, the first number no other
  key has) and `long` is Hide unless you give another. There is one such key: the first in key order,
  and one you set wins over the default. Any further one is a session key. To have no assistant key,
  make it a plain session key: `"key1": { "single": "slot.jump", "long": "slot.hide", "slot": 1 }`,
  at the top or for one app under `apps`.
  The deck cannot tell whether you have set your Dot up, so in Codex the key is always there: without
  one, ChatGPT opens on its own page for Dots.
- **The assistant's page**: the key shows how its subthreads are doing, and pressing it turns the
  session keys into their page: the same key is Back, each session key is one subthread, those
  that need you first, and Page turns their pages. The other keys keep
  their place, but only the ones that mean something to an assistant work: New becomes Chat, which
  opens the assistant's own chat, Needs you opens the subthread that has waited longest, and
  Approve, Reject, Stop, Voice and the knob act on the chat on screen, as always. Ship, Plan and
  Model go dark. Project goes through all, the assistant and each project in turn, so it opens this
  page too, and shows how many wait elsewhere; held, it goes back to all. On this page it lets you
  peek: the subthreads stay, while Needs you and New follow the place it is on. Back, New, or Needs
  you when it goes to a session, leave the page. With `"environmentPeek": false` the Project key
  leaves the page itself and the keys show that place's sessions. On all, Needs
  you counts the subthreads with your sessions. A layout with no Page control turns the page with its last session key, and
  one with fewer than three such keys, counting the assistant's own, uses the whole grid but for Project. It closes by itself when the deck changes app.
  **There is no real data behind the page yet**, so for now the key opens the Dot's own chat. Set
  `"assistantSample": true` next to `layout` to try the page in Codex with made-up subthreads, marked
  SAMPLE.
- **Claude projects**: a project with a coordinator chat and two or more sessions on this computer
  takes one session key, on all and in every folder it has a session in, next to the loose sessions.
  The key shows the project's name, how many sessions it has, the most urgent state and how many
  need you; a hold on it does nothing. Pressing it goes inside: that key is Back, the other session
  keys are the project's sessions (tap to jump, hold to hide) and Page turns them. New becomes Chat,
  which opens the project's own chat, and Needs you goes through that project only. Everything else
  works as always. The Project key peeks from here too: the sessions stay, New and Needs you follow
  the place it is on, and the project is one more place, after the one you came from. Held, it
  leaves to all. With `"environmentPeek": false` it leaves the project instead of peeking.
  `"groupProjects": false`, next to `layout`, gives every session its own key again, and so does a
  layout with fewer than three session keys. A session set on a round button or the knob does nothing
  while you are inside. Which project a session belongs to is read from files of the Claude app that
  it does not document: when that fails, the session is an ordinary key. Projects without a coordinator chat, sessions of
  `claude rc`, and threads that run only in the cloud are not grouped.
- **`null`** for a control leaves it dark and doing nothing.
- **Mistakes never stop the deck**: a control with an unknown action or face, or a missing slot
  number, is turned off and named in `deck.log`; the rest of the layout applies. When `config.json`
  is not valid JSON, or `layout` is not an object, the default layout is used until it is fixed,
  and on macOS the menu bar icon turns red, with the reason in its menu.

#### Profiles

Several layouts to switch between. The `layout` section is the first one; the others are under
`profiles`, each written like a `layout` section, and `profile` names the one in use:

```json
{
  "layout": { "version": 1, "name": "Everyday" },
  "profiles": {
    "Reviews": { "version": 1, "controls": { "key10": { "single": "code-review" } } }
  },
  "profile": "Reviews"
}
```

On macOS the menu bar has a Profile menu as soon as there are two, and a choice is on the pad at once.
A profile holds the buttons and what is set on them, the strip widgets, `pages`, `effortColors` and
`apps`; every other setting is the same in all of them. `"profile": ""` is the first one, whose name in
the menu is its `name` ("Standard" without one). A `profile` that is not there is named in `deck.log`,
and the first one is used.

#### A configuration for each pad

Under `pads`, each pad can have `layout`, `profiles` and `profile` of its own, by its id. They mean what
they do at the top of the file, and come together: a pad with any of the three uses none of the top's,
and a pad without them uses the top's. It can also have its own `brightness`, `dimUnavailable`,
`easterEgg` and press timings:

```json
{
  "pads": {
    "n1-0123456789ab": { "name": "Desk", "brightness": 40, "layout": { "version": 1 } },
    "virtual": { "layout": { "version": 1, "controls": { "key10": { "single": "code-review" } } } }
  }
}
```

The deck drives one pad as yet and uses the top's: this is the format that several will use. A
configuration copied from one pad onto another replaces the buttons, the profiles and these settings,
but not the name or what goes with the hardware (`brightness`, `keyPx`, `stripPx`, `slotScheme`). The one
it replaced is kept under `previous`, so the copy can be undone.

The first menu of edit mode copies from another pad, saves the configuration to a file and loads one,
and undoes the last of these, also after Save. A file holds the buttons, all profiles, these settings and
the pictures on the keys, and nothing else of `config.json`. It is checked whole before anything changes:
one mistake, and it is refused with the reason. While it is read only Cancel works, so Save never keeps
buttons you have not seen. Its pictures go into `pictures/`, beside `config.json`.
As the file may be someone else's, only a tap approves in what comes out of it: a double or triple press, a
hold or a turn set to `approve` is left out, and a button that approves has its usual face, without a name
or picture of its own. The window says so when that changed something. And no button that says Reject can approve on any press, wherever its layout is from.

#### Edit mode

**Edit**, in the virtual pad's window, changes the layout without the file. Drag a button onto another
and they swap; one that cannot be there goes back, and says why. The palette on the right has every
button and widget: drag one onto the pad and it takes the place of what is there, or drag one off the
pad to take it away. Those marked ∞ never run out, the others are there once. Click a button, the knob
or a screen to set what each press does, and its name, symbol and picture. Profiles are made, renamed
and deleted at the top.

Nothing changes until **Save**: then `config.json` is written and every pad follows at once. **Cancel**
forgets it all. If `config.json` was changed meanwhile, it is not written over. It edits the layout all
apps share, not the parts under `apps`.

#### Buttons

What can be put on the pad. Each is known by its `face`. "One" is how many of it the palette of an
editor offers; the deck runs as many as `config.json` has.

<!-- table:buttons -->

| Button | `face` | Goes on | How many | Presses to begin with | Can also have |
|---|---|---|---|---|---|
| Session | `slot` | keys | any number | tap: `slot.jump`, hold: `slot.hide` | `image` |
| New | `new` | keys, round buttons | one | tap: `new` | `label`, `icon`, `image` |
| Approve | `approve` | keys, round buttons | one | tap: `approve` | `label`, `icon`, `image` |
| Reject | `reject` | keys, round buttons | one | tap: `reject`, hold: `composer.clear` | `label`, `icon`, `image` |
| Ship | `ship` | keys, round buttons | one | tap: `ship` | `label`, `icon`, `image` |
| Plan | `plan` | keys, round buttons | one | tap: `plan`, hold: `code-review` | `label`, `icon`, `image` |
| Voice | `voice` | keys, round buttons | one | tap: `voice.toggle`, double: `voice.call`, hold: `voice.send-slow` | `label`, `icon`, `image` |
| Stop | `stop` | keys, round buttons | one | tap: `stop` | `label`, `icon`, `image` |
| Model | `model` | keys, round buttons | one | tap: `model.next`, hold: `model.default` | `image` |
| Effort | `effort` | keys, round buttons | one | tap: `effort.apply` | `image` |
| Needs you | `next` | keys, round buttons | one | tap: `next` | `image` |
| Page | `page` | keys, round buttons | one | tap: `page.toggle`, hold: `app.cycle` | `image` |
| Project | `project` | keys, round buttons | one | tap: `project.next`, hold: `project.all` | `image` |
| Assistant or session | `assistant` | keys | one | tap: `assistant.open`, hold: `slot.hide` | `image` |
| Empty | `blank` | keys, round buttons | any number | none | `label`, `icon`, `image` |

<!-- /table -->

The widgets of the top strip:

<!-- table:widgets -->

| Widget | `face` | How many |
|---|---|---|
| Voice | `voice` | one |
| Stop | `stop` | one |
| Effort | `effort` | one |
| Model | `model` | one |
| Needs you | `next` | one |
| Project | `project` | one |
| Page | `page` | one |
| All sessions | `sessions` | one |
| Empty | `blank` | any number |

<!-- /table -->

These tables, the ones below, the checks on `config.json` and the files for editors all come from
[`src/buttons.js`](src/buttons.js) and [`src/actions.js`](src/actions.js). After a change there, run
`npm run readme`.

#### Actions

The old names from the `gestures` setting, such as `model` or `page`, still work as their tap.

`fireworks` picks one of its two shows at random; `"easterEgg": "shatter"` or `"fireworks"` in
`config.json` always gives that one.

<!-- table:actions -->

| Action | What it does | Face |
|---|---|---|
| `slot.jump` | Jump to the session in this slot, or open the Claude project it stands for. Needs `slot`. | slot |
| `slot.hide` | Hide the session in this slot until it does something new. Needs `slot`. | slot |
| `new` | New session, in the chosen project's folder; opens the app if it is closed. | new |
| `approve` | Approve the open card. | approve |
| `reject` | Deny the open card. | reject |
| `composer.clear` | Clear the message box. | reject |
| `stop` | Stop the agent. | stop |
| `ship` | Type "push" and send it. | ship |
| `plan` | Type /plan and send it. | plan |
| `code-review` | Type /code-review and send it. | plan |
| `voice.toggle` | Tap to start dictation and tap again to send it, or hold to talk and let go to send. | voice |
| `voice.send-slow` | Like Voice, but waits longer before sending, for a long prompt's text to land. | voice |
| `voice.call` | Start the Claude app's spoken conversation (Talk to Claude) in the session on screen; again to end it. macOS only. | voice |
| `voice.hold` | As a long press on a key or round button: dictate while it is down, let go to send. On any other gesture, or on the knob, it is the same as Voice. | voice |
| `model.next` | Next model. | model |
| `model.default` | Back to the app's default model. | model |
| `next` | Jump to what has waited longest on you, in the chosen project or anywhere on All, then scroll to the bottom. | next |
| `project.next` | Next place to look: all, your assistant if the app has one, then each recent project. The slots, Needs you and New follow it. | project |
| `project.all` | Back to every project. | project |
| `page.toggle` | Next page of sessions; after the last one, back to the first. | page |
| `page.prev` | Previous page of sessions; before the first one, the last. | page |
| `assistant.open` | On a key's single press: your assistant on the first page (Codex: your Dot), and an ordinary session key on the others and in apps without one. Opens the page of its subthreads, or the assistant itself when they are not known. | assistant |
| `app.cycle` | Which app and PC the deck drives: auto (the app in front), each app, each remote PC. | page |
| `effort.down` | One reasoning level down; applied once the knob rests. | effort |
| `effort.up` | One reasoning level up; applied once the knob rests. | effort |
| `effort.apply` | Apply the level picked with the knob now, without waiting. | effort |
| `fireworks` | The Easter egg: fireworks across the pad, or its screens shatter and fall, at random. | blank |
| `none` | Does nothing. | blank |

<!-- /table -->

For editors, the deck writes two files next to `config.json` at every start, built from the same
code that reads the layout:

- **`actions.json`**: every button, with where it goes and what can be set on it there; every action by name, with its label, one-line description, the face it
  brings, and whether it needs a `slot`; every control, with the gestures, faces and widths it
  takes; and the default layout.
- **`layout.schema.json`**: a JSON Schema (2020-12) of the `layout` section. Point an editor at
  it for completion and checking. It refuses what the deck would report as a mistake (an unknown
  control, action or face, a gesture a control does not take); a few cross-field rules, such as a
  `slot` face needing a `slot` number, are only checked by the deck.

An editor should rewrite only the `layout` key of `config.json` (or the profile's, under `profiles`) and keep every other key as it is.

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
buttons.js      every button: where it goes, how many, what can be set on it
default-layout.json  which action each control runs, and what each key shows
layout.js       resolves the layout in force
profiles.js     several layouts, one in use
pad-configs.js  a configuration for each pad, and copying one onto another
pad-files.js    a configuration in a file, with its pictures
virtual-pad/editor.js, draft-faces.js  edit mode, the deck's side of it
layout-edit.js  a draft of the layout: swap, place, remove, set, and what to save
editor-files.js writes actions.json and layout.schema.json for layout editors
actions.js      everything the deck can do, by name
gestures.js     single, double, triple and long press
providers/      Claude, Codex, and Antigravity session readers, links, models, keystroke maps
pictures.js     your own pictures on keys, loaded once and watched
render.js       draws each key as SVG, rasterises to JPEG
store.js        builds the session list from a provider snapshot (sticky slots, projects)
virtual-pad/    the pad in a window: its drawing, its page, and the deck's side of it
main.js         the app: front-app switching, key handling, drawing loop, actions
```

Key faces are drawn in a fixed 144-unit square and scaled on output, so the layout holds at
any key size.

Nothing talks to the internet. It reads local files and sends keystrokes. The one exception
is the optional remote-PC agent, which you configure and point at your own machines.

### Simulator

`npm run sim` opens the whole deck in your browser with a made-up pad and made-up Claude sessions.
Beside the pad you can change what the sessions are doing, unplug the pad, and read what the deck
would have sent. It touches no real app, session or pad, and can run beside the real deck.

| | |
|---|---|
| `npm run sim -- --scenario empty` | Other sessions to begin with: `busy` (the default), `quiet`, `empty` |
| `npm run sim -- --language it` | Any setting of `config.json` |
| `npm run sim -- --window` | In the window the menu bar opens, on a Mac. Not while the real deck runs |
| `node tools/sim/steady.js` | On a Mac: clicks through that window for 45 seconds and says if any of the pad was gone for a moment |
| `npm run sim -- --shot pad.png --press hold:key12` | A picture instead, here after holding a key |

On a Mac only one Vibe Controller is in the menu bar at a time, whatever version or folder it comes
from. Starting the deck ends the one that runs and closes a simulator window; a second simulator window
closes the first. A deck started by hand also unloads the login item until the next login. On Windows
the deck that runs stays, and a second one leaves.

Tests use the same one: `startSim()` in `tools/sim/index.js`, with examples in `test/sim.test.js`.

### QA of a change

```
npm run qa -- 24 --feature "Skip on a question: hold it, and Claude goes on without an answer" --checks "a question"
```

tests what pull request 24 changes, and only that, as a person would use it: merged into today's
`main`, on a simulated pad of its own. It can run beside the real deck, and reaches no real app or session.

| Part | What happens |
|---|---|
| `mock` | the checks you name that use made-up sessions, such as answering a request in another chat |
| `real` | the checks you name that use the real Claude Code, with real Claude |
| `tester` | a Claude that did not write the change tries the feature for a few minutes: it looks at the screens, presses the keys and tries to break it |
| `tests` | `npm test`, only when `main` has moved on since the change was made |

`--checks` takes parts of the names in `tools/qa/checks.js`, with commas between them. One basic check of each
kind is always done. A change to what the deck does brings its own checks.

The result is the status `qa` on the pull request's last commit. It passes only if all parts did, every
control reacted within 200 ms of the touch, the tester got round to all that `--feature` says, and the change
leaves nothing unseen that could send an answer to the wrong place. Such a point waits for a person: once they have tried it and said it was fine,
`npm run qa -- 24 --tried "what was done and seen"` makes it a pass. A pass holds while the merged result stays the same.
Exit code 0 passed, 2 failed, 1 it broke.

`real` and `tester` need Claude Code signed in on the computer it runs on, and use a little of its plan; the
report says how much. They run under your account, so `tools/qa/guard.js` refuses, before anything can be approved,
all but this: the session under test may run the one command it was asked for (such as `touch made-by-claude`, in an
empty folder), and the tester its simulated pad and the files in its own folder.

The guard is for those two, not for the change. The change's own code (its checks, simulator and packages) runs
under your account too, as with `npm test`. So only pull requests of this repository are run, and only once the
status `review` on their last commit says their code was reviewed (`--try` goes without).

While you work on a change, `-- 24 --only mock,scripted` runs some parts and tells
GitHub nothing (`scripted` is `real` with a made-up model).

**On the real pad**: add `--on pad`. The same run then also goes over the cable, so its screens show it, under a
striped band on the strip. The presses are still made by the run, and a finger on the pad changes nothing but
fails it. The deck has to be stopped for that, so ask whoever uses the pad each time.

**`npm run qa -- 24 --full`** runs every check and has the tester go through the whole change. It is slow
and uses far more of the plan, so it is for a release, when somebody asks for it.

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
