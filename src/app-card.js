// The Claude app's own permission card: what it offers, and pressing its buttons by their
// accessibility names. The app has no shortcut for the menu of more allow options or for Add note,
// and a mode set by a hook does nothing there, so the buttons are the only way in.
//
// Names are matched, never positions: the app swaps Always allow and Allow once, leading with the one
// you picked last. They are the app's own words, so they are here and not in src/lang/.
//
// This file also runs inside osascript (app-card-mac.jxa), which has no require.
// `ax`: { root(), role(el), names(el), children(el), enabled(el), expanded(el), press(el), focus(el), wait(ms),
//         role, names and children give null when they could not be read,
//         moved(): the chat or the request this is for may have changed, late(): it waited too long }
const GROUP = /^(Permission request|Richiesta di autorizzazione): /;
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
const namesOf = (ax, el) => ax.names(el) || [];
const nameOf = (ax, el, words) => namesOf(ax, el).find(n => starts(n, words) || (words === CHOICES.once && SHORT_ONCE.includes(n)));

// The first element test(el) accepts, with the ones above it, or null. Last children first: an open
// card and its menu are at the end of the page, after a chat that can be long.
// missed(): called when a part of it was not looked at.
function find(ax, from, test, missed = () => {}) {
  const stack = [{ el: from, up: null }];
  for (let n = 0; stack.length && n < MAX_NODES; n++) {
    const at = stack.pop();
    if (test(at.el)) return at;
    const below = ax.children(at.el);
    if (!below) missed();
    for (const el of below || []) stack.push({ el, up: at });
  }
  if (stack.length) missed();
  return null;
}
// Chromium gives a button that opens a menu a role of its own.
const BUTTONS = ['AXButton', 'AXPopUpButton', 'AXMenuButton'];
const button = (ax, from, words) => {
  const hit = find(ax, from, el => BUTTONS.includes(ax.role(el)) && ax.enabled(el) && nameOf(ax, el, words));
  return hit && hit.el;
};

// The open card: { el, label }, or null. It is the group with that name; in a language whose name for
// it is not known, the smallest element that holds both Deny and an allow button, with the name of the
// group it is or is in. `label` is '' when there is none: then it cannot be told from another card.
function cardIn(ax) {
  const root = ax.root();
  if (!root) return null;
  const group = find(ax, root, el => ax.role(el) === 'AXGroup' && namesOf(ax, el).some(n => GROUP.test(n)));
  if (group) return { el: group.el, label: namesOf(ax, group.el).find(n => GROUP.test(n)) };
  const deny = find(ax, root, el => ax.role(el) === 'AXButton' && nameOf(ax, el, DENY));
  for (let at = deny && deny.up, n = 0; at && n < 6; at = at.up, n++) {
    if (!button(ax, at.el, [...MORE, ...CHOICES.always])) continue;
    for (let named = at, i = 0; named && i < 4; named = named.up, i++) {
      const label = ax.role(named.el) === 'AXGroup' && namesOf(ax, named.el)[0];
      if (label) return { el: at.el, label };
    }
    return { el: at.el, label: '' };
  }
  return null;
}

