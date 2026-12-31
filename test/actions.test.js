// The action registry does what main.js's onPress switch did, branch by branch: each old action
// name, tapped and held, is run through its new name (actions.LEGACY) against a fake deck that
// records every call. The expected lists are read off the switch as of a9974d6.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ACTIONS, LEGACY, available, actionName, perform, catalogue } = require('../src/actions');

function fakeDeck(opts = {}) {
  const calls = [];
  const rec = name => (...args) => { calls.push([name, ...args]); };
  const sessions = opts.sessions || [];
  const st = {
    online: opts.online ?? true,
    all: new Map(sessions.map(s => [s.key, s])),
    projects: opts.projects || [],
    slot: n => sessions[n] || null,
    hide: rec('hide'),
    needsMe: () => sessions.filter(s => s.state === 'input' || s.state === 'error'),
    projectFolder: () => '/p',
    projectName: () => opts.projectName || null,
    cycleProject: rec('cycleProject'),
    clearProject: rec('clearProject'),
  };
  const prov = {
    id: 'claude',
    newUrl: f => `new:${f}`,
    actions: {
      approve: () => ['APPROVE'],
      reject: long => [long ? 'CLEAR' : 'REJECT'],
      stop: () => ['STOP'],
      ship: () => ['SHIP'],
      plan: long => [long ? 'REVIEW' : 'PLAN'],
      newSession: (folder, name) => [{ op: 'open', url: `new:${folder}:${name}` }],
      scrollBottom: opts.scroll ? () => ['BOTTOM'] : undefined,
    },
  };
  let page = opts.page || 0;
  const d = {
    store: () => st,
    provider: () => prov,
    host: () => 'local',
    assistantIsOpen: () => false,
    assistantIsPlace: () => false,
    assistantPeek: () => {},
    environmentPeek: () => true,
    assistantCanOpen: () => false,
    assistantClose: () => {},
    assistantNeeds: () => [],
    target: () => 'claude:local',
    log: () => {},
    send: rec('send'),
    ok: rec('ok'),
    alert: rec('alert'),
    after: (fn, ms) => { calls.push(['after', ms]); fn(); },
    launching: () => !!opts.launching,
    busyOpening: (pid, i) => { if (opts.launching) { calls.push(['busy', i]); return true; } return false; },
    appClosed: () => !!opts.closed,
    startWithPicks: (p, s, voice) => calls.push(['startWithPicks', voice]),
    jump: rec('jump'),
    page: () => page,
    setPage: n => { page = n; calls.push(['setPage', n]); },
    slotsPerPage: () => 6,
    pageCount: () => opts.pages || 2,
    repaintAll: rec('repaintAll'),
    cycleMode: rec('cycleMode'),
    voice: rec('voice'),
    voiceCall: rec('voiceCall'),
    model: rec('model'),
    effortStep: rec('effortStep'),
    effortPress: rec('effortPress'),
    fireworks: rec('fireworks'),
  };
  return { d, calls };
}

// Runs an old action the way the old switch got it: tapped (long false) or held.
function press(old, long, k, opts) {
  const { d, calls } = fakeDeck(opts);
  ACTIONS[LEGACY[old][long ? 1 : 0]].run(d, k);
  return calls;
}
const K = { id: 'key14', index: 13, slot: null };

test('approve, reject, stop, ship, plan: send the provider keys, then flash', () => {
  assert.deepEqual(press('approve', false, K), [['send', ['APPROVE']], ['ok', 13]]);
  assert.deepEqual(press('reject', false, K), [['send', ['REJECT']], ['ok', 13]]);
  assert.deepEqual(press('reject', true, K), [['send', ['CLEAR']], ['ok', 13]]);
  assert.deepEqual(press('stop', false, K), [['send', ['STOP']], ['ok', 13]]);
  assert.deepEqual(press('ship', false, K), [['send', ['SHIP']], ['ok', 13]]);
  assert.deepEqual(press('plan', false, K), [['send', ['PLAN']], ['ok', 13]]);
  assert.deepEqual(press('plan', true, K), [['send', ['REVIEW']], ['ok', 13]]);
});

test('typing keys wait while the app is still opening', () => {
  for (const old of ['approve', 'reject', 'stop', 'ship', 'plan']) {
    assert.deepEqual(press(old, false, K, { launching: true }), [['busy', 13]], old);
  }
});

