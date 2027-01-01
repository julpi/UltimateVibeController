// QA of a pull request of this repository: the deck as it would be with the change merged into today's
// main, used from beginning to end, and GitHub is told whether it passed: the status `qa` on the pull
// request's last commit. It can be merged only with that.
//
//   node tools/qa.js 24                 all of it, and the status
//   node tools/qa.js 24 --try           the same without telling GitHub or keeping the result
//   node tools/qa.js 24 --only mock,scripted      some parts, for work on the change itself; implies --try
//
// The parts: tests (npm test), mock, scripted and real (qa/checks.js) and tester (qa/tester.js). The last
// two need Claude Code signed in here, and use a little of its plan.
//
// A pass counts for the merged tree it was given for. Run again, it answers at once while that tree is
// the same, and tests again when main or the change has moved on.
// Exit code: 0 passed, 2 failed, 1 it broke, which says nothing about the change: run it again.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { runChecks } = require('./qa/run');
const { startTester } = require('./qa/tester');
const { clean } = require('./qa/claude');

const PARTS = ['tests', 'mock', 'scripted', 'real', 'tester'];

// pull(): the pull request as GitHub gives it. status(sha, state, text, context): tells GitHub.
// work: how each part is done, { tests, checks, tester }, for tests of this file.
async function qa({ repo, number, pull, status, work, only = null, trial = !!only, log = console.log, env = process.env }) {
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
    const said = entry.conflict ? `It conflicts with ${p.base.ref} ${base.slice(0, 7)}`
      : `${good} of ${checks.length} checks${tester ? `, tester: ${tester.passed ? `passed, ${tester.steps} steps` : tester.why || `waits for a person to try ${tester.waiting.length}`}` : ''}, ${merged}`;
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
  const before = !trial && past.findLast(e => e.tree === tree);
  if (before && before.passed) return done({ ...before, head }, true);

  tell('pending', `Testing it ${merged}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-'));
  const copy = path.join(dir, 'tree');
  try {
    const commit = git('-c', 'user.name=qa', '-c', 'user.email=qa@localhost', 'commit-tree', tree, '-p', base, '-p', head, '-m', `#${number} ${merged}`);
    git('worktree', 'add', '-q', '--detach', copy, commit);
    const parts = only || PARTS;
    const checks = [];
    const told = c => { checks.push(c); log(`${c.passed ? 'ok  ' : 'FAIL'} ${c.kind}: ${c.name} (${(c.ms / 1000).toFixed(1)} s)`); };
    work.prepare(copy);
    if (parts.includes('tests')) told(await work.tests(copy));
    const kinds = parts.filter(k => ['mock', 'scripted', 'real'].includes(k));
    if (kinds.length) await work.checks({ tree: copy, kinds, told });
    // A person would not go on with a deck that fails the basics.
    const sound = checks.every(c => c.passed);
    const tester = parts.includes('tester') && sound ? await work.tester({ tree: copy, pull: p, diff: git('diff', base, commit) }) : null;
    const entry = { head, base, tree, passed: sound && (tester ? tester.passed : !parts.includes('tester')), at: new Date().toISOString(), checks, tester };
    if (!trial) {
      fs.writeFileSync(`${file}.new`, `${JSON.stringify([...past, entry], null, 2)}\n`);
      fs.renameSync(`${file}.new`, file);
    }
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
  if (!tester) return;
  log(`\nThe tester: ${tester.summary}`);
  for (const t of tester.tried) log(`${t.ok ? 'ok  ' : 'FAIL'} ${t.what}: ${t.saw}`);
  for (const f of tester.findings) log(`\n[${f.severity}] ${f.title}\n  steps: ${f.steps}\n  expected: ${f.expected}\n  saw: ${f.saw}`);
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
  checks({ tree, kinds, told }) {
    const own = path.join(tree, 'tools', 'qa', 'checks.js');
    const { CHECKS, SESSIONS } = require(fs.existsSync(own) ? own : './qa/checks');
    return runChecks({ tree, checks: CHECKS, sessions: SESSIONS, kinds, told });
  },
  tester: q => startTester({ ...q, log: l => console.log(`  ${l}`) }),
};

if (require.main === module) {
  const args = process.argv.slice(2);
  const number = Number(args[0]);
  const i = args.indexOf('--only');
  const only = i < 0 ? null : String(args[i + 1]).split(',');
  if (!Number.isInteger(number) || number < 1) throw new Error('which pull request? node tools/qa.js 24');
  if (only && !only.every(k => PARTS.includes(k))) throw new Error(`--only takes some of ${PARTS.join(',')}`);
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const [, name] = /[/:]([^/:]+\/[^/]+?)(?:\.git)?$/.exec(url);
  const gh = (...a) => JSON.parse(execFileSync('gh', ['api', ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }));
  qa({
    repo: ROOT, number, only, trial: !!only || args.includes('--try'), work,
    pull: () => gh(`repos/${name}/pulls/${number}`),
    status: (sha, state, description, context) => gh('-X', 'POST', `repos/${name}/statuses/${sha}`, '-f', `state=${state}`, '-f', `context=${context}`, '-f', `description=${description}`),
  }).then(out => process.exit(out.passed ? 0 : 2), e => { console.error(`QA did not finish: ${e.message}`); process.exit(1); });
}

module.exports = { qa, PARTS };