// The elements of a role in the window that test(el) accepts (null: it cannot tell), or null when a part of it could not be read
// or it is too big to look through whole: then there could be more. No more than two are looked for. An
// element can go away while the page is drawn, so it looks again before it gives up.
function some(ax, wanted, test = () => true) {
  for (let i = 0; i < 3; i++) {
    if (i) ax.wait(50);
    const out = [];
    let whole = true;
    const missed = () => { whole = false; };
    find(ax, ax.root(), el => {
      const role = ax.role(el);
      const hit = role === wanted && test(el);
      if (role === null || hit === null) missed();
      return hit && out.push(el) > 1;
    }, missed);
    if (whole) return out;
  }
  return null;
}
const UNREAD = 'the window is too big or could not be read whole';
// The groups with a name that test(name) accepts. One whose name could not be read may be one too.
const groups = (ax, test) => some(ax, 'AXGroup', el => { const names = ax.names(el); return names && names.some(test); });
// Why the card of this name cannot be told from another in the window, or null.
function twin(ax, label) {
  const all = groups(ax, n => n === label);
  return !all ? UNREAD : all.length > 1 ? 'more than one request is open' : null;
}
const menus = ax => some(ax, 'AXMenu');
// Why no menu can be used now, or null.
function noMenu(ax) {
  const open = menus(ax);
  return !open ? UNREAD : open.length ? 'a menu is open already' : null;
}
const menuItem = (ax, menu, words) => {
  const hit = find(ax, menu, el => ax.role(el) === 'AXMenuItem' && ax.enabled(el) && nameOf(ax, el, words));
  return hit && hit.el;
};
// The app draws a menu outside its card. It is this card's when the card's own button says that it is
// expanded and no other menu is open.
const expanded = (ax, label) => {
  const card = cardIn(ax);
  const more = card && card.label === label && button(ax, card.el, MORE);
  return !!more && ax.expanded(more) === true;
};
// Runs fn(menu) with the card's own menu open, and closes it again if it is still there. Call it with
// no menu open: that could be another card's, or one you are using.
function withMenu(ax, card, fn) {
  const more = button(ax, card.el, MORE);
  if (!more || !ax.press(more)) return null;
  for (let i = 0; i < 10 && !expanded(ax, card.label); i++) ax.wait(80);
  if (!expanded(ax, card.label)) return null;
  let open = menus(ax);
  for (let i = 0; i < 5 && open && !open.length; i++) { ax.wait(80); open = menus(ax); }
  const out = open && open.length === 1 ? fn(open[0]) : null;
  if (!out && expanded(ax, card.label)) ax.press(more);
  return out;
}
const scopeOf = (id, name) => (id === 'auto' || /session/i.test(name) ? 'session' : /all tasks|tutte le attività/i.test(name) ? 'userSettings' : 'lasting');

// What a choice is called, when that says more than the key does.
const PLAIN = ['Always allow', 'Consenti sempre'];

// What the open card offers besides allowing once: { label, summary, note, choices: [{ id, scope, name, detail }] }, or { error }. Opens its
// menu for a moment, because the items only exist while it is open. Allows nothing.
function read(ax) {
  const card = cardIn(ax);
  if (!card) return { error: 'no card on screen' };
  if (!card.label) return { error: 'the card has no name to know it by' };
  const not = twin(ax, card.label) || noMenu(ax);
  if (not) return { error: not };
  const found = {};
  const look = (id, el) => {
    if (!el || found[id]) return;
    const name = nameOf(ax, el, CHOICES[id]);
    found[id] = { id, scope: scopeOf(id, name), name, detail: id === 'always' && !starts(name, PLAIN) || / (on|for) /.test(name) ? name : '' };
  };
  for (const id of LASTING) look(id, button(ax, card.el, CHOICES[id]));
  const canNote = !!button(ax, card.el, NOTE);
  withMenu(ax, card, menu => { for (const id of LASTING) look(id, menuItem(ax, menu, CHOICES[id])); });
  if (ax.moved()) return { error: 'the chat or the request changed' };
  return { label: card.label, summary: card.label.replace(GROUP, ''), note: canNote, choices: LASTING.filter(id => found[id]).map(id => found[id]) };
}

// Why it is no longer the moment for a press, or null. The time last: the rest takes a while to read.
const over = ax => (ax.moved() ? 'err the chat or the request changed' : ax.late() ? 'err it waited too long' : null);
// The card that was read (`label`), as it is now: { card }, or { no } when nothing may be pressed on it.
// What is pressed is looked up on this very card, never on one that another look found.
function theCard(ax, label) {
  const no = over(ax);
  if (no) return { no };
  const card = cardIn(ax);
  if (!card) return { no: 'err no card on screen' };
  if (card.label !== label) return { no: 'err another request is open now' };
  const two = twin(ax, label);
  return two ? { no: `err ${two}` } : { card };
}