test('slot: tap jumps, hold hides, on the page shown', () => {
  const sessions = Array.from({ length: 12 }, (_, i) => ({ key: `s${i}`, state: 'idle' }));
  const k = { id: 'key2', index: 1, slot: 1 };
  assert.deepEqual(press('slot', false, k, { sessions }), [['jump', sessions[1], 1]]);
  assert.deepEqual(press('slot', false, k, { sessions, page: 1 }), [['jump', sessions[7], 1]]);
  assert.deepEqual(press('slot', true, k, { sessions }), [['hide', 's1'], ['ok', 1]]);
});

test('slot: the page offset is the one the press began under', () => {
  const sessions = Array.from({ length: 14 }, (_, i) => ({ key: `s${i}`, state: 'idle' }));
  const k = { id: 'key1', index: 0, slot: 0, stride: 6 };
  // The deck's layout now says 7 per page; the press began under 6.
  const { d, calls } = fakeDeck({ sessions, page: 1 });
  d.slotsPerPage = () => 7;
  ACTIONS['slot.jump'].run(d, k);
  assert.deepEqual(calls, [['jump', sessions[6], 0]]);
});

test('slot: holding an empty slot falls through to the jump (which alerts)', () => {
  const k = { id: 'key2', index: 1, slot: 1 };
  assert.deepEqual(press('slot', true, k, { sessions: [] }), [['jump', null, 1]]);
});

test('slot: an app still opening alerts', () => {
  const k = { id: 'key2', index: 1, slot: 1 };
  assert.deepEqual(press('slot', false, k, { launching: true }), [['alert', 1]]);
  assert.deepEqual(press('slot', true, k, { launching: true }), [['alert', 1]]);
});

test('a slot action on a control without a slot does nothing and alerts', () => {
  const { d, calls } = fakeDeck({ sessions: [{ key: 'a' }] });
  assert.equal(perform(d, 'slot.hide', K), false);
  assert.equal(perform(d, 'slot.jump', K), false);
  assert.deepEqual(calls, [['alert', 13], ['alert', 13]]);
});

test('perform: runs, says whether to refresh, ignores unknown and inherited names', () => {
  const { d, calls } = fakeDeck();
  assert.equal(perform(d, 'ship', K), true);
  assert.equal(perform(d, 'none', K), false);
  assert.equal(perform(d, 'constructor', K), true);
  assert.equal(perform(d, 'teleport', K), true);
  assert.deepEqual(calls, [['send', ['SHIP']], ['ok', 13]]);
  assert.equal(actionName('constructor'), null);
  assert.equal(actionName('toString'), null);
});
test('new: opens a session with launch, or starts the closed app with its picks', () => {
  assert.deepEqual(press('new', false, K), [['send', [{ op: 'open', url: 'new:/p:null', launch: true }]], ['ok', 13]]);
  assert.deepEqual(press('new', false, K, { closed: true }), [['startWithPicks', false], ['ok', 13]]);
  // New has no hold: held, the old switch ran the same as a tap.
  assert.deepEqual(press('new', true, K), press('new', false, K));
});

test('voice and model hand over to the deck, with tap or hold', () => {
  assert.deepEqual(press('voice', false, K), [['voice', 13, false]]);
  assert.deepEqual(press('voice', true, K), [['voice', 13, true]]);
  assert.deepEqual(press('model', false, K), [['model', 13, false]]);
  assert.deepEqual(press('model', true, K), [['model', 13, true]]);
});

test('next: jumps to the longest wait, then scrolls to the bottom', () => {
  const sessions = [{ key: 'a', state: 'input' }, { key: 'b', state: 'idle' }];
  assert.deepEqual(press('next', false, K, { sessions, scroll: true }),
    [['jump', sessions[0], 13], ['after', 600], ['send', ['BOTTOM'], 'claude', 'local']]);
  assert.deepEqual(press('next', false, K, { sessions: [], scroll: true }),
    [['ok', 13], ['after', 0], ['send', ['BOTTOM'], 'claude', 'local']]);
  assert.deepEqual(press('next', false, K, { sessions: [] }), [['ok', 13]]);
  assert.deepEqual(press('next', false, K, { launching: true }), [['alert', 13]]);
});

test('page: tap flips the page, hold cycles the app', () => {
  assert.deepEqual(press('page', false, K), [['setPage', 1], ['repaintAll'], ['ok', 13]]);
  assert.deepEqual(press('page', false, K, { page: 1 }), [['setPage', 0], ['repaintAll'], ['ok', 13]]);
  assert.deepEqual(press('page', true, K), [['cycleMode'], ['repaintAll'], ['ok', 13]]);
});

