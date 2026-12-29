// Every thing the deck can do, by name. A layout (layout.js) puts these names on controls and
// gestures; this file is the one list of them, with what an editor needs to offer them:
//
//   label        short name, as on a key
//   description  one line
//   face         the face a key shows when this is its single press (layout default)
//   needs        what the control must give it: 'slot' (a session slot number)
//   available    whether it can act right now; a key whose single press cannot is greyed out
//   run          does it
//   quiet        no session refresh after it (it changes nothing in the app by itself)
//
// `run(d, k)` and `available(d)` get `d`, the deck (built in main.js): the active session store
// and app, the key sender, and the deck's own state. `k` is the pressed control: its flash index
// and, on a slot key, its 0-based slot. The stateful work (Voice, Model, the knob's effort pick)
// stays in main.js behind `d`; these are the entry points.

// `linked`: the same thing for a `claude rc` session the keys are aimed at (aim.js), sent over the
// link to that one session instead of typed into the app in front.
const typed = (label, description, face, cmd, linked) => ({
  label, description, face,
  run(d, k) {
    const s = aimed(d);
    if (s) return linked ? linked(d, k, s) : d.alert(k.index);
    const prov = d.provider();
    if (d.busyOpening(prov.id, k.index, d.host())) return;
    d.send(cmd(prov));
    d.ok(k.index);
  },
});

const aimed = d => (d.aimed ? d.aimed() : null);
const answer = behavior => (d, k, s) => d.answer(s, behavior, k.index);
const tell = cmd => (d, k, s) => d.tell(s, cmd, k.index);

const anyState = (d, state) => [...d.store().all.values()].some(s => s.state === state);

// The session a slot key points at, on the page shown.
// k.stride: the page offset when the press began, so a layout reload mid-press cannot shift it.
const slotOf = (d, k) => d.store().slot(k.slot + d.page() * (k.stride ?? d.slotsPerPage()));
function stillOpening(d, k, what) {
  const pid = d.provider().id;
  if (!d.launching(pid)) return false;
  d.log(`${what}: ${pid} is still opening`);
  d.alert(k.index);
  return true;
}

