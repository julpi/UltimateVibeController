// The review of a pull request: rounds, what passes, and the status GitHub asks for.
// Real git in a throwaway repository; the reviewer and GitHub are made up.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { review, reviewer, askCodex, pluginIn } = require('../tools/review');

const dirs = [];
after(() => dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true })));
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'review-test-')); dirs.push(d); return d; };
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };

const finding = (severity, title = 'Loses a press') => ({ severity, title, body: 'why', file: 'a', line_start: 1, line_end: 1, confidence: 0.9, recommendation: 'fix it' });
const fine = { verdict: 'approve', summary: 'ok', findings: [], next_steps: [] };
const bad = (...findings) => ({ verdict: 'needs-attention', summary: 'no', findings, next_steps: [] });

function rig() {
  const dir = temp();
  const origin = path.join(dir, 'origin.git');
  const work = path.join(dir, 'work');
  const git = (at, ...a) => execFileSync('git', a, { cwd: at, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  git(dir, 'clone', '-q', origin, work);
  const commit = (file, text) => { fs.writeFileSync(path.join(work, file), text); git(work, 'add', '-A'); git(work, 'commit', '-qm', file); };
  git(work, 'checkout', '-q', '-B', 'main');
  commit('a', 'one\n');
  git(work, 'push', '-q', 'origin', 'main');
  git(work, 'checkout', '-q', '-b', 'change');
  const r = { work, asked: [], statuses: [], answers: [], from: 'me/deck', base: 'main' };
  r.git = (...a) => git(work, ...a);
  const publish = () => git(work, 'push', '-qf', 'origin', 'change:refs/pull/7/head');
  r.push = text => { commit('b', text); publish(); };
  r.mainMoves = () => {
    git(work, 'checkout', '-q', 'main'); commit('c', 'new in main\n'); git(work, 'push', '-q', 'origin', 'main');
    git(work, 'checkout', '-q', 'change'); git(work, 'merge', '-q', '--no-edit', 'main'); publish();
  };
  r.now = () => `${git(work, 'merge-base', 'main', 'change')}...${r.head()}`;
  r.head = () => git(work, 'rev-parse', 'change');
  r.worktrees = () => git(work, 'worktree', 'list').split('\n').length;
  r.review = (more = {}) => review({
    repo: work, number: 7, env, log: () => {},
    pull: () => ({ number: 7, title: 'A change', head: { sha: r.head(), repo: { full_name: r.from } }, base: { ref: r.base, repo: { full_name: 'me/deck' } } }),
    status: (sha, state, said, context) => r.statuses.push({ sha, state, said, context }),
    ask: q => {
      r.asked.push({ ...q, sees: fs.readFileSync(path.join(q.tree, 'b'), 'utf8') });
      const a = r.answers.shift();
      if (a instanceof Error) throw a;
      return a;
    },
    ...more,
  });
  r.push('first\n');
  return r;
}
const last = r => r.statuses.at(-1);

test('Codex sees the pull request as pushed, and no findings is a pass on that commit', () => {
  const r = rig();
  r.answers = [fine];
  const out = r.review();
  assert.equal(out.passed, true);
  assert.equal(r.asked[0].sees, 'first\n');
  assert.deepEqual(r.statuses.map(s => [s.sha, s.state]), [[r.head(), 'pending'], [r.head(), 'success']]);
  assert.equal(r.worktrees(), 1);
});

test('medium and worse block, low does not', () => {
  for (const [severity, state] of [['critical', 'failure'], ['high', 'failure'], ['medium', 'failure'], ['low', 'success']]) {
    const r = rig();
    r.answers = [bad(finding(severity))];
    r.review();
    assert.equal(last(r).state, state, severity);
  }
});

test('needs-attention without a finding is not a pass', () => {
  const r = rig();
  r.answers = [bad()];
  assert.equal(r.review().passed, false);
});

test('the next round is told what was found and what Claude answered', () => {
  const r = rig();
  r.answers = [bad(finding('high', 'Loses a press')), fine];
  r.review();
  r.push('second\n');
  const out = r.review({ replies: 'Fixed by waiting for the release.' });
  assert.equal(out.round, 2);
  assert.match(r.asked[1].focus, /Loses a press/);
  assert.match(r.asked[1].focus, /Fixed by waiting for the release\./);
});

test('the same change is not reviewed twice, unless there is an answer to the findings', () => {
  const r = rig();
  r.answers = [bad(finding('high')), fine];
  r.review();
  const again = r.review();
  assert.deepEqual([r.asked.length, again.passed, again.findings.length], [1, false, 1]);
  r.review({ replies: 'Not so: the caller holds the lock.' });
  assert.deepEqual([r.asked.length, last(r).state], [2, 'success']);
});

test('taking main in keeps the pass: the change itself is the same', () => {
  const r = rig();
  r.answers = [fine];
  r.review();
  r.mainMoves();
  r.review();
  assert.equal(r.asked.length, 1);
  assert.deepEqual([last(r).sha, last(r).state], [r.head(), 'success']);
});

test('after three rounds no reviewer is asked again, and the change stays blocked', () => {
  const r = rig();
  r.answers = [1, 2, 3].map(() => bad(finding('high')));
  for (const text of ['1\n', '2\n', '3\n']) { r.push(text); r.review(); }
  r.push('4\n');
  const out = r.review();
  assert.deepEqual([r.asked.length, out.passed, out.decide], [3, false, true]);
  assert.deepEqual([last(r).sha, last(r).state], [r.head(), 'failure']);
});

const three = r => { r.answers = [1, 2, 3].map(() => bad(finding('high'))); for (const text of ['1\n', '2\n', '3\n']) { r.push(text); r.review(); } };

test('after three rounds the author says how each finding was settled, and that ends the review', () => {
  const r = rig();
  three(r);
  assert.equal(last(r).state, 'failure');
  r.push('fixed after the third\n');
  const out = r.review({ at: r.now(), settled: '1. Fixed: it waits for the release.' });
  assert.deepEqual([r.asked.length, out.passed, last(r).sha, last(r).state], [3, true, r.head(), 'success']);
  assert.equal(last(r).said, 'Three rounds done, the last with 1 high, settled by the author');
  r.mainMoves();
  r.review();
  assert.deepEqual([r.asked.length, last(r).sha, last(r).state], [3, r.head(), 'success']);
});

test('what comes after that is a new change, and its reviewer hears how things were settled', () => {
  const r = rig();
  three(r);
  r.review({ at: r.now(), settled: 'Left: only on a pad with no knob.' });
  r.answers = [bad(finding('high'))];
  r.push('4\n');
  assert.deepEqual([r.review().round, last(r).state], [1, 'failure']);
  assert.match(r.asked[3].focus, /only on a pad with no knob/);
});

test('the same edit moved to another function is a new change', () => {
  const r = rig();
  const body = ['{', '  x', '  y', '  z', '  end', '}'];
  const two = at => ['function one()', ...body, 'function two()', ...body].map((l, i) => (i === at ? '  pressed' : l)).join('\n');
  r.push(two(3));
  r.answers = [fine, bad(finding('high'))];
  r.review();
  r.push(two(10));
  assert.equal(r.review().passed, false);
});

test('main taken in by hand, with something more in the merge, is a new change', () => {
  const r = rig();
  r.answers = [fine, fine];
  r.review();
  r.mainMoves();
  fs.writeFileSync(path.join(r.work, 'a'), 'slipped in\n');
  r.git('commit', '-qa', '--amend', '--no-edit');
  r.git('push', '-qf', 'origin', 'change:refs/pull/7/head');
  r.review();
  assert.equal(r.asked.length, 2);
});

test('a pass against another branch does not cover what that branch adds to main', () => {
  const r = rig();
  r.git('push', '-q', 'origin', 'change:refs/heads/under');
  r.base = 'under';
  r.push('on top\n');
  r.answers = [fine, fine];
  r.review();
  r.base = 'main';
  r.review();
  assert.equal(r.asked.length, 2);
});

test('a local branch called origin/main is not taken for the real one', () => {
  const r = rig();
  const main = r.git('rev-parse', 'main');
  r.git('branch', 'origin/main', 'change');
  r.push('on top\n');
  r.answers = [fine];
  r.review();
  assert.equal(r.asked[0].base, main);
});

test('and keeps it once that branch is in main', () => {
  const r = rig();
  r.git('push', '-q', 'origin', 'change:refs/heads/under');
  const under = r.head();
  r.base = 'under';
  r.push('on top\n');
  r.answers = [fine];
  r.review();
  r.git('checkout', '-q', 'main');
  r.git('merge', '-q', '--no-ff', '-m', 'under', under);
  r.git('push', '-q', 'origin', 'main');
  r.git('checkout', '-q', 'change');
  r.base = 'main';
  r.review();
  assert.deepEqual([r.asked.length, last(r).state], [1, 'success']);
});

test('only a review of what goes into main sets the status main asks for', () => {
  const r = rig();
  r.git('push', '-q', 'origin', 'change:refs/heads/under');
  r.base = 'under';
  r.push('on top\n');
  r.answers = [fine, fine];
  r.review();
  assert.deepEqual([...new Set(r.statuses.map(s => s.context))], ['review into under']);
  r.base = 'main';
  r.review();
  assert.deepEqual([last(r).context, last(r).state], ['review', 'success']);
});

test('two reviews of one pull request cannot run at once, and what one that died left is named, not taken', () => {
  const r = rig();
  let second;
  r.review({ ask: () => { try { r.review(); } catch (e) { second = e; } return fine; } });
  assert.match(second.message, /being reviewed already/);
  const lock = path.join(r.work, '.git/reviews/7.lock');
  assert.equal(fs.existsSync(lock), false);
  const dead = String(execFileSync(process.execPath, ['-p', 'process.pid'])).trim();
  fs.writeFileSync(lock, dead);
  r.push('2\n');
  assert.throws(() => r.review(), e => e.message.includes(`process ${dead}, which is gone`) && e.message.includes(lock));
  assert.equal(fs.readFileSync(lock, 'utf8'), dead);
});

test('GitHub shows who reviewed, whoever it was', () => {
  const r = rig();
  r.answers = [bad(finding('high')), fine];
  r.review();
  assert.match(last(r).said, /^Codex, round 1 of 3: 1 high$/);
  r.push('2\n');
  r.review({ by: 'Jules' });
  assert.match(last(r).said, /^Jules, round 2 of 3: passed/);
});

test('a pass by one reviewer is enough: the next one is not asked', () => {
  const r = rig();
  r.answers = [fine];
  r.review({ by: 'Jules' });
  r.review();
  assert.equal(r.asked.length, 1);
  assert.match(last(r).said, /^Jules/);
});

test('another reviewer can look at a change Codex has findings on', () => {
  const r = rig();
  r.answers = [bad(finding('high')), fine];
  r.review();
  assert.equal(r.review({ by: 'Jules' }).passed, true);
});

test('a named reviewer says what they read, and a later commit is not covered', () => {
  const r = rig();
  const main = r.git('rev-parse', 'main');
  const read = r.head();
  r.push('2\n');
  r.answers = [fine];
  assert.throws(() => r.review({ by: 'Jules', at: `${main}...${read}` }), /has moved on/);
  assert.equal(r.review({ by: 'Jules', at: `${main}...${r.head()}` }).passed, true);
});

test('nor is what comes with it when the pull request is turned to main in between', () => {
  const r = rig();
  const under = r.head();
  r.push('on top\n');
  r.answers = [fine];
  assert.throws(() => r.review({ by: 'Jules', at: `${under}...${r.head()}` }), /compared with something else/);
  assert.deepEqual([r.asked.length, r.statuses.length], [0, 0]);
});

test('who reviews: Codex unless named, and a named one brings the verdict', () => {
  const file = path.join(temp(), 'found.json');
  fs.writeFileSync(file, JSON.stringify(bad(finding('high'))));
  assert.equal(reviewer({}).by, 'Codex');
  assert.equal(reviewer({ by: 'Jules', at: `${'a'.repeat(40)}...${'b'.repeat(40)}`, passed: true }).ask().verdict, 'approve');
  assert.deepEqual(reviewer({ by: 'Jules', at: `${'a'.repeat(40)}...${'b'.repeat(40)}`, findings: file }).ask().findings, [finding('high')]);
  assert.throws(() => reviewer({ by: 'Jules', at: `${'a'.repeat(40)}...${'b'.repeat(40)}` }), /--passed or --findings/);
  assert.throws(() => reviewer({ by: 'Jules', passed: true }), /--at/);
  assert.throws(() => reviewer({ by: 'Jules', at: 'abc1234...def5678', passed: true }), /--at/); // short ones can be two commits
  assert.throws(() => reviewer({ passed: true }), /--by/);
  assert.throws(() => reviewer({ by: 'Claude Opus', at: `${'a'.repeat(40)}...${'b'.repeat(40)}`, passed: true }), /Claude writes them/);
});

test('settling is for the commit the author names, not for one pushed meanwhile', () => {
  const r = rig();
  three(r);
  const mine = r.now();
  assert.throws(() => r.review({ settled: 'Fixed.' }), /--at/);
  r.push('by someone else\n');
  assert.throws(() => r.review({ at: mine, settled: 'Fixed.' }), /has moved on/);
  assert.notEqual(last(r).state, 'success');
});

test('what was accepted before settling existed still counts, and says so', () => {
  const r = rig();
  three(r);
  const file = path.join(r.work, '.git/reviews/7.json');
  const past = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify([...past, { head: r.head(), from: past[0].from, passed: true, accepted: 'why', findings: [] }]));
  r.review();
  assert.deepEqual([last(r).state, last(r).said], ['success', 'Three rounds done, what was left accepted; the change is the same']);
});

test('settling needs the three rounds first', () => {
  const r = rig();
  assert.throws(() => r.review({ at: r.now(), settled: 'in a hurry' }), /three rounds/);
});

test('Jules can give three more rounds', () => {
  const r = rig();
  r.answers = [...[1, 2, 3].map(() => bad(finding('high'))), fine];
  for (const text of ['1\n', '2\n', '3\n']) { r.push(text); r.review(); }
  r.push('4\n');
  const out = r.review({ more: true });
  assert.deepEqual([out.round, out.passed], [1, true]);
  assert.match(r.asked[3].focus, /Loses a press/);
});

test('a change after a pass starts again at round one', () => {
  const r = rig();
  r.answers = [bad(finding('high')), fine, fine];
  r.review();
  r.push('2\n');
  r.review();
  r.push('3\n');
  assert.equal(r.review().round, 1);
  assert.equal(r.asked.length, 3);
});

test('a review that breaks is an error on GitHub, and uses up no round', () => {
  const r = rig();
  r.answers = [new Error('usage limit'), { verdict: 'approve' }, fine];
  assert.throws(() => r.review(), /usage limit/);
  assert.equal(last(r).state, 'error');
  assert.throws(() => r.review(), /not a review/);
  assert.equal(r.review().round, 1);
  assert.equal(r.worktrees(), 1);
});

test('a pull request from someone else\'s copy is never run here', () => {
  const r = rig();
  r.from = 'stranger/deck';
  assert.throws(() => r.review(), /another repository/);
  assert.deepEqual([r.asked.length, r.statuses.length], [0, 0]);
});

test('the plugin is found where Claude Code installed it', () => {
  const home = temp();
  assert.throws(() => pluginIn(home), /not installed/);
  fs.mkdirSync(path.join(home, '.claude/plugins'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude/plugins/installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'codex@openai-codex': [{ scope: 'user', installPath: '/p/codex/1.0.6' }] } }));
  assert.equal(pluginIn(home), '/p/codex/1.0.6/scripts/codex-companion.mjs');
});

