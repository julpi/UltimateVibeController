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
// `not(d)`: why the key must not be typed now, if it must not: no chat is open, what it is for is in
// a chat that is not on screen, or the chat on screen has a question open, which these keys are not for.
const typed = (label, description, face, cmd, linked, not) => ({
  label, description, face,
  run(d, k) {
    const s = aimed(d);
    if (s) return linked ? linked(d, k, s) : d.alert(k.index);
    const why = not && not(d);
    if (why) { d.log(`${face}: not sent, ${why}`); return d.alert(k.index); }
    const prov = d.provider();
    if (d.busyOpening(prov.id, k.index, d.host())) return;
    d.send(cmd(prov));
    d.ok(k.index);
  },
});

const aimed = d => (d.aimed ? d.aimed() : null);
const answer = behavior => (d, k, s) => d.answer(s, behavior, k.index);
const tell = cmd => (d, k, s) => d.tell(s, cmd, k.index);

// Approve, Reject and Stop type into the app in front, so with no rc session chosen only that app's
// own sessions count (`inApp`), not one in a terminal or under `claude rc`.
const anyInApp = (d, test) => [...d.store().all.values()].some(s => s.inApp && test(s));
// They reach the chat on screen, so only that one counts: any, while the app does not tell which it
// is, and none while the pad is on its way to another.
const arriving = d => !!(d.arriving && d.arriving());
// The app is closed: its log and its sessions still say what was open last.
const closed = d => !!(d.appClosed && d.appClosed(d.provider().id, d.host()));
const here = (d, test) => !arriving(d) && !closed(d) && anyInApp(d, s => s.onScreen !== false && test(s));
const away = (d, test) => !here(d, test) && anyInApp(d, test);
const hasCard = s => s.card;
const hasQuestion = s => s.question;
const works = s => s.state === 'working';
// What waits on you where the deck looks now, longest wait first: the sessions of the chosen project,
// or on All every session and the assistant's subthreads. (On the assistant's own page Needs you is
// that page's.) Inside a Claude project, only its sessions.
function needsYou(d) {
  if (d.projectPage?.isPlace()) return d.projectPage.needs();
  const list = d.store().needsMe();
  return d.store().projectName() ? list : [...list, ...d.assistantNeeds()].sort((a, b) => a.since - b.since);
}
// Something waits for a yes or no: an open card, or a subthread while the assistant's page is open.
// Not a chat whose turn is over and that waits for your next message: that has no card to answer.
const canAnswer = d => (d.assistantWaiting && d.assistantWaiting()) ?? here(d, hasCard);
const ELSEWHERE = 'it is for a chat that is not on screen';
// What Ship, Plan and Review need: some chat to type into. A chat the deck does not list will do.
const NO_CHAT = 'no chat is open';
const noChat = d => (d.unsure && d.unsure() ? 'the app does not show the chosen session yet' : closed(d) || (d.store().openChat === null && !arriving(d)) ? NO_CHAT : null);
const hasChat = d => !!aimed(d) || !noChat(d);
function noAnswer(d) {
  if ((d.assistantWaiting && d.assistantWaiting()) !== undefined || here(d, hasCard)) return null;
  if (noChat(d)) return noChat(d);
  if (here(d, hasQuestion)) return 'the chat on screen has a question open, not a request';
  return away(d, s => s.card || s.question) ? ELSEWHERE : null;
}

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
    label: 'Slot', description: 'Jump to the session in this slot, or open the Claude project it stands for.', face: 'slot', needs: ['slot'],
    run(d, k) {
      const s = slotOf(d, k);
      // The key of a Claude project: its sessions take the session keys (project-page.js).
      if (s && s.group) { d.projectPage.open(d.store(), s, k); d.log(`inside project ${s.group}`); d.repaintAll(); return; }
      if (stillOpening(d, k, 'slot')) return;
      d.jump(s, k.index);
    },
  },
  'slot.hide': {
    label: 'Hide', description: 'Hide the session in this slot until it does something new.', face: 'slot', needs: ['slot'],
    run(d, k) {
      const s = slotOf(d, k);
      // A project's key hides nothing: there may be more behind it than you can see.
      if (s && s.group) return;
      if (stillOpening(d, k, 'slot')) return;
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
      leavePage(d);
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
    ...typed('Approve', 'Approve the open card.', 'approve', p => p.actions.approve(), answer('allow'), d => noAnswer(d)),
    available: d => (aimed(d) ? !!d.ask() : canAnswer(d)),
  },
  reject: {
    ...typed('Reject', 'Deny the open card.', 'reject', p => p.actions.reject(false), answer('deny'), d => noAnswer(d)),
    available: d => (aimed(d) ? !!d.ask() : canAnswer(d)),
  },
  'composer.clear': typed('Clear', 'Clear the message box.', 'reject', p => p.actions.reject(true)),
  stop: {
    ...typed('Stop', 'Stop the agent.', 'stop', p => p.actions.stop(), tell({ op: 'stop' }), d => noChat(d) || (away(d, works) && ELSEWHERE)),
    available: d => (aimed(d) ? ['working', 'input'].includes(aimed(d).state) : here(d, works)),
  },
  ship: { ...typed('Ship', 'Type "push" and send it.', 'ship', p => p.actions.ship(), tell({ op: 'prompt', text: 'push' }), noChat), available: hasChat },
  // A session with no terminal has no /plan command, so an rc session is asked in words.
  plan: { ...typed('Plan', 'Type /plan and send it.', 'plan', p => p.actions.plan(false), tell({ op: 'prompt', text: 'Enter plan mode.' }), noChat), available: hasChat },
  'code-review': { ...typed('Review', 'Type /code-review and send it.', 'plan', p => p.actions.plan(true), tell({ op: 'command', name: 'code-review' }), noChat), available: hasChat },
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
    label: 'Needs you', description: 'Jump to what has waited longest on you, in the chosen project or anywhere on All, then scroll to the bottom.', face: 'next',
    available: d => needsYou(d).length > 0,
    run(d, k) {
      if (stillOpening(d, k, 'next')) return;
      const prov = d.provider();
      const pid = prov.id;
      const host = d.host();
      const list = needsYou(d);
      // A subthread of the assistant has a link instead of a session.
      if (list.length && list[0].url && !list[0].key) { d.openUrl(list[0].url); d.ok(k.index); return; }
      // Jump to whoever waited longest, if anyone, then scroll the chat on screen to the bottom
      // (where the waiting message is), after the jump has had time to land.
      if (list.length) { if (!d.projectPage?.isPlace()) leavePage(d); d.jump(list[0], k.index); } else d.ok(k.index);
      if (aimed(d)) return; // no window to scroll
      const cmds = prov.actions.scrollBottom && prov.actions.scrollBottom();
      if (cmds) d.after(() => d.send(cmds, pid, host), list.length ? 600 : 0);
    },
  },
  'project.next': {
    label: 'Project', description: 'Next place to look: all, your assistant if the app has one, then each recent project. The slots, Needs you and New follow it.', face: 'project',
    available: d => d.store().projects.length > 0 || d.assistantCanOpen(),
    run(d, k) {
      const st = d.store();
      const inside = d.projectPage;
      if (inside?.isOpen()) {
        project(d, k, s => { if (d.environmentPeek()) inside.peek(s); else { inside.close(); s.cycleProject(); } });
        return;
      }
      const onAssistant = d.assistantIsPlace();
      if (!onAssistant && !st.projectName() && d.assistantCanOpen()) { d.assistantOpen(k); d.ok(k.index); return; }
      project(d, k, s => {
        moveOn(d);
        if (!onAssistant) { s.cycleProject(); return; }
        // On to the first project, whichever one the assistant's own key was pressed from.
        if (s.projectName()) s.clearProject();
        if (s.projects.length) s.cycleProject();
      });
    },
  },
  'project.all': {
    label: 'All projects', description: 'Back to every project.', face: 'project',
    available: d => d.store().projects.length > 0 || d.assistantCanOpen(),
    run: (d, k) => project(d, k, st => {
      d.projectPage?.close();
      const wasOpen = d.assistantIsOpen();
      moveOn(d);
      // Clearing gives the sessions new keys, so only when there is a project to clear.
      if (st.projectName() || !wasOpen) st.clearProject();
    }),
  },
  'page.toggle': {
    label: 'Page', description: 'Next page of sessions; after the last one, back to the first.', face: 'page',
    run: (d, k) => turnPage(d, k, 1),
  },
  'page.prev': {
    label: 'Previous page', description: 'Previous page of sessions; before the first one, the last.', face: 'page',
    run: (d, k) => turnPage(d, k, -1),
  },
  'assistant.open': {
    label: 'Assistant or session', description: "On a key's single press: your assistant on the first page (Codex: your Dot), and an ordinary session key on the others and in apps without one. Opens the page of its subthreads, or the assistant itself when they are not known.", face: 'assistant',
    available: d => d.assistantReady(),
    run: (d, k) => d.assistantOpen(k),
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
    label: 'Easter egg', description: 'The Easter egg: fireworks across the pad, or its screens shatter and fall, at random.', face: 'blank',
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

// The Project key goes from the assistant to another place: with "environmentPeek" its page stays
// and only the keys below follow, without it the page closes.
const moveOn = d => (d.environmentPeek() ? d.assistantPeek() : d.assistantClose());

// Off to a session, so the pad shows the sessions again.
function leavePage(d) {
  if (!d.assistantIsOpen() && !d.projectPage?.isOpen()) return;
  d.assistantClose();
  d.projectPage?.close();
  d.repaintAll();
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

module.exports = { needsYou, ACTIONS, LEGACY, action, actionName, available, perform, catalogue };
