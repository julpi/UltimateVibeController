// The Claude app's own permission card: what it offers, and pressing its buttons by their
// accessibility names. The app has no shortcut for the menu of more allow options or for Add note,
// and a mode set by a hook does nothing there, so the buttons are the only way in.
//
// Names are matched, never positions: the app swaps Always allow and Allow once, leading with the one
// you picked last. They are the app's own words, so they are here and not in src/lang/.
//
// This file also runs inside osascript (app-card-mac.jxa), which has no require.
// `ax`: { root(), role(el), names(el), children(el), enabled(el), press(el), focus(el), wait(ms) }
const GROUP = /^Permission request: /;
const MORE = ['More allow options', 'Altre opzioni di autorizzazione'];
const DENY = ['Deny', 'Nega'];
const NOTE = ['Add note', 'Note', 'Aggiungi nota', 'Nota'];
const FIELD = ['Note for Claude', 'Nota per Claude'];
const CHOICES = {
  once: ['Allow once', 'Consenti una volta'],
  always: ['Always allow', 'Allow for this session', 'Allow session', 'Allow for all tasks', 'Allow all tasks',
    'Consenti sempre', 'Consenti per questa sessione', 'Consenti per tutte le attività'],
  auto: ['Allow and switch to Auto', 'Consenti e passa alla modalità automatica'],
};
const SHORT_ONCE = ['Allow', 'Once', 'Consenti']; // some cards; only as the whole name, others begin the same
const LASTING = ['always', 'auto'];
const MAX_NODES = 8000;

// The app can add text after a label, such as its shortcut.
const starts = (name, words) => words.some(w => name === w || (name.startsWith(w) && !/[\p{L}\p{N}]/u.test(name[w.length])));
const nameOf = (ax, el, words) => ax.names(el).find(n => starts(n, words) || (words === CHOICES.once && SHORT_ONCE.includes(n)));

// The first element test(el) accepts, with the ones above it, or null. Last children first: an open
// card and its menu are at the end of the page, after a chat that can be long.
function find(ax, from, test) {
  const stack = [{ el: from, up: null }];
  for (let n = 0; stack.length && n < MAX_NODES; n++) {
    const at = stack.pop();
    if (test(at.el)) return at;
    for (const el of ax.children(at.el)) stack.push({ el, up: at });
  }
  return null;
}
const button = (ax, from, words) => {
  const hit = find(ax, from, el => ax.role(el) === 'AXButton' && ax.enabled(el) && nameOf(ax, el, words));
  return hit && hit.el;
};

// The open card: { el, label }, or null. It is the group with that name; in a language whose name for
// it is not known, the smallest element that holds both Deny and an allow button.
function cardIn(ax) {
  const root = ax.root();
  if (!root) return null;
  const group = find(ax, root, el => ax.role(el) === 'AXGroup' && ax.names(el).some(n => GROUP.test(n)));
  if (group) return { el: group.el, label: ax.names(group.el).find(n => GROUP.test(n)) };
  const deny = find(ax, root, el => ax.role(el) === 'AXButton' && nameOf(ax, el, DENY));
  for (let at = deny && deny.up, n = 0; at && n < 6; at = at.up, n++) {
    if (!button(ax, at.el, [...MORE, ...CHOICES.always])) continue;
    for (let named = at, i = 0; named && i < 4; named = named.up, i++) {
      const label = ax.names(named.el)[0];
      if (label) return { el: at.el, label };
    }
    return { el: at.el, label: '' };
  }
  return null;
}

const menuItem = (ax, words) => {
  const hit = find(ax, ax.root(), el => ax.role(el) === 'AXMenuItem' && (!words || (ax.enabled(el) && nameOf(ax, el, words))));
  return hit && hit.el;
};
// Runs fn with the card's menu open, and closes it again if it is still there.
function withMenu(ax, card, fn) {
  const more = button(ax, card.el, MORE);
  if (!more) return null;
  if (!menuItem(ax)) {
    ax.press(more);
    for (let i = 0; i < 10 && !menuItem(ax); i++) ax.wait(80);
  }
  const out = fn();
  if (!out && menuItem(ax)) ax.press(more);
  return out;
}
const scopeOf = (id, name) => (id === 'auto' || /session/i.test(name) ? 'session' : /all tasks|tutte le attività/i.test(name) ? 'userSettings' : 'lasting');

// What the open card offers besides allowing once: { label, summary, note, choices: [{ id, scope }] }, or { error }. Opens its
// menu for a moment, because the items only exist while it is open. Allows nothing.
function read(ax) {
  const card = cardIn(ax);
  if (!card) return { error: 'no card on screen' };
  const found = {};
  const look = (id, el) => { if (el && !found[id]) found[id] = { id, scope: scopeOf(id, nameOf(ax, el, CHOICES[id])) }; };
  for (const id of LASTING) look(id, button(ax, card.el, CHOICES[id]));
  const canNote = !!button(ax, card.el, NOTE);
  withMenu(ax, card, () => { for (const id of LASTING) look(id, menuItem(ax, CHOICES[id])); });
  return { label: card.label, summary: card.label.replace(GROUP, ''), note: canNote, choices: LASTING.filter(id => found[id]).map(id => found[id]) };
}

const sameCard = (card, label) => !label || card.label === label;

// Presses one choice, once, on the card that was read (`label`). "ok <choice>" or "err <reason>".
function pick(ax, { label, choice }) {
  const words = Object.keys(CHOICES).includes(choice) && CHOICES[choice];
  if (!words) return `err unknown choice ${choice}`;
  const card = cardIn(ax);
  if (!card) return 'err no card on screen';
  if (!sameCard(card, label)) return 'err another request is open now';
  const direct = button(ax, card.el, words);
  const pressed = direct ? ax.press(direct) : withMenu(ax, card, () => { const el = menuItem(ax, words); return el && ax.press(el); });
  if (!pressed) return `err the card does not offer ${choice}`;
  // The app ignores some presses, such as one just after the card came up. Never pressed twice: by
  // then another request could be there.
  for (let i = 0; i < 15; i++) {
    ax.wait(100);
    const now = cardIn(ax);
    if (!now || now.label !== card.label) return `ok ${choice}`;
  }
  return 'err the card is still open after the press';
}

// Opens the card's own field for a note, with the cursor in it. It denies only once you send it.
function note(ax, { label }) {
  const field = () => find(ax, ax.root(), el => /^AXText(Area|Field)$/.test(ax.role(el)) && nameOf(ax, el, FIELD));
  let hit = field();
  if (!hit) {
    const card = cardIn(ax);
    if (!card) return 'err no card on screen';
    if (!sameCard(card, label)) return 'err another request is open now';
    const add = button(ax, card.el, NOTE);
    if (!add) return 'err the card takes no note';
    ax.press(add);
    for (let i = 0; i < 15 && !(hit = field()); i++) ax.wait(80);
  }
  if (!hit) return 'err the field for the note did not open';
  ax.focus(hit.el);
  return 'ok note';
}

if (typeof module !== 'undefined') module.exports = { cardIn, read, pick, note };
