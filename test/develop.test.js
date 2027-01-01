// The integration build: main plus every open pull request, made again from scratch each time.
// Real git in throwaway repositories; only the list of pull requests and the test run are made up.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { build, fromHere, tester } = require('../tools/develop');

const dirs = [];
process.env.TMPDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'develop-test-')); // where the builds are made
dirs.push(process.env.TMPDIR);
after(() => dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true })));
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };

function rig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-'));
  dirs.push(dir);
  const origin = path.join(dir, 'origin.git');
  const work = path.join(dir, 'work');
  const git = (at, ...a) => execFileSync('git', a, { cwd: at, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  git(dir, 'clone', '-q', origin, work);
  const r = { work, prs: [], log: [], git: (...a) => git(work, ...a) };
  const write = files => { for (const [f, text] of Object.entries(files)) { if (text === null) fs.rmSync(path.join(work, f)); else fs.writeFileSync(path.join(work, f), text); } r.git('add', '-A'); };
  r.commit = (files, name = 'c') => { write(files); r.git('commit', '-qm', name); return r.git('rev-parse', 'HEAD'); };
  r.git('checkout', '-q', '-B', 'main');
  r.commit({ a: 'one\ntwo\nthree\n', b: 'b\n' });
  r.git('push', '-q', 'origin', 'main');
  // A pull request: its files, on main or on another one's branch.
  r.pr = (number, files, base = 'main') => {
    r.git('checkout', '-q', '-B', `pr${number}`, base === 'main' ? 'origin/main' : base);
    const head = r.commit(files, `pr ${number}`);
    r.git('push', '-qf', 'origin', `pr${number}`, `pr${number}:refs/pull/${number}/head`);
    r.git('checkout', '-q', 'main');
    r.prs = [...r.prs.filter(p => p.number !== number), { number, head, base, branch: `pr${number}`, title: `Change ${number}` }];
  };
  r.build = (more = {}) => build({ repo: work, prs: r.prs, env, check: () => null, log: m => r.log.push(m), ...more });
  r.show = f => git(origin, 'show', `develop:${f}`);
  r.origin = (...a) => git(origin, ...a);
  return r;
}
const numbers = list => list.map(p => p.number);

test('develop is main with every open pull request, and says what is in it', () => {
  const r = rig();
  r.pr(2, { c: 'c\n' });
  r.pr(1, { b: 'B\n' });
  const out = r.build();
  assert.deepEqual([numbers(out.prs), out.leftOut], [[1, 2], []]);
  assert.deepEqual([r.show('b'), r.show('c')], ['B', 'c']);
  const said = JSON.parse(r.show('develop.json'));
  assert.equal(said.main, r.git('rev-parse', 'origin/main'));
  assert.deepEqual(said.prs, [{ number: 1, head: r.prs[1].head, title: 'Change 1' }, { number: 2, head: r.prs[0].head, title: 'Change 2' }]);
  assert.equal(r.origin('rev-parse', 'develop'), out.head);
  assert.equal(r.git('status', '--short'), '');
  assert.equal(r.git('worktree', 'list').split('\n').length, 1);
});

test('it is made again from main: a closed pull request is gone from it', () => {
  const r = rig();
  r.pr(1, { b: 'B\n' });
  r.pr(2, { c: 'c\n' });
  r.build();
  r.prs = r.prs.filter(p => p.number !== 2);
  r.build();
  assert.equal(r.show('b'), 'B');
  assert.throws(() => r.show('c'));
});

test('nothing changed: nothing is built, tested or pushed', () => {
  const r = rig();
  r.pr(1, { b: 'B\n' });
  const { head } = r.build();
  const again = r.build({ check: () => assert.fail('tested again') });
  assert.deepEqual([again.head, again.same], [head, true]);
});

test('one that conflicts is left out by name, and the rest is built', () => {
  const r = rig();
  r.pr(1, { a: 'ONE\ntwo\nthree\n' });
  r.pr(2, { a: 'uno\ntwo\nthree\n' });
  r.pr(3, { c: 'c\n' });
  const out = r.build();
  assert.deepEqual(numbers(out.prs), [1, 3]);
  assert.deepEqual(out.leftOut, [{ number: 2, head: r.prs[1].head, title: 'Change 2', why: 'conflicts in a' }]);
  assert.equal(r.show('a').split('\n')[0], 'ONE');
});

test('a conflict settled once stays settled, also on another computer', () => {
  const r = rig();
  r.pr(1, { a: 'ONE\ntwo\nthree\n' });
  r.pr(2, { a: 'uno\ntwo\nthree\n' });
  const { stopped } = r.build({ stop: true });
  assert.match(fs.readFileSync(path.join(stopped, 'a'), 'utf8'), /<<<<<<<[\s\S]*ONE[\s\S]*uno/);
  fs.writeFileSync(path.join(stopped, 'a'), 'ONE uno\ntwo\nthree\n');
  execFileSync('git', ['commit', '-qam', 'settled'], { cwd: stopped, env });
  r.git('worktree', 'remove', '--force', stopped);
  assert.deepEqual(numbers(r.build().prs), [1, 2]);
  assert.equal(r.show('a').split('\n')[0], 'ONE uno');
  // What git remembers here is gone: the last develop is where it is learned from.
  fs.rmSync(path.join(r.work, '.git', 'rr-cache'), { recursive: true, force: true });
  r.pr(3, { c: 'c\n' });
  assert.deepEqual(numbers(r.build().prs), [1, 2, 3]);
  assert.equal(r.show('a').split('\n')[0], 'ONE uno');
});

test('a change that only the combination needs is carried over', () => {
  const r = rig();
  r.pr(1, { c: 'c\n' });
  r.build();
  r.git('fetch', '-q', 'origin');
  r.git('checkout', '-q', '-B', 'fix', 'origin/develop');
  r.commit({ b: 'fits\n' }, 'Make 1 and main fit');
  r.git('push', '-q', 'origin', 'fix:develop');
  r.git('checkout', '-q', 'main');
  r.pr(2, { d: 'd\n' });
  const out = r.build();
  assert.equal(r.show('b'), 'fits');
  assert.deepEqual(out.fixes, ['Make 1 and main fit']);
  // Where it does not apply it waits, and is back when it does.
  r.pr(3, { b: 'other\n' });
  r.log = [];
  const without = r.build();
  assert.deepEqual([without.fixes, without.waiting], [[], ['Make 1 and main fit']]);
  assert.match(r.log.join('\n'), /Make 1 and main fit/);
  r.prs = r.prs.filter(p => p.number !== 3);
  // All of it comes with develop itself, for a computer that never had it.
  const other = path.join(r.work, '..', 'other');
  r.origin('clone', '-q', r.origin('rev-parse', '--absolute-git-dir'), other);
  assert.ok(execFileSync('git', ['cat-file', '-t', JSON.parse(r.show('develop.json')).waiting[0].commit], { cwd: other, env }));
  const back = r.build();
  assert.deepEqual([back.fixes, back.waiting, r.show('b')], [['Make 1 and main fit'], [], 'fits']);
  // Part of main by now: no longer needed.
  r.commit({ b: 'fits\n' }, 'in main');
  r.git('push', '-q', 'origin', 'main');
  const done = r.build();
  assert.deepEqual([done.fixes, done.waiting, r.show('b')], [[], [], 'fits']);
});

test('a build whose tests fail can be stopped at, and what is committed there goes in with it', () => {
  const r = rig();
  r.pr(1, { c: 'c\n' });
  r.pr(2, { d: 'd\n' });
  const check = at => (fs.readFileSync(path.join(at, 'b'), 'utf8') === 'fits\n' ? null : 'b does not fit');
  const { stopped, why } = r.build({ check, stop: true });
  assert.equal(why, 'b does not fit');
  assert.ok(fs.existsSync(path.join(stopped, 'c')) && fs.existsSync(path.join(stopped, 'd')));
  fs.writeFileSync(path.join(stopped, 'b'), 'fits\n');
  execFileSync('git', ['commit', '-qam', 'Make it fit'], { cwd: stopped, env });
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: stopped, env, encoding: 'utf8' }).trim();
  r.git('worktree', 'remove', '--force', stopped);
  const out = r.build({ check, add: [commit] });
  assert.deepEqual([numbers(out.prs), out.fixes], [[1, 2], ['Make it fit']]);
  // Added a second time it is not doubled, and from then on it is kept without being named.
  assert.equal(r.build({ check, add: [commit] }).same, true);
  r.pr(3, { e: 'e\n' });
  assert.deepEqual(r.build({ check }).fixes, ['Make it fit']);
  const without = r.build({ drop: [commit] });
  assert.deepEqual([without.fixes, without.waiting, r.show('b')], [[], [], 'b']);
});