const ACTIONS = {
  'slot.jump': {
    label: 'Slot', description: 'Jump to the session in this slot.', face: 'slot', needs: ['slot'],
    run(d, k) {
      if (stillOpening(d, k, 'slot')) return;
      d.jump(slotOf(d, k), k.index);
    },
  },
  'slot.hide': {
    label: 'Hide', description: 'Hide the session in this slot until it does something new.', face: 'slot', needs: ['slot'],
    run(d, k) {
      if (stillOpening(d, k, 'slot')) return;
      const s = slotOf(d, k);
      // An empty slot has nothing to hide: it reacts like a tap on it.
      if (!s) return d.jump(s, k.index);
      d.store().hide(s.key);
      d.log(`hide ${s.key}`);
      d.ok(k.index);
    },
  },
  new: {
    label: 'New', description: "New session, in the chosen project's folder; opens the app if it is closed.", face: 'new',
    run(d, k) {
      const st = d.store();
      const prov = d.provider();
      if (d.appClosed(prov.id, d.host())) { d.startWithPicks(prov, st, false); d.ok(k.index); return; }
      const cmds = prov.actions.newSession
        ? prov.actions.newSession(st.projectFolder(), st.projectName())
        : [{ op: 'open', url: prov.newUrl(st.projectFolder()) }];
      // Starting something may launch the app if it is closed.
      d.send(cmds.map(c => ({ ...c, launch: true })));
      d.ok(k.index);
    },
  },
  approve: {
    ...typed('Approve', 'Approve the open card.', 'approve', p => p.actions.approve(), answer('allow')),
    available: d => (aimed(d) ? !!d.ask() : anyState(d, 'input')),
  },
  reject: {
    ...typed('Reject', 'Deny the open card.', 'reject', p => p.actions.reject(false), answer('deny')),
    available: d => (aimed(d) ? !!d.ask() : anyState(d, 'input')),
  },
  'composer.clear': typed('Clear', 'Clear the message box.', 'reject', p => p.actions.reject(true)),
  stop: {
    ...typed('Stop', 'Stop the agent.', 'stop', p => p.actions.stop(), tell({ op: 'stop' })),
    available: d => (aimed(d) ? ['working', 'input'].includes(aimed(d).state) : anyState(d, 'working')),
  },
  ship: typed('Ship', 'Type "push" and send it.', 'ship', p => p.actions.ship(), tell({ op: 'prompt', text: 'push' })),
  // A session with no terminal has no /plan command, so an rc session is asked in words.
  plan: typed('Plan', 'Type /plan and send it.', 'plan', p => p.actions.plan(false), tell({ op: 'prompt', text: 'Enter plan mode.' })),
  'code-review': typed('Review', 'Type /code-review and send it.', 'plan', p => p.actions.plan(true), tell({ op: 'command', name: 'code-review' })),
  'voice.toggle': {
    label: 'Voice', description: 'Tap to start dictation and tap again to send it, or hold to talk and let go to send.', face: 'voice',
    run: (d, k) => d.voice(k.index, false),
  },
  'voice.send-slow': {
    label: 'Voice (slow send)', description: "Like Voice, but waits longer before sending, for a long prompt's text to land.", face: 'voice',
    run: (d, k) => d.voice(k.index, true),
  },
  'voice.call': {
    label: 'Voice call', description: "Start the Claude app's spoken conversation (Talk to Claude) in the session on screen; again to end it. macOS only.", face: 'voice',
    run: (d, k) => d.voiceCall(k.index, k.id),
  },
  'voice.hold': {
    label: 'Hold to talk', description: 'As a long press on a key or round button: dictate while it is down, let go to send. On any other gesture, or on the knob, it is the same as Voice.', face: 'voice',
    run: (d, k) => d.voice(k.index, false),
  },
  'model.next': {
    label: 'Model', description: 'Next model.', face: 'model',
    run: (d, k) => d.model(k.index, false),
  },
  'model.default': {
    label: 'Default model', description: "Back to the app's default model.", face: 'model',
    run: (d, k) => d.model(k.index, true),
  },
  next: {
    label: 'Needs you', description: 'Jump to the session that has waited longest on you, then scroll to the bottom.', face: 'next',
    available: d => d.store().needsMe().length > 0,
    run(d, k) {
      if (stillOpening(d, k, 'next')) return;
      const prov = d.provider();
      const pid = prov.id;
      const host = d.host();
      const list = d.store().needsMe();
      // Jump to whoever waited longest, if anyone, then scroll the chat on screen to the bottom
      // (where the waiting message is), after the jump has had time to land.
      if (list.length) d.jump(list[0], k.index); else d.ok(k.index);
      if (aimed(d)) return; // no window to scroll
      const cmds = prov.actions.scrollBottom && prov.actions.scrollBottom();
      if (cmds) d.after(() => d.send(cmds, pid, host), list.length ? 600 : 0);
    },
  },
  'project.next': {
    label: 'Project', description: 'Next recent project: New opens there, and the slots show only its sessions.', face: 'project',
    available: d => d.store().projects.length > 0,
    run: (d, k) => project(d, k, st => st.cycleProject()),
  },
  'project.all': {
    label: 'All projects', description: 'Back to every project.', face: 'project',
    available: d => d.store().projects.length > 0,
    run: (d, k) => project(d, k, st => st.clearProject()),
  },
  'page.toggle': {
    label: 'Page', description: 'Next page of sessions; after the last one, back to the first.', face: 'page',
    run: (d, k) => turnPage(d, k, 1),
  },
  'page.prev': {
    label: 'Previous page', description: 'Previous page of sessions; before the first one, the last.', face: 'page',
    run: (d, k) => turnPage(d, k, -1),
  },
  'app.cycle': {
    label: 'App', description: 'Which app and PC the deck drives: auto (the app in front), each app, each remote PC.', face: 'page',
    run(d, k) {
      d.cycleMode();
      d.repaintAll();
      d.ok(k.index);
    },
  },
  'effort.down': {
    label: 'Effort down', description: 'One reasoning level down; applied once the knob rests.', face: 'effort',
    quiet: true,
    run: d => d.effortStep(-1),
  },
  'effort.up': {
    label: 'Effort up', description: 'One reasoning level up; applied once the knob rests.', face: 'effort',
    quiet: true,
    run: d => d.effortStep(1),
  },
  'effort.apply': {
    label: 'Apply effort', description: 'Apply the level picked with the knob now, without waiting.', face: 'effort',
    run: (d, k) => d.effortPress(k.index),
  },
  fireworks: {
    label: 'Fireworks', description: 'Fireworks across the pad for 15 seconds.', face: 'blank',
    quiet: true,
    run: d => d.fireworks(),
  },
  none: {
    label: 'Nothing', description: 'Does nothing.', face: 'blank',
    quiet: true,
    run: () => {},
  },
};

