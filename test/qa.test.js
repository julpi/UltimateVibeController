// What QA tells GitHub about a pull request, and when it has to test again. Its parts are made up here;
// they run for real with `node tools/qa.js`.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { qa, choose } = require('../tools/qa');
const { judge, desk, errand, flashes } = require('../tools/qa/tester');
const { answer } = require('../tools/qa/model');
const { CHECKS, SESSIONS } = require('../tools/qa/checks');
const { KINDS, hands, faultsOf, runChecks } = require('../tools/qa/run');

let dir;
let repo;
let told;
let ran;
let results;
let tester;
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (file, text) => { fs.writeFileSync(path.join(repo, file), text); git('add', '-A'); git('commit', '-qm', file); return git('rev-parse', 'HEAD'); };
// Another commit on main, or on the pull request.
const onMain = (file, text) => { git('checkout', '-q', 'main'); commit(file, text); git('push', '-q', 'origin', 'main'); };
const onPull = (file, text) => { git('checkout', '-q', 'change'); const sha = commit(file, text); git('push', '-q', 'origin', 'change', 'change:refs/pull/7/head'); return sha; };
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-test-'));
  repo = path.join(dir, 'repo');
  execFileSync('git', ['init', '-q', '--bare', path.join(dir, 'origin')]);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  git('remote', 'add', 'origin', path.join(dir, 'origin'));
  onMainFirst();
  git('checkout', '-q', '-b', 'change');
  onPull('new', 'one');
  told = [];
  ran = [];
  results = { tests: true, mock: true, scripted: true, real: true };
  tester = { passed: true, steps: 30, why: '', summary: '', tried: [], findings: [], not_verified: [], waiting: [] };
});
function onMainFirst() { commit('a', 'a'); git('push', '-q', 'origin', 'main'); }
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const check = kind => ({ name: kind, kind, passed: results[kind], ms: 1, ...(results[kind] ? {} : { why: 'because' }) });
const run = (more = {}) => qa({
  repo, number: 7, log: () => {}, feature: 'the new key',
  pull: () => ({ title: 'A change', body: '', head: { sha: git('rev-parse', 'change'), repo: { full_name: 'me/it' } }, base: { ref: 'main', repo: { full_name: 'me/it' } } }),
  reviewed: () => true,
  status: (sha, state, text, context) => told.push({ sha, state, text, context }),
  work: {
    prepare() {},
    async tests(tree) { ran.push(fs.readdirSync(tree).filter(f => f !== '.git').sort().join()); return check('tests'); },
    async checks({ kinds, words, told: t }) { ran.push(`${kinds} ${words}`); kinds.forEach(k => t(check(k))); },
    async tester({ diff, feature }) { ran.push(`tester: ${feature || /\+one/.test(diff)}`); return tester; },
  },
  ...more,
});
const states = () => told.map(t => t.state);

test('it tests the change merged into today\'s main, and says so on the last commit', async () => {
  onMain('b', 'b');
  const head = git('rev-parse', 'change');
  assert.equal((await run({ words: ['Stop'] })).passed, true);
  assert.deepEqual(ran, ['a,b,new', 'mock,real stop', 'tester: the new key']);
  assert.deepEqual(states(), ['pending', 'success']);
  assert.ok(told.every(t => t.sha === head && t.context === 'qa' && t.text.length <= 140));
  assert.match(told[1].text, /The feature on the simulator: 3 of 3 checks, tester: passed, 30 steps, merged with main [0-9a-f]{7}/);
  assert.equal(git('worktree', 'list').split('\n').length, 1);
});

test('one feature: the tests only when main has moved on, and it has to be said', async () => {
  await run();
  assert.deepEqual(ran, ['mock,real ', 'tester: the new key']);
  await assert.rejects(run({ feature: '' }), /--feature/);
});

test('everything, for a release: all parts and the whole change; it covers any feature, not the other way round', async () => {
  await run();
  ran.length = 0;
  await run({ full: true, feature: '' });
  assert.deepEqual(ran, ['a,new', 'mock,scripted,real null', 'tester: true']);
  ran.length = 0;
  await run({ feature: 'another key' });
  assert.deepEqual(ran, []);
});