test('one stacked on another comes after it, and is left out with it', () => {
  const r = rig();
  r.pr(5, { a: 'ONE\ntwo\nthree\n' });
  r.pr(6, { d: 'd\n' }, 'pr5');
  r.pr(7, { e: 'e\n' });
  r.pr(4, { f: 'f\n' }, 'pr7');
  assert.deepEqual(numbers(r.build().prs), [7, 4, 5, 6]);
  r.pr(3, { a: 'uno\ntwo\nthree\n' });
  const out = r.build();
  assert.deepEqual(numbers(out.prs), [3, 7, 4]);
  assert.deepEqual(out.leftOut.map(p => [p.number, p.why]), [[5, 'conflicts in a'], [6, 'is based on 5']]);
});

test('one that breaks the tests is found and left out', () => {
  const r = rig();
  r.pr(1, { b: 'B\n' });
  r.pr(2, { bad: 'x\n' });
  r.pr(3, { c: 'c\n' });
  const out = r.build({ check: at => (fs.existsSync(path.join(at, 'bad')) ? '1 test fails' : null) });
  assert.deepEqual(numbers(out.prs), [1, 3]);
  assert.deepEqual(out.leftOut.map(p => [p.number, p.why]), [[2, '1 test fails']]);
});

test('tests that fail whatever is left out: develop stays as it was', () => {
  const r = rig();
  r.pr(1, { b: 'B\n' });
  const { head } = r.build();
  r.pr(2, { c: 'c\n' });
  assert.throws(() => r.build({ check: () => 'broken' }), /broken/);
  assert.equal(r.origin('rev-parse', 'develop'), head);
  assert.equal(r.git('worktree', 'list').split('\n').length, 1);
});

