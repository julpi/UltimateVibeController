// QA of a pull request of this repository: what it changes, used as a person would, on the deck as it
// would be merged into today's main. GitHub is told whether it passed: the status `qa` on the pull
// request's last commit. It is merged only with that.
//
//   node tools/qa.js 24 --feature "Skip on a question: hold it, and Claude goes on" --checks "a question,Stop ends"
//                                       that feature alone: the checks with these words in their name (on
//                                       their own, one basic check of each kind), then a short try of it
//   node tools/qa.js 24 --full          everything. Slow and costly: for a release, when asked for
//   ... --on pad                        on the pad on the desk instead of a simulated one, which shows the run with
//                                       a striped band. The deck must be stopped, so ask its owner each time
//   node tools/qa.js 24 --tried "what was done and seen"       a person has tried what the last run left to them,
//                                       and it was fine: only when they said so. That makes it a pass
//   ... --try                           the same without telling GitHub or keeping the result
//   ... --only mock,scripted            some parts, for work on the change itself; implies --try
//
// The parts: tests (npm test), mock, scripted and real (qa/checks.js) and tester (qa/tester.js). The last
// two need Claude Code signed in here, and use some of its plan; what the tester used is in the report.
// For one feature, npm test runs only when main has moved on since the change was made, because nobody
// has tried the two together, and a check with a real Claude is not done with a made-up model as well.
//
// The change's own code runs here under your account, as its npm test does: its checks, its simulator, its
// packages. So it has to be of this repository, and reviewed: its last commit needs the status `review`
// first. Only --try goes without, for who wrote the change.
//
// A pass counts for the merged tree and the feature it was given for. Run again, it answers at once while
// they are the same, and tests again when main or the change has moved on.
// Exit code: 0 passed, 2 failed, 1 it broke, which says nothing about the change: run it again.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { runChecks } = require('./qa/run');
const { startTester } = require('./qa/tester');
const { clean } = require('./qa/claude');
const { deckRuns } = require('./sim');

const PARTS = ['tests', 'mock', 'scripted', 'real', 'tester'];
// One check of each kind is always done: the deck shows the sessions, and a real Claude hears it.
const BASIC = { mock: 'every session shows what it is doing', real: 'Approve runs the command Claude asks for' };

// The checks for one feature. `words`: parts of their names.
function choose(checks, words) {
  const chosen = new Set();
  for (const w of words) {
    const found = checks.filter(c => c.name.toLowerCase().includes(w.trim().toLowerCase()));
    if (!found.length) throw new Error(`no check has "${w}" in its name. They are:\n${checks.map(c => `- ${c.name}`).join('\n')}`);
    found.forEach(c => chosen.add(c));
  }
  for (const [kind, name] of Object.entries(BASIC)) {
    if (![...chosen].some(c => c.kinds.includes(kind))) checks.filter(c => c.name === name).forEach(c => chosen.add(c));
  }
  return checks.filter(c => chosen.has(c));
}