test('a pass on the real pad also counts for the simulator, and not the other way round', async () => {
  await run();
  ran.length = 0;
  await run({ pad: 'real' });
  assert.equal(ran.length, 2);
  assert.match(told.at(-1).text, /^The feature on the real pad: /);
  await run();
  assert.equal(ran.length, 2);
});

test('the checks for a feature: by words of their names, and always one of each kind', () => {
  const names = words => choose(CHECKS, words).map(c => c.name);
  assert.equal(names([]).length, 2);
  assert.ok(names(['stop ends a turn']).includes('Stop ends a turn'));
  assert.equal(names(['stop ends a turn']).length, 2);
  assert.ok(names(['the window']).length >= 3);
  assert.throws(() => choose(CHECKS, ['no such thing']), /They are:/);
});

test('a pass holds while the merged tree is the same, and no longer', async () => {
  await run();
  told.length = ran.length = 0;
  await run();
  assert.deepEqual([states(), ran], [['success'], []]);
  await run({ feature: 'another key' });
  assert.deepEqual(ran, ['mock,real ', 'tester: another key']);
  told.length = 1;
  onMain('b', 'b');
  await run();
  assert.deepEqual(states(), ['success', 'pending', 'success']);
  onPull('new', 'two');
  results.mock = false;
  assert.equal((await run()).passed, false);
  assert.deepEqual(states().slice(3), ['pending', 'failure']);
});

test('more checks asked for: the pass from before does not cover them', async () => {
  await run({ words: ['Stop'] });
  ran.length = 0;
  await run();
  await run({ words: [' stop'] });
  assert.deepEqual(ran, []);
  await run({ words: ['Stop', 'another chat'] });
  assert.deepEqual(ran, ['mock,real another chat,stop', 'tester: the new key']);
  ran.length = 0;
  await run({ words: ['another chat'] });
  assert.deepEqual(ran, []);
});

test('a failure is tested again when asked again', async () => {
  results.real = false;
  assert.equal((await run()).passed, false);
  assert.ok(!ran.some(r => r.startsWith('tester')), 'the tester is not sent to a deck that fails the basics');
  results.real = true;
  assert.equal((await run()).passed, true);
});

test('what the tester finds, or could not see and matters, keeps it from passing', async () => {
  tester = { ...tester, passed: false, why: '1 finding', findings: [{ severity: 'high', title: 't', steps: 's', expected: 'e', saw: 'w' }] };
  assert.equal((await run()).passed, false);
  assert.equal(told.at(-1).state, 'failure');
});

test('what only a person can try waits for them, and passes once they have', async () => {
  await assert.rejects(run({ tried: 'looked' }), /left nothing/);
  tester = { ...tester, passed: false, why: '', not_verified: [{ what: 'w', why: 'y', wrong_place: true }], waiting: [{ what: 'w' }] };
  assert.equal((await run()).passed, false);
  assert.match(told.at(-1).text, /waits for a person to try 1/);
  // A try keeps nothing, so it still waits.
  await run({ feature: '', tried: 'looked', trial: true });
  assert.equal((await run()).passed, false);
  ran.length = 0;
  assert.equal((await run({ feature: '', tried: 'clicked Approve in the window' })).passed, true);
  assert.match(told.at(-1).text, /a person tried 1/);
  assert.equal((await run()).passed, true);
  assert.deepEqual(ran, []);
  onPull('new', 'two');
  await assert.rejects(run({ tried: 'looked' }), /left nothing/);
});

test('the tester sees what came and went between two commands, and runs out of them', async () => {
  const at = desk({ tree: path.join(__dirname, '..'), folder: dir, most: 6 });
  await at.open();
  try {
    await at.run(['hand', 'window']);
    await at.run(['keyboard', 'on']);
    await at.run(['down', 'key8']);
    const said = [];
    // The other chat at once, before the keys go out.
    for (const c of [['up', 'key8'], ['open', 'docs'], ['wait', '1500']]) said.push(await at.run(c));
    assert.match(said.join('\n'), /since the last command: [^]*the window gave it back[^]*key8 flashed red/);
    await assert.rejects(at.run(['look']), /Write your report/);
  } finally { await at.close(); }
});

