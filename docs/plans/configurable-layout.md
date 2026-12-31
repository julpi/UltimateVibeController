# Plan: every control remappable from a config file

Status: steps 1 to 3 merged. Open questions decided, see Decisions.

## Goal

Anyone who installs the deck gets today's layout as the default. Without touching code, they can
then, from a file in the deck's own folder (`~/Library/Application Support/ClaudeDeck/` on macOS,
`%LOCALAPPDATA%\ClaudeDeck\` on Windows):

- swap two keys, or put any action on any key, round button or knob gesture;
- move an action between gestures (single, double, triple, long press), e.g. make a single press a
  double;
- do it in a way a future companion app can drive: drag keys around, pick from every available
  action, and the deck picks the change up at once.

## Where things stand today

| Piece | Where | Remappable without code? |
|---|---|---|
| Which action sits on which key | `GRID`, `ROUND`, `STRIP` in `src/keymap.js` | No |
| What a single or long press does | the `onPress` switch in `src/main.js`, one `case` per action, `long` chosen inside | No |
| Which actions have a long press | `HOLD_ACTIONS` in `src/keymap.js` | No |
| Double, triple (and overriding single, long) | `gestures` in `config.json` | Yes, per action, not per key |
| Knob turn | `onKnob` in `src/main.js`: always effort | No |
| What a key shows | `faceFor` in `src/main.js`, by action | No |

So today an action and its key are one thing, and an action's tap and hold are two halves of
one `case`. That is what has to come apart.

## Design

### 1. Controls: the physical pad, in code

`src/controls.js` lists what the hardware has and nothing else:

- `key1` ... `key15`, each with row and column (3 x 5, top-left first);
- `round1`, `round2` (the x and division buttons);
- `knob`: `press`, `left`, `right`;
- `strip1` ... `strip3`: the three small screens above, display only (no input).

Each pressable control supports `single`, `double`, `triple`, `long`. The knob turn is two
controls of its own (`left`, `right`), each a single gesture per detent.

### 2. Actions: everything the deck can do, in code

`src/actions.js` is a registry. One entry per thing the deck can do, each with a name, a
label, a one-line description, what it needs (a session slot, an app, a model list), whether
it is available right now (drives greying out), and `run(context)`. Today's tap and hold halves
become separate actions:

| Today | Actions |
|---|---|
| `slot` | `slot.jump`, `slot.hide` |
| `reject` | `reject`, `composer.clear` |
| `plan` | `plan`, `code-review` |
| `model` | `model.next`, `model.default` |
| `project` | `project.next`, `project.all` |
| `page` | `page.toggle`, `app.cycle` |
| `voice` | `voice.toggle`, `voice.send-slow` |
| knob turn | `effort.down`, `effort.up` |
| others | `new`, `approve`, `stop`, `ship`, `next`, `fireworks`, `none` |

The `onPress` switch becomes the registry's `run` functions; behaviour stays the same.

### 3. Faces: what a key shows

A key's face is separate from its gestures: `face: "slot"` with `slot: 3`, `face: "model"`,
`face: "approve"`, or `face: "blank"`. By default a binding's face follows its single-press
action, so swapping two keys swaps what they show too. The hold mark appears when `long` is
bound; greying out follows the single-press action's availability.

### 3b. Custom graphics

Today every face is drawn by code (`src/render.js` builds an SVG per key and state, then turns it
into the JPEG the pad takes). There is no sprite sheet or image file; the sheets sent during
design reviews were composed only for review.

The layout file can give a key its own picture instead:

- `"image": "icons/deploy.png"` (PNG, JPEG or SVG), a path relative to the deck folder, scaled to
  the key; or `"icon"` for the symbol only, drawn on the standard rounded cap with the key's own
  label, so custom keys still match the rest of the pad.
- The deck still draws its states on top: hold mark, armed amber, click flash, greyed out, glow,
  fireworks. A live face (a session slot, the model, Needs you) is drawn over the picture, which
  is dimmed behind it (D6).
- Pictures are loaded once and reloaded when the file or the picture changes (watched, not
  polled). A missing or unreadable picture falls back to the action's normal face and is logged.

### 4. The layout section of config.json

Decided with Jules (2026-12-21): one file for everything. The layout is a `"layout"` section of
`config.json`, next to the other settings, so `config.example.json` and Open Config File cover it
too. Only what differs from the default needs to be there:

```json
{
  "layout": {
  "version": 1,
  "controls": {
    "key7":  { "face": "new",     "single": "new" },
    "key8":  { "face": "approve", "single": "approve" },
    "key9":  { "face": "reject",  "single": "reject", "long": "composer.clear" },
    "key14": { "face": "plan",    "single": "plan", "double": "ship", "long": "code-review" },
    "round1": { "single": "voice.toggle", "long": "voice.send-slow" },
    "knob":  { "triple": "fireworks", "left": "effort.down", "right": "effort.up" }
  }
  }
}
```

- The shipped default is `src/default-layout.json`, equal to today's layout, and a test locks
  that.
- Merge per control: a control in `layout.controls` replaces that control's default; everything
  else stays default.
- Today's `gestures` setting in `config.json` keeps working: it is read once and folded in, then
  the README points to the `layout` section.

### 5. Picking up changes

The deck already reloads `config.json` when it changes (mtime check on read); a layout change is
picked up the same way, validated, and repainted (an `fs.watch` event on the file triggers the
repaint, no polling).
A broken file never takes the deck down: the log names each problem and that control keeps its
last good binding.

### 6. For a companion app

- `actions.json` and `layout.schema.json` written into the deck folder at start: the full action
  catalogue (name, label, description, needs) and the file's schema, so an editor can offer every
  action without reading code.
- An editor only rewrites the `layout` key of `config.json`, keeping every other key as it is;
  the deck reacts by itself.

## Decisions (Jules, 2026-12-21 and 2026-12-29)

- **D1. Same session number on two keys:** rejected. The first key in key order keeps the
  session; the later key is turned off and the log names it. Duplicates would otherwise leave a
  session unreachable once pages are sized by the number of session keys (D3).
- **D2. Strip widgets:** the strip screens are their own configurable widgets, not tied to the
  knob or to a key. A widget can show what a key's action does or something unrelated. Placement
  on the strip is one of:
  - three slot-sized widgets, one under each column of keys;
  - one full-width widget;
  - a hybrid: one wide widget spanning slots 1-2 or 2-3 (including the gap between them) plus
    one slot-sized widget in the remaining slot.

  Three slot-sized widgets exist today (the three current strip features) and are the default.
- **D3. Pages:** configurable, up to 10. Sessions per page equal the number of session keys in
  the layout: 6 keys give 6 per page, 5 keys give 5. At 10 pages that is up to 10 x keys
  reachable sessions (50 with 5 session keys).
- **D4. Per-app layouts:** `layout.apps.<app>` holds the controls (and `pages`) that differ in that
  app, over the common layout. An unknown app, or a part that is no object, is ignored and logged.
- **D5. Errors:** a control that cannot be mapped is turned off and logged. If the layout cannot
  be loaded at all (invalid JSON, wrong types), the deck uses the default layout and the menu bar
  shows the error: a red overlay on the menu bar icon, with the problem in its menu.
- **D6. Custom pictures:**
  - On live keys (session, model, effort, page) the picture sits dimmed behind the live face;
    state, title, glow and hold mark stay readable. A picture never replaces a live face.
  - On keys with no live state (commands, app or project launchers, decorative keys) the picture
    may fill the whole key. When the key has a name (a project, an app, the action's label), it
    shows on a semi-transparent dark band at the bottom of the picture.
  - Alternatively such a key can use `"icon"`: the symbol only, on the standard cap.
  - Pictures over 2 MB, missing or unreadable fall back to the normal face and are logged.
  - The options compared (O1 replace, O2 behind, O3 symbol on cap, O4 full picture on static
    keys only) are on [the comparison sheet](img/custom-pictures-options.png); D6 is O2 for live keys plus O4
    with a name band, or O3, for the rest.

## Limit cases

| Case | Proposed behaviour | Open question |
|---|---|---|
| No `layout` section | today's layout | none |
| Empty or invalid JSON | default layout, error in the log, red overlay on the menu bar icon | decided (D5) |
| Unknown action name | that control is turned off; logged | decided (D5) |
| Unknown control name (`key16`) | ignored; logged | none |
| Same slot number on two keys | the first key keeps it, the later one is turned off; logged | decided (D1) |
| Slot number beyond the sessions | empty slot face | none |
| A key with nothing bound | dark key, presses do nothing | none |
| `long` bound to an action with no hold meaning | runs it on hold | none |
| Knob `left`/`right` rebound off effort | the strip shows whatever strip widgets the layout places | decided (D2) |
| File changes while a hold is armed | the press finishes with the old binding | none |
| Pages | up to 10 pages, each as large as the number of session keys | decided (D3) |
| Per-app layouts (Claude vs Codex) | `layout.apps.<app>` over the common layout | decided (D4) |
| Custom picture missing, unreadable or over 2 MB | normal face, logged; scaled to the key | decided (D6) |
| Custom picture on a live key (slot, model) | dimmed behind the live face | decided (D6) |

## Tests (there are none today)

Node's built-in runner (`node --test`), no new dependencies, `npm test`:

1. Gesture resolution: the ten tap cases already checked by hand, plus long and cancel.
2. Layout merge and validation: every row of the limit-cases table.
3. Default layout equals today's `GRID`/`ROUND`/`STRIP` and hold set (locks the migration).
4. Every action in the default layout exists in the registry; every registry action has a label
   and description.
5. Face rendering smoke test: each face renders to a non-empty PNG.

A GitHub Actions workflow on the fork can run `npm test` on every push (Linux, no pad needed).

## Steps

1. Test harness and the gesture tests, against today's code.
2. `controls.js` and `actions.js`, `onPress` moved into the registry; no behaviour change, tests
   green.
3. `default-layout.json` and the loader; the deck runs from it; tests lock it to today's layout.
4. The `layout` section of `config.json`: merge, validation, watch, logging; `gestures` folded in;
   `config.example.json` gains the full default layout, and `npm run check:config` checks it.
5. `actions.json` and `layout.schema.json` for editors; README section.
6. Pad test: swap two keys, move Ship to a double on Plan, rebind the knob, break the file on
   purpose.

Each step is its own branch into `main`. Steps 1 to 4 are a good upstream proposal on their own.
