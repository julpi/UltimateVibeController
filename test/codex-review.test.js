// The Codex review of a pull request: rounds, what passes, and the status GitHub asks for.
// Real git in a throwaway repository; Codex and GitHub are made up.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { review, askCodex, pluginIn } = require('../tools/codex-review');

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
  const publish = () => git(work, 'push', '-qf', 'origin', 'change:refs/pull/7/head');
  r.push = text => { commit('b', text); publish(); };
  r.mainMoves = () => {
    git(work, 'checkout', '-q', 'main'); commit('c', 'new in main\n'); git(work, 'push', '-q', 'origin', 'main');
    git(work, 'checkout', '-q', 'change'); git(work, 'merge', '-q', '--no-edit', 'main'); publish();
  };
  r.head = () => git(work, 'rev-parse', 'change');
  r.worktrees = () => git(work, 'worktree', 'list').split('\n').length;
  r.review = (more = {}) => review({
    repo: work, number: 7, env, log: () => {},
    pull: () => ({ number: 7, title: 'A change', head: { sha: r.head(), repo: { full_name: r.from } }, base: { ref: r.base, repo: { full_name: 'me/deck' } } }),
    status: (sha, state, said) => r.statuses.push({ sha, state, said }),
    codex: q => {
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

test('after three rounds Codex is not asked again, and the change stays blocked', () => {
  const r = rig();
  r.answers = [1, 2, 3].map(() => bad(finding('high')));
  for (const text of ['1\n', '2\n', '3\n']) { r.push(text); r.review(); }
  r.push('4\n');
  const out = r.review();
  assert.deepEqual([r.asked.length, out.passed, out.decide], [3, false, true]);
  assert.deepEqual([last(r).sha, last(r).state], [r.head(), 'failure']);
});

test('Jules can accept what is left, for that change only', () => {
  const r = rig();
  r.answers = [1, 2, 3].map(() => bad(finding('high')));
  for (const text of ['1\n', '2\n', '3\n']) { r.push(text); r.review(); }
  r.review({ accept: 'only on a pad with no knob' });
  assert.equal(last(r).state, 'success');
  assert.match(last(r).said, /accepted/i);
  r.answers = [bad(finding('high'))];
  r.push('4\n');
  assert.deepEqual([r.review().round, last(r).state], [1, 'failure']);
});

test('accepting needs the three rounds first', () => {
  const r = rig();
  assert.throws(() => r.review({ accept: 'in a hurry' }), /three rounds/);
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