test('the tester edits the layout in the window as a person does, and sees what the window says', async () => {
  const at = desk({ tree: path.join(__dirname, '..'), folder: dir });
  await at.open();
  const say = line => at.run(line.split(' '));
  try {
    await assert.rejects(say('edit drag key8 key10'), /edit start/);
    assert.match(await say('edit start'), /key8: Approve\n[^]*key10: Ship\n[^]*nothing changed yet/);
    const dragged = await say('edit drag key8 key10');
    assert.match(dragged, /key10: Approve\n[^]*changed, not saved/);
    assert.match(await say('edit drag key2 round1'), /the window says: Only a key can show this/);
    assert.match(await say('edit palette'), /button ship: Ship \(on the pad\)/);
    assert.match(await at.run(['edit', 'set', 'key10', 'label', 'Let it']), /label = Let it/);
    assert.match(await say('edit set key9 long'), /long = nothing/);
    assert.match(await say('edit file save'), /Saved to pad\.json/);
    assert.match(await say('edit save'), /edit mode is over[^]*key8: SHIP/i);
    await say('edit start');
    assert.match(await say('edit file load'), /show their usual face/);
    assert.match(await say('edit cancel'), /edit mode is over/);
    assert.match(await say('window-help'), /key9: Reject\. Tap: /);
    assert.match(await say('with shift key9'), /key9/);
    for (const wrong of ['edit fly', 'edit drag key8', 'edit file /etc/passwd', 'with alt key9']) await assert.rejects(say(wrong), undefined, wrong);
  } finally { await at.close(); }
});

test('the tester gives a real Claude tasks from a list, not its own words, and the deck no other computers', async () => {
  assert.deepEqual(errand(['run', 'made-here']), { ask: 'touch made-here' });
  assert.ok(errand(['hello']).say && errand(['question']).say && errand(['slow']).ask);
  for (const words of [['run'], ['run', '../x'], ['run', '-x'], ['run', 'a;id'], ['run', 'a\nid'], ['delete everything'], []]) assert.throws(() => errand(words), /hello, run NAME/);
  const at = desk({ tree: path.join(__dirname, '..'), folder: dir });
  await at.open();
  try { await assert.rejects(at.run(['config', '{"remotes": {"x": {"url": "http://127.0.0.1:1"}}}']), /no other computers/); } finally { await at.close(); }
});

test('it broke: an error, never a pass or a failure', async () => {
  await assert.rejects(run({ work: { prepare() {}, tests: async () => check('tests'), checks: async () => { throw new Error('not signed in'); } } }), /not signed in/);
  assert.deepEqual(states(), ['pending', 'error']);
  assert.equal(git('worktree', 'list').split('\n').length, 1);
});

test('some parts only: GitHub is told nothing, and it does not count', async () => {
  await run({ only: ['mock'] });
  assert.deepEqual(told, []);
  await run();
  assert.deepEqual(states(), ['pending', 'success']);
});

test('code nobody has reviewed is not run, except as a try', async () => {
  const asked = [];
  const reviewed = (sha, context) => { asked.push([sha, context]); return false; };
  await assert.rejects(run({ reviewed }), /has not passed its code review/);
  assert.deepEqual([asked, ran, told], [[[git('rev-parse', 'change'), 'review']], [], []]);
  await run({ reviewed, trial: true });
  assert.equal(ran.length, 2);
});

test('a Claude that was not seen to be guarded gets no task, however often it is asked', async () => {
  const given = [];
  let started = 0;
  let stopped = 0;
  const start = async () => { started++; return { ready: async () => { throw new Error('no guard'); }, ask: c => given.push(c), say: c => given.push(c), check() {}, spent: () => 0, stop: async () => { stopped++; } }; };
  const at = desk({ tree: path.join(__dirname, '..'), folder: dir, start });
  await at.open();
  try {
    for (const words of [['run', 'a'], ['run', 'a'], ['hello']]) await assert.rejects(at.run(['claude', ...words]), /no guard/);
    await at.run(['restart']);
    await assert.rejects(at.run(['claude', 'hello']), /no guard/);
    assert.match(await at.run(['claude?']), /no session yet/);
  } finally { await at.close(); }
  assert.deepEqual([given, started, stopped], [[], 1, 1]);
});