test('page: goes round every page, both ways, and steps back in from past the end', () => {
  const to = (name, page, pages) => {
    const { d, calls } = fakeDeck({ page, pages });
    ACTIONS[name].run(d, K);
    return calls[0][1];
  };
  assert.deepEqual([0, 1, 2, 3].map(p => to('page.toggle', p, 4)), [1, 2, 3, 0]);
  assert.deepEqual([0, 1, 2, 3].map(p => to('page.prev', p, 4)), [3, 0, 1, 2]);
  assert.equal(to('page.toggle', 7, 3), 0);
  assert.equal(to('page.prev', 7, 3), 1);
  assert.equal(to('page.toggle', 0, 1), 0);
});

test('project: tap cycles, hold clears, both back to page 1', () => {
  assert.deepEqual(press('project', false, K, { page: 1 }), [['cycleProject'], ['setPage', 0], ['repaintAll'], ['ok', 13]]);
  assert.deepEqual(press('project', true, K), [['clearProject'], ['setPage', 0], ['repaintAll'], ['ok', 13]]);
});

test('effort (only through a binding) applies the knob pick', () => {
  assert.deepEqual(press('effort', false, K), [['effortPress', 13]]);
});

test('knob turns step the effort; fireworks and none', () => {
  const { d, calls } = fakeDeck();
  ACTIONS['effort.down'].run(d, K);
  ACTIONS['effort.up'].run(d, K);
  ACTIONS.fireworks.run(d, K);
  ACTIONS.none.run(d, K);
  assert.deepEqual(calls, [['effortStep', -1], ['effortStep', 1], ['fireworks']]);
});

test('fireworks and none, and the knob steps, skip the refresh after a press', () => {
  for (const n of ['fireworks', 'none', 'effort.down', 'effort.up']) assert.equal(ACTIONS[n].quiet, true, n);
  for (const n of Object.keys(ACTIONS).filter(n => !['fireworks', 'none', 'effort.down', 'effort.up'].includes(n))) {
    assert.ok(!ACTIONS[n].quiet, n);
  }
});

// Greying out (dimUnavailable). Which sessions light Approve, Reject and Stop: open-card.test.js.
test('availability follows the session state', () => {
  const idle = fakeDeck({ sessions: [{ key: 'a', state: 'idle' }] }).d;
  const waiting = fakeDeck({ sessions: [{ key: 'a', hostId: 'a', state: 'input', card: true }] }).d;
  const working = fakeDeck({ sessions: [{ key: 'a', hostId: 'a', state: 'working' }], projects: [{ name: 'x' }] }).d;
  for (const n of ['approve', 'reject', 'next']) {
    assert.equal(available(idle, n), false, n);
    assert.equal(available(waiting, n), true, n);
  }
  assert.equal(available(idle, 'stop'), false);
  assert.equal(available(working, 'stop'), true);
  assert.equal(available(idle, 'project.next'), false);
  assert.equal(available(working, 'project.next'), true);
  // Reject's hold works with nothing waiting.
  assert.equal(available(idle, 'composer.clear'), true);
  for (const n of ['slot.jump', 'new', 'ship', 'plan', 'model.next', 'page.toggle', 'voice.toggle']) {
    assert.equal(available(idle, n), true, n);
  }
});

test('offline, nothing is greyed out', () => {
  const d = fakeDeck({ online: false }).d;
  for (const n of Object.keys(ACTIONS)) assert.equal(available(d, n), true, n);
});

test('names: new as they are, old as their tap, unknown as null', () => {
  assert.equal(actionName('code-review'), 'code-review');
  assert.equal(actionName('plan'), 'plan');
  assert.equal(actionName('model'), 'model.next');
  assert.equal(actionName('teleport'), null);
});

test('the catalogue lists every action without code', () => {
  const c = catalogue();
  assert.equal(c.length, Object.keys(ACTIONS).length);
  for (const a of c) assert.equal(JSON.stringify(a).includes('function'), false);
});

test('voice.call hands over to the deck', () => {
  const { d, calls } = fakeDeck();
  perform(d, 'voice.call', { id: 'round1', index: -1, slot: null });
  assert.deepEqual(calls, [['voiceCall', -1, 'round1']]);
});