// pull(): the pull request as GitHub gives it. reviewed(sha, context): whether that status says success. status(sha, state, text, context): tells GitHub.
// work: how each part is done, { tests, checks, tester }, for tests of this file.
async function qa({ repo, number, pull, reviewed, status, work, feature = '', words = [], full = false, pad = 'made-up', tried = '', only = null, trial = !!only, log = console.log, env = process.env }) {
  if (!full && !feature && !only && !tried) throw new Error('say what to test: --feature "what it changes, and what a person does with it". Everything is --full, for a release');
  const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const p = pull();
  if (!p.head.repo || p.head.repo.full_name !== p.base.repo.full_name) throw new Error(`#${number} comes from another repository: its code is not run here`);
  const head = p.head.sha;
  git('fetch', '-q', '--no-tags', 'origin', `+refs/heads/${p.base.ref}:refs/remotes/origin/${p.base.ref}`, `refs/pull/${number}/head`);
  const base = git('rev-parse', `refs/remotes/origin/${p.base.ref}`);
  const context = p.base.ref === 'main' ? 'qa' : `qa into ${p.base.ref}`;
  const tell = (state, said) => { if (!trial) status(head, state, said.slice(0, 140), context); };
  const merged = `merged with ${p.base.ref} ${base.slice(0, 7)}`;

  const file = path.join(path.resolve(repo, git('rev-parse', '--git-common-dir')), 'qa', `${number}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const past = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  const done = (entry, again) => {
    const { checks, tester } = entry;
    const good = checks.filter(c => c.passed).length;
    const waits = tester && !tester.passed && !tester.why;
    const said = entry.conflict ? `It conflicts with ${p.base.ref} ${base.slice(0, 7)}`
      : `${entry.full ? 'Everything' : 'The feature'} on the ${entry.pad === 'real' ? 'real pad' : 'simulator'}: ${good} of ${checks.length} checks${tester ? `, tester: ${tester.passed ? `passed, ${tester.steps} steps` : waits && entry.tried ? `passed, and a person tried ${tester.waiting.length}` : tester.why || `waits for a person to try ${tester.waiting.length}`}` : ''}, ${merged}`;
    tell(entry.passed ? 'success' : 'failure', said);
    log(`#${number} at ${head.slice(0, 7)}: ${entry.passed ? 'passed' : 'FAILED'}${again ? ' before, and nothing has changed' : ''}. ${said}`);
    if (!again || !entry.passed) report(entry, log);
    return entry;
  };

  let tree;
  try { tree = git('merge-tree', '--write-tree', base, head).split('\n')[0]; } catch (e) {
    if (e.status !== 1) throw e;
    return done({ head, base, tree: '', conflict: true, passed: false, checks: [] });
  }
  const keep = entry => {
    if (trial) return;
    fs.writeFileSync(`${file}.new`, `${JSON.stringify([...past, entry], null, 2)}\n`);
    fs.renameSync(`${file}.new`, file);
  };
  if (tried) {
    const last = past.findLast(e => e.tree === tree);
    if (!last || last.passed || !last.checks.every(c => c.passed) || !last.tester || last.tester.why) throw new Error('the last run of this version left nothing that only a person has to try');
    const entry = { ...last, head, passed: true, tried, at: new Date().toISOString() };
    keep(entry);
    return done(entry);
  }
  // The words that chose the checks count too: on the same tree they name the same ones.
  words = [...new Set(words.map(w => w.trim().toLowerCase()))].sort();
  const covers = e => e.full || (!full && e.feature === feature && words.every(w => (e.words || []).includes(w)));
  const before = !trial && past.findLast(e => e.tree === tree && (pad !== 'real' || e.pad === 'real') && covers(e));
  if (before && before.passed) return done({ ...before, head }, true);

  const review = p.base.ref === 'main' ? 'review' : `review into ${p.base.ref}`;
  if (!trial && !reviewed(head, review)) throw new Error(`${head.slice(0, 7)} has not passed its code review (the status "${review}"), and its code would run here under your account`);
  tell('pending', `Testing it ${merged}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-'));
  const copy = path.join(dir, 'tree');
  try {
    const commit = git('-c', 'user.name=qa', '-c', 'user.email=qa@localhost', 'commit-tree', tree, '-p', base, '-p', head, '-m', `#${number} ${merged}`);
    git('worktree', 'add', '-q', '--detach', copy, commit);
    const untried = tree !== git('rev-parse', `${head}^{tree}`);
    const parts = only || (full ? PARTS : PARTS.filter(k => k !== 'scripted' && (k !== 'tests' || untried)));
    const checks = [];
    const told = c => { checks.push(c); log(`${c.passed ? 'ok  ' : 'FAIL'} ${c.kind}: ${c.name} (${(c.ms / 1000).toFixed(1)} s${c.slowest ? `, slowest answer ${c.slowest} ms` : ''})`); };
    work.prepare(copy);
    if (parts.includes('tests')) told(await work.tests(copy));
    const kinds = parts.filter(k => ['mock', 'scripted', 'real'].includes(k));
    if (kinds.length) await work.checks({ tree: copy, kinds, pad, words: full || (only && !words.length) ? null : words, told });
    // A person would not go on with a deck that fails the basics.
    const sound = checks.every(c => c.passed);
    const tester = parts.includes('tester') && sound ? await work.tester({ tree: copy, pad, pull: p, covered: checks.filter(c => c.kind !== 'tests').map(c => c.name), ...(full ? { diff: git('diff', base, commit) } : { feature }) }) : null;
    const entry = { head, base, tree, full, feature, words, pad, passed: sound && (tester ? tester.passed : !parts.includes('tester')), at: new Date().toISOString(), checks, tester };
    keep(entry);
    return done(entry);
  } catch (e) {
    tell('error', 'QA did not finish: run it again');
    throw e;
  } finally {
    try { git('worktree', 'remove', '--force', copy); } catch { /* it was never made */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function report({ checks, tester }, log) {
  for (const c of checks.filter(x => !x.passed)) log(`\nFAILED ${c.kind}: ${c.name}\n${c.why}`);
  const usd = checks.reduce((n, c) => n + (c.usd || 0), 0);
  if (usd) log(`The checks with real Claude used ${usd < 0.01 ? 'less than $0.01' : `$${usd.toFixed(2)}`}.`);
  if (!tester) return;
  log(`\nThe tester${tester.cost ? ` (${tester.cost})` : ''}: ${tester.summary}`);
  for (const f of tester.faults || []) log(`FAULT ${f}`);
  for (const t of tester.tried) log(`${t.ok ? 'ok  ' : 'FAIL'} ${t.what}: ${t.saw}`);
  for (const f of tester.findings) log(`\n[${f.severity}] ${f.title}\n  steps: ${f.steps}\n  expected: ${f.expected}\n  saw: ${f.saw}`);
  if ((tester.untried || []).length) log(`\nNot tried:\n${tester.untried.map(t => `- ${t.what}${t.claimed ? ' (THE FEATURE SAYS SO ITSELF)' : ''}`).join('\n')}`);
  if (tester.not_verified.length) log('\nNot verified:');
  for (const n of tester.not_verified) log(`- ${n.what}: ${n.why}${n.wrong_place ? ' COULD SEND AN ANSWER TO THE WRONG PLACE: a person has to try it' : ''}`);
}

// ---------- the parts ----------
const ROOT = path.join(__dirname, '..');
const work = {
  // The packages installed here, if the change wants the same ones.
  prepare(tree) {
    const lock = dir => fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8');
    const at = require.resolve('node-hid');
    if (lock(tree) === lock(ROOT)) fs.symlinkSync(at.slice(0, at.lastIndexOf(`node_modules${path.sep}`) + 'node_modules'.length), path.join(tree, 'node_modules'));
    else execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: tree, stdio: 'ignore' });
  },
  async tests(tree) {
    const at = Date.now();
    // Where Playwright and its browser are, for the tests that need them.
    const browser = Object.fromEntries(['NODE_PATH', 'PLAYWRIGHT_BROWSERS_PATH'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
    const child = spawn(process.execPath, ['--test', '--test-reporter', 'tap'], { cwd: tree, env: { ...clean(process.env), ...browser, HOME: process.env.HOME }, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    const code = await new Promise(r => child.on('exit', r));
    const n = word => Number((new RegExp(`^# ${word} (\\d+)`, 'm').exec(out) || [])[1] || 0);
    const why = (out.match(/^not ok .*(\n(?!(not )?ok |# ).*)*/gm) || []).map(t => t.split('\n').slice(0, 14).join('\n')).join('\n') || `npm test ended with ${code}`;
    const passed = code === 0 && n('pass') > 0;
    return { name: `${n('pass')} of ${n('tests')} tests, ${n('skipped')} skipped`, kind: 'tests', passed, ms: Date.now() - at, ...(passed ? {} : { why }) };
  },
  // The change's own checks: it may add some, or change what they expect.
  checks({ tree, pad, kinds, words, told }) {
    const own = path.join(tree, 'tools', 'qa', 'checks.js');
    const { CHECKS, SESSIONS } = require(fs.existsSync(own) ? own : './qa/checks');
    return runChecks({ tree, pad, checks: words ? choose(CHECKS, words) : CHECKS, sessions: SESSIONS, kinds, told });
  },
  tester: q => startTester({ ...q, log: l => console.log(`  ${l}`) }),
};

if (require.main === module) {
  const args = process.argv.slice(2);
  const number = Number(args[0]);
  const after = name => { const i = args.indexOf(name); return i < 0 ? '' : String(args[i + 1] || ''); };
  const list = name => after(name).split(',').map(s => s.trim()).filter(Boolean);
  const only = args.includes('--only') ? list('--only') : null;
  if (!Number.isInteger(number) || number < 1) throw new Error('which pull request? node tools/qa.js 24');
  const on = after('--on') || 'simulator';
  if (!['pad', 'simulator'].includes(on)) throw new Error('--on takes pad or simulator');
  if (on === 'pad' && deckRuns()) throw new Error('the deck is running and has the pad: ask whoever uses it before stopping it');
  if (only && !only.every(k => PARTS.includes(k))) throw new Error(`--only takes some of ${PARTS.join(',')}`);
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const [, name] = /[/:]([^/:]+\/[^/]+?)(?:\.git)?$/.exec(url);
  const gh = (...a) => JSON.parse(execFileSync('gh', ['api', ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }));
  qa({
    repo: ROOT, number, only, feature: after('--feature'), words: list('--checks'), full: args.includes('--full'), tried: after('--tried'), pad: on === 'pad' ? 'real' : 'made-up', trial: !!only || args.includes('--try'), work,
    pull: () => gh(`repos/${name}/pulls/${number}`),
    // The newest of each context.
    reviewed: (sha, context) => gh(`repos/${name}/commits/${sha}/status?per_page=100`).statuses.some(s => s.context === context && s.state === 'success'),
    status: (sha, state, description, context) => gh('-X', 'POST', `repos/${name}/statuses/${sha}`, '-f', `state=${state}`, '-f', `context=${context}`, '-f', `description=${description}`),
  }).then(out => process.exit(out.passed ? 0 : 2), e => { console.error(`QA did not finish: ${e.message}`); process.exit(1); });
}

module.exports = { qa, choose, PARTS };