// Presses one choice, once, on the card that was read (`label`), and only the very option that was read
// (`name`; Allow once and Deny need none). "ok <choice>" or "err <reason>".
function pick(ax, { label, choice, name }) {
  const words = choice === 'deny' ? DENY : Object.keys(CHOICES).includes(choice) && CHOICES[choice];
  const plain = ['once', 'deny'].includes(choice);
  if (!words) return `err unknown choice ${choice}`;
  if (!label || (!plain && !name)) return 'err the card was not read';
  const { no: not, card } = theCard(ax, label);
  if (not) return not;
  const menu = choice !== 'deny' && noMenu(ax);
  if (menu) return `err ${menu}`;
  const the = el => (el && (plain || namesOf(ax, el).includes(name)) ? el : null);
  const onCard = c => the(button(ax, c.el, words));
  let no = null;
  // Everything is checked again right before the press. look(card): what to press.
  const press = look => {
    const now = theCard(ax, label);
    no = now.no || null;
    const el = now.card && look(now.card);
    if (el) no = over(ax); // looking takes a moment too
    return !!el && !no && ax.press(el);
  };
  const pressed = onCard(card) ? press(onCard)
    : choice !== 'deny' && withMenu(ax, card, open => press(() => { const el = the(menuItem(ax, open, words)); return expanded(ax, label) ? el : null; }));
  if (no) return no;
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

// The name of the only card in the window, for what comes before the pad has read it: { name }, or { no }.
function onlyCard(ax) {
  const card = cardIn(ax);
  if (!card) return { no: 'err no card on screen' };
  if (!GROUP.test(card.label)) return { no: 'err the card was not read' }; // no telling then how many there are
  const all = groups(ax, n => GROUP.test(n));
  if (!all) return { no: `err ${UNREAD}` };
  return all.length > 1 ? { no: 'err more than one request is open' } : { name: card.label };
}
// Allow once or Deny, as a tap on Approve or Reject says, by the card's own button: a shortcut would go
// into a note that is open. A card with its note open has neither.
function tap(ax, { choice }) {
  if (!['once', 'deny'].includes(choice)) return `err unknown choice ${choice}`;
  const { no, name } = onlyCard(ax);
  return no || pick(ax, { label: name, choice });
}

// Opens the card's own field for a note, with the cursor in it. It denies only once you send it. Without
// a label the pad has not read the card yet: then it must be the only one in the window.
function note(ax, { label }) {
  const no = over(ax);
  if (no) return no;
  const only = label ? { name: label } : onlyCard(ax);
  if (only.no) return only.no;
  const { name } = only;
  const mine = groups(ax, n => n === name);
  if (!mine) return `err ${UNREAD}`;
  if (mine.length > 1) return 'err more than one request is open';
  if (!mine.length) return cardIn(ax) ? 'err another request is open now' : 'err no card on screen';
  // Only within that card: another one may have its field open.
  const field = at => find(ax, at, el => /^AXText(Area|Field)$/.test(ax.role(el)) && nameOf(ax, el, FIELD));
  let hit = field(mine[0]);
  if (!hit) {
    const add = button(ax, mine[0], NOTE);
    if (!add) return 'err the card takes no note';
    const late = over(ax);
    if (late) return late;
    ax.press(add);
    for (let i = 0; i < 15 && !(hit = field(mine[0])); i++) ax.wait(80);
    // The app may have drawn the card anew.
    const now = hit ? [] : groups(ax, n => n === name);
    if (now && now.length === 1) hit = field(now[0]);
  }
  if (!hit) return 'err the field for the note did not open';
  if (ax.moved()) return 'err the chat or the request changed';
  ax.focus(hit.el);
  return 'ok note';
}

// Whether the chat on screen may have changed, from what the app logged since (see open-chat.js). A line
// only half written could say so.
function leftChat(log, chat) {
  if (typeof log !== 'string' || (log && !log.endsWith('\n')) || /\[startup-perf\] main window created/.test(log)) return true;
  return [...log.matchAll(/LocalSessions\.setFocusedSession: sessionId=(\S+)/g)].some(m => m[1] !== chat);
}

// Whether the request is still the one the deck showed: `asks` is the list of open requests the hook
// keeps in the chat's state file, each with when it came, and `text` that file now.
function sameRequest(text, asks) {
  try { return !!asks && JSON.stringify(JSON.parse(text).asks) === asks; } catch { return false; }
}

if (typeof module !== 'undefined') module.exports = { cardIn, read, pick, tap, note, leftChat, sameRequest };
