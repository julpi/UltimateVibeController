// Inside a Claude project: its key was pressed, that key is Back, and the other session keys are
// the project's sessions. The same keys, the same way in and out and the same peeking as the
// assistant's page (assistant-page.js), but these are ordinary sessions: a tap jumps, a hold hides,
// and Approve, Ship, Plan, Model and the rest stay as they are. New is Chat, which opens the
// project's own chat, for as long as the Project key is on the project itself.
//
// While peeking, the project is one more stop of the Project key, after the one it was opened from.
const { areaOf, sessionKeys } = require('./assistant-page');

const FIRST = { input: 0, error: 1, working: 2 };
const GESTURES = ['single', 'double', 'triple', 'long', 'left', 'right'];
const REMAP = { 'page.toggle': 'focus.next', 'page.prev': 'focus.prev' };
const PLACED = { new: 'focus.chat' };
// Sessions by position, on controls the project does not take: they are not on screen now.
const SLOTTED = { 'slot.jump': 'none', 'slot.hide': 'none' };

// Whether a layout has the session keys for it: Back, and two to list sessions on and turn pages.
const canGroup = controls => sessionKeys(controls).length > 2;

// `changed()`: called when what the keys do is about to change, or has.
function createProjectPage({ changed = () => {} } = {}) {
  let id = null;        // the project shown, or null
  let away = false;     // the Project key is on an environment (peeking)
  let origin = '';      // the environment it was opened from
  let opener = null;    // the key that is Back
  let page = 0;
  let name = '';
  let sessions = new Map(); // the project's sessions, by key
  let order = [];       // session key or null, in key order; each keeps its place
  let controls = {};
  let area = areaOf(controls);
  let skew = 0;         // the store's clock, for how long a session has been waiting
  const orders = new Map(); // project id -> its order when last left

  const perPage = () => (area.turn && order.length > area.rest.length ? area.rest.length - 1 : area.rest.length);
  const pages = () => Math.max(1, Math.ceil(order.length / perPage()));
  const isOpen = () => id !== null;
  const isPlace = () => isOpen() && !away;

  const membersOf = (st, project) => new Map([...st.all].filter(([, s]) => s.claudeProject && s.claudeProject.id === project));

  // Those gone leave their key empty, and new ones take the first empty key.
  function arrange() {
    order = order.map(k => (sessions.has(k) ? k : null));
    const placed = new Set(order);
    const rank = s => FIRST[s.state] ?? 3;
    const fresh = [...sessions.values()].filter(s => !placed.has(s.key)).sort((a, b) => rank(a) - rank(b) || b.lastActivity - a.lastActivity);
    for (const s of fresh) {
      const free = order.indexOf(null);
      if (free === -1) order.push(s.key); else order[free] = s.key;
    }
    while (order.length && order[order.length - 1] === null) order.pop();
  }

  // The sessions as the store has them now, and the controls of the layout in force.
  function update(st, inForce) {
    controls = inForce;
    area = areaOf(controls, opener);
    if (!isOpen()) return;
    sessions = membersOf(st, id);
    skew = st.clockSkew;
    if (!sessions.size || st.cfg.groupProjects === false || !canGroup(controls)) { close(); return; }
    arrange();
    page = Math.min(page, pages() - 1);
  }

  // `group`: the item on the pressed key `k` (project-groups.js).
  function open(st, group, k) {
    id = group.group;
    name = group.title;
    origin = st.projectName();
    opener = k.id;
    away = false;
    page = 0;
    order = (orders.get(id) || []).filter(Boolean);
    update(st, controls);
    changed();
  }

  function close() {
    if (!isOpen()) return;
    orders.set(id, order);
    // Before it is gone, so changes() can still tell what was different.
    changed();
    id = null; opener = null; away = false; page = 0; order = []; sessions = new Map();
  }

  // One press of the Project key while peeking: on to the next environment, or back to the project.
  function peek(st) {
    const known = st.projects.some(p => p.name.toLowerCase() === origin.toLowerCase());
    if (away && st.projectName().toLowerCase() === (known ? origin : '').toLowerCase()) { away = false; changed(); return; }
    // Still inside, so changes() can tell what New was.
    changed();
    away = true;
    st.cycleProject();
  }

  const bind = (cid, b) => (isOpen() ? over(cid, b) : b);
  const changes = (cid, b) => isOpen() && JSON.stringify(over(cid, b)) !== JSON.stringify(b);
  function over(cid, b) {
    if (cid === area.back) return { face: 'assistant.back', single: 'focus.back' };
    const at = area.rest.indexOf(cid);
    if (at === -1) {
      const own = { ...b };
      const map = { ...REMAP, ...SLOTTED, ...(away ? {} : PLACED) };
      for (const g of GESTURES) if (Object.hasOwn(map, b[g])) own[g] = map[b[g]];
      // Its own picture or name would say New.
      if (own.single === 'focus.chat') { own.face = 'assistant.chat'; delete own.image; delete own.icon; delete own.label; }
      return own;
    }
    if (cid === area.turn && pages() > 1) return { face: 'focus.next', single: 'focus.next' };
    const key = order[page * perPage() + at];
    return key ? { face: 'slot', single: 'focus.jump', long: 'focus.hide', thread: key } : { face: 'slot', thread: null };
  }

  // Runs one of the page's own actions, for the pressed control k. False: not one of them.
  function perform(d, action, k) {
    const turn = step => { page = (page + step + pages()) % pages(); d.repaintAll(); d.ok(k.index); };
    switch (action) {
      case 'focus.back': close(); d.repaintAll(); return true;
      case 'focus.next': turn(1); return true;
      case 'focus.prev': turn(-1); return true;
      case 'focus.chat': {
        const prov = d.provider();
        if (!prov.projectUrl) { d.alert(k.index); return true; }
        if (d.leaveChat) d.leaveChat();
        d.send([{ op: 'open', url: prov.projectUrl(id), launch: true }]);
        d.ok(k.index);
        return true;
      }
      case 'focus.jump': d.jump(sessions.get(k.thread) || null, k.index); return true;
      case 'focus.hide':
        d.store().hide(k.thread);
        d.log(`hide ${k.thread}`);
        d.ok(k.index);
        return true;
      default: return false;
    }
  }

  // The project's sessions that need you, longest wait first.
  const needs = () => [...sessions.values()].filter(s => s.state === 'input' || s.state === 'error').sort((a, b) => a.since - b.since);
  const session = key => {
    const s = sessions.get(key);
    return s ? { ...s, since: s.since + skew } : null;
  };
  // For the strip: the state on each of its keys over all pages, null for a gap.
  const states = () => order.map(k => (k ? sessions.get(k).state : null));
  return { update, open, close, peek, bind, changes, perform, needs, session, states, isOpen, isPlace, name: () => name, page: () => page, pages, perPage };
}

module.exports = { createProjectPage, canGroup };