test('the plugin is asked for the model, and the Codex it starts gets the effort', { skip: process.platform === 'win32' }, () => {
  const dir = temp();
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\nfor a in "$@"; do echo "$a"; done\n', { mode: 0o755 });
  // Stands in for the plugin: starts `codex app-server` as the real one does, and tells what it got.
  const plugin = path.join(dir, 'companion.mjs');
  fs.writeFileSync(plugin, `import { execFileSync } from 'node:child_process';
    const got = execFileSync('codex', ['app-server'], { encoding: 'utf8' }).trim().split('\\n');
    console.log(JSON.stringify({ result: { args: process.argv.slice(2), got, cwd: process.cwd() }, codex: { status: 0 } }));`);
  // The plugin leaves a Codex running for the folder; its own session end hook is what stops it.
  fs.writeFileSync(path.join(dir, 'session-lifecycle-hook.mjs'), `import fs from 'node:fs';
    fs.writeFileSync('ended', process.argv[2] + ' ' + JSON.parse(fs.readFileSync(0, 'utf8')).cwd);`);
  const out = askCodex({ plugin, tree: dir, base: 'abc', focus: 'look here', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.deepEqual(out.args, ['adversarial-review', '--json', '--base', 'abc', '--model', 'gpt-6.3-astra', 'look here']);
  assert.deepEqual(out.got, ['-c', 'model_reasoning_effort="low"', 'app-server']);
  assert.equal(out.cwd, fs.realpathSync(dir));
  assert.equal(fs.readFileSync(path.join(dir, 'ended'), 'utf8'), `SessionEnd ${dir}`);
});