test('a conflict with main fails; a pull request from elsewhere is not run', async () => {
  onMain('new', 'other');
  assert.equal((await run()).passed, false);
  assert.match(told.at(-1).text, /conflicts with main/);
  const pull = () => ({ head: { sha: 'x', repo: { full_name: 'you/it' } }, base: { ref: 'main', repo: { full_name: 'me/it' } } });
  await assert.rejects(run({ pull }), /another repository/);
});

test('the tester\'s report: what passes and what does not', () => {
  const report = { summary: '', tried: [{ what: 'a', saw: 'b', ok: true }], findings: [], not_verified: [] };
  const finding = severity => ({ severity, title: 't', steps: 's', expected: 'e', saw: 'w' });
  assert.equal(judge(report, 20).passed, true);
  assert.equal(judge({ ...report, findings: [finding('low')] }, 20).passed, true);
  assert.equal(judge({ ...report, findings: [finding('medium')] }, 20).passed, false);
  assert.match(judge(report, 3).why, /only 3 steps/);
  assert.equal(judge({ ...report, tried: [{ what: 'a', saw: 'b', ok: false }] }, 20).passed, false);
  const untried = claimed => judge({ ...report, untried: [{ what: 'a', claimed }] }, 20);
  assert.equal(untried(false).passed, true);
  assert.match(untried(true).why, /1 part of the feature not tried/);
  const unseen = wrong_place => ({ ...report, not_verified: [{ what: 'w', why: 'y', wrong_place }] });
  assert.equal(judge(unseen(false), 20).passed, true);
  const waits = judge(unseen(true), 20);
  assert.deepEqual([waits.passed, waits.waiting.length], [false, 1]);
});

test('the made-up model does what the checks ask for; every kind has checks', () => {
  const tools = [{ name: 'Bash' }, { name: 'AskUserQuestion' }];
  const said = text => answer({ tools, messages: [{ role: 'user', content: text }] })[0];
  assert.equal(said('The shell command: touch x').input.command, 'touch x');
  assert.equal(said('The question: Which one?').name, 'AskUserQuestion');
  assert.equal(said('push').type, 'text');
  for (const kind of KINDS) assert.ok(CHECKS.some(c => c.kinds.includes(kind)), kind);
});

test('flashes on every screen are told apart: done, refused, and a key that turned to another request', () => {
  const tint = c => `<svg><rect width="100%" height="100%" fill="${c}" opacity="0.28"/></svg>`;
  const faces = { key8: '<svg></svg>', strip2: '<svg></svg>' };
  const look = flashes();
  const seen = () => look(id => faces[id] || '');
  assert.deepEqual(seen(), []);
  Object.assign(faces, { key8: tint('#22c55e'), strip2: tint('#ef4444') });
  // The round buttons and the knob show it on the screen above them.
  assert.deepEqual(seen(), ['strip2, above round2, flashed red: refused', 'key8 flashed green']);
  assert.deepEqual(seen(), []);
  faces.key8 = tint('#f5b014');
  assert.deepEqual(seen(), ['key8 flashed another colour: it now shows another request']);
});

test('what the deck does wrong while the tester uses it counts, also before a restart', async () => {
  const at = desk({ tree: path.join(__dirname, '..'), folder: dir });
  await at.open();
  try {
    assert.deepEqual(await at.faults(), []);
    await at.run(['config', '{"dimUnavailable": true}']);
    at.sim().log.push('uncaught: TypeError: x');
    await at.run(['restart']);
    assert.deepEqual(await at.faults(), ['uncaught: TypeError: x']);
  } finally { await at.close(); }
  const report = { summary: '', tried: [{ what: 'a', saw: 'b', ok: true }], findings: [], not_verified: [] };
  const bad = judge(report, 20, 5, ['the real pad was lost: gone']);
  assert.deepEqual([bad.passed, bad.why, bad.faults.length], [false, '1 fault of the deck', 1]);
});

test('a deck that is stuck is a fault, and holds nothing up', async () => {
  assert.deepEqual(await faultsOf({ log: [], faults: () => new Promise(() => {}) }, 50), ['the deck does not answer any more']);
  assert.deepEqual(await faultsOf({ log: ['uncaught: x'], faults: async () => { throw new Error('the deck ended (1)'); } }), ['the deck ended (1)', 'uncaught: x']);
});