function turnPage(d, k, step) {
  const n = d.pageCount();
  // The page shown can lie past the end once its sessions are gone: step from the last one then.
  d.setPage((Math.min(d.page(), n - 1) + step + n) % n);
  d.repaintAll();
  d.ok(k.index);
}

function project(d, k, change) {
  const st = d.store();
  change(st);
  d.setPage(0);
  d.log(`project -> ${st.projectName() || 'all'} on ${d.target()}`);
  d.repaintAll();
  d.ok(k.index);
}

// The names the deck used before layouts, still accepted in config.json "gestures": each one's
// tap and hold. A bound name always ran as a tap, so a binding to one of these is its tap.
const LEGACY = {
  slot: ['slot.jump', 'slot.hide'],
  new: ['new', 'new'],
  approve: ['approve', 'approve'],
  reject: ['reject', 'composer.clear'],
  stop: ['stop', 'stop'],
  ship: ['ship', 'ship'],
  plan: ['plan', 'code-review'],
  model: ['model.next', 'model.default'],
  next: ['next', 'next'],
  project: ['project.next', 'project.all'],
  page: ['page.toggle', 'app.cycle'],
  voice: ['voice.toggle', 'voice.send-slow'],
  effort: ['effort.apply', 'effort.apply'],
  fireworks: ['fireworks', 'fireworks'],
  none: ['none', 'none'],
  knob: ['none', 'none'],
  blank: ['none', 'none'],
};

// An action name as written in a config file: today's names as they are, the old ones as their tap.
function actionName(name) {
  if (typeof name !== 'string') return null;
  if (Object.hasOwn(ACTIONS, name)) return name;
  if (Object.hasOwn(LEGACY, name)) return LEGACY[name][0];
  return null;
}

// The registry entry for a name, own entries only (never "constructor" and the like).
const action = name => (typeof name === 'string' && Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : null);

// Whether an action can act now. Offline, nothing is greyed out: the deck cannot tell.
function available(d, name) {
  const a = action(name);
  if (!a || !a.available || !d.store().online) return true;
  return !!a.available(d);
}

// Runs one action for a pressed control. Returns whether the session state should be refreshed
// after it (not after a quiet action, nor one that could not run).
function perform(d, name, k) {
  const a = action(name);
  if (!a) { d.log(`unknown action ${name}`); return true; }
  // A slot action on a control without a slot would act on whichever session sits in slot 1.
  if ((a.needs || []).includes('slot') && (k.slot === null || k.slot === undefined)) {
    d.log(`${name} on ${k.id}: the control has no slot; nothing done`);
    d.alert(k.index);
    return false;
  }
  a.run(d, k);
  return !a.quiet;
}

// The catalogue for editors: everything but the code.
function catalogue() {
  return Object.entries(ACTIONS).map(([name, a]) => ({
    name, label: a.label, description: a.description, face: a.face, needs: a.needs || [],
  }));
}

module.exports = { ACTIONS, LEGACY, action, actionName, available, perform, catalogue };