test('only pull requests from this repository: develop runs on your Mac, and anyone can open one', () => {
  const pull = (number, repo) => ({ number, title: 't', head: { sha: 's', ref: 'x', repo: repo && { full_name: repo } }, base: { ref: 'main', repo: { full_name: 'me/deck' } } });
  assert.deepEqual(fromHere([pull(1, 'me/deck'), pull(2, 'someone/deck'), pull(3, null)]).map(p => p.number), [1]);
});

test('a test that fails only because the computer is busy is not held against anyone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-'));
  const tree = name => { const at = path.join(dir, name); fs.mkdirSync(path.join(at, 'test'), { recursive: true }); fs.mkdirSync(path.join(at, 'node_modules')); return at; };
  const write = (at, name, body) => fs.writeFileSync(path.join(at, 'test', `${name}.test.js`), `require('node:fs').appendFileSync(${JSON.stringify(path.join(at, 'ran'))}, '${name} ');\nrequire('node:test').test('${name} works', () => { ${body} });\n`);
  const ran = at => fs.readFileSync(path.join(at, 'ran'), 'utf8').trim().split(' ').sort().join(' ');
  const check = tester(dir, path.join(dir, 'out.txt'), () => {});
  const busy = tree('busy');
  write(busy, 'good', '');
  write(busy, 'slow', `const f = ${JSON.stringify(path.join(busy, 'once'))}, fs = require('node:fs'); if (!fs.existsSync(f)) { fs.writeFileSync(f, ''); throw new Error('late'); }`);
  assert.equal(check(busy), null);
  assert.equal(ran(busy), 'good slow slow'); // only what failed ran again
  const bad = tree('bad');
  write(bad, 'good', '');
  write(bad, 'broken', 'throw new Error("no")');
  assert.equal(check(bad), 'tests fail: broken works');
  // The next build tried goes straight to what failed, and runs the rest only once that passes.
  const still = tree('still');
  write(still, 'good', '');
  write(still, 'broken', 'throw new Error("no")');
  assert.equal(check(still), 'tests fail: broken works');
  assert.equal(ran(still), 'broken');
  const fine = tree('fine');
  write(fine, 'good', '');
  write(fine, 'broken', '');
  assert.equal(check(fine), null);
  assert.equal(ran(fine), 'broken broken good');
});

test('each combination is tested with its own packages', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'packages-'));
  const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  put('repo/package-lock.json', 'mine');
  put('repo/node_modules/from', 'mine');
  put('tree/test/a.test.js', '');
  const installed = [];
  const install = tree => { const lock = fs.readFileSync(path.join(tree, 'package-lock.json'), 'utf8'); installed.push(lock); fs.mkdirSync(path.join(tree, 'node_modules')); fs.writeFileSync(path.join(tree, 'node_modules/from'), lock); };
  const check = tester(path.join(dir, 'repo'), path.join(dir, 'out.txt'), install);
  const from = lock => { put('tree/package-lock.json', lock); assert.equal(check(path.join(dir, 'tree')), null); return fs.readFileSync(path.join(dir, 'tree/node_modules/from'), 'utf8'); };
  assert.deepEqual(['other', 'mine', 'third', 'third'].map(from), ['other', 'mine', 'third', 'third']);
  assert.deepEqual(installed, ['other', 'third']);
  assert.equal(fs.readFileSync(path.join(dir, 'repo/node_modules/from'), 'utf8'), 'mine'); // this checkout's are not touched
});