test('a check says its slowest reaction, above all when it was too slow', async () => {
  const run = answerMs => runChecks({ tree: path.join(__dirname, '..'), kinds: ['mock'], sessions: SESSIONS, answerMs, checks: [{ name: 'x', kinds: ['mock'], open: 'login', async run({ press }) { await press('Tidy the docs'); await press('Add the export'); } }] });
  const [[good], [bad]] = await Promise.all([run(5000), run(0)]);
  assert.ok(good.passed && good.slowest > 30, JSON.stringify(good));
  assert.ok(!bad.passed && bad.slowest > 30, JSON.stringify(bad));
});

// A deck that answers when it is told to: what `hands` measures of it.
function slowDeck({ down = 0, up = 0, redraw = false, other = () => {} } = {}) {
  const faces = { key8: '<svg><text >APPROVE</text></svg>' };
  const watchers = new Set();
  const after = (ms, f) => new Promise(r => setTimeout(() => { f(); watchers.forEach(w => w()); r(); }, ms));
  const sim = {
    sent: [], log: [], svg: id => faces[id] || '', keyOf: () => undefined,
    texts: id => [...(faces[id] || '').matchAll(/<text >([^<]*)</g)].map(m => m[1]),
    watch(f) { watchers.add(f); return () => watchers.delete(f); },
    async until(test, ms) { const end = Date.now() + ms; while (!test()) { if (Date.now() > end) throw new Error('not within'); await new Promise(r => setTimeout(r, 2)); } },
    down: () => after(down, () => { if (redraw) faces.key8 = faces.key8.replace('<svg>', '<svg> '); }),
    up: id => after(up, () => { if (id === 'key8') faces.key8 = faces.key8.replace('</svg>', '<rect fill="#22c55e" opacity="0.28"/></svg>'); else sim.sent.push({ keys: '{ESC}' }); }),
    turn: () => after(up, () => { faces.strip3 = '<svg><text >EFFORT</text><text >xhigh</text></svg>'; }),
  };
  // Something else happens at once.
  const { down: press, turn } = sim;
  const meanwhile = f => (...a) => { setTimeout(() => { other(sim, faces); watchers.forEach(w => w()); }, 20); return f(...a); };
  return { ...sim, down: meanwhile(press), turn: meanwhile(turn) };
}
const reactions = async (options, act) => { const slow = []; await act(hands(slowDeck(options), slow, 150)); return slow; };

test('how long a control takes: from the touch to what answers that control, whatever else happens', async () => {
  const key = h => h.press('APPROVE');
  assert.deepEqual(await reactions({}, key), []);
  const times = [];
  await hands(slowDeck({ up: 60 }), [], 150, times).press('APPROVE');
  assert.ok(times.length === 1 && times[0] >= 80 && times[0] < 150, String(times));
  const late = /reacted after (1[5-9]|2)\d\d? ms/;
  const stops = { does: ({ sent }) => sent.some(c => c.keys === '{ESC}') };
  const other = (sim, faces) => { sim.sent.push({ op: 'open' }); sim.log.push('gesture single on key1'); faces.strip1 = '<svg><text >xhigh</text></svg>'; };
  // Nor is a key that turns to another request an answer to the press.
  const turned = (sim, faces) => { faces.key8 = faces.key8.replace('</svg>', '<rect fill="#f5b014" opacity="0.28"/></svg>'); };
  const [blocked, redrawn, asked, round, knob] = await Promise.all([
    reactions({ down: 200, up: 200 }, key),       // the deck does not even take the press
    reactions({ up: 200, redraw: true }, key),    // the key is redrawn for another reason first
    reactions({ up: 200, other: turned }, key),
    reactions({ up: 200, other }, h => h.press('round2', stops)),
    reactions({ up: 200, other }, h => h.turn(1, 'xhigh')),
  ]);
  await assert.rejects(reactions({}, h => h.press('round2')), /say what its press does/);
  for (const slow of [blocked, redrawn, asked, round, knob]) { assert.equal(slow.length, 1); assert.match(slow[0], late); }
});
