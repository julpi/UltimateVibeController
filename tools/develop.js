// Makes the integration build: the branch `develop` is main plus every open pull request of this
// repository, merged again from scratch, tested, and pushed over the one before.
//
//   node tools/develop.js            build, test and push it
//   node tools/develop.js --dry      build and test it, push nothing
//   node tools/develop.js --stop     stop at the first conflict or failing test, for you to settle
//   node tools/develop.js --fix X    put commit X on top, now and on every develop after this one
//   node tools/develop.js --drop X   and stop doing so
//
// A pull request that conflicts, or makes a test fail, is left out and named, with those based on it.
// What is in develop and what is not is in its develop.json.
//
// Never base work on develop. Two things about it are kept from one build to the next:
//   - How a conflict was settled. After --stop: settle it in the folder it names, commit there, and
//     build again. Git's own memory (rerere) does the rest; on another computer it learns from the
//     merges in the last develop.
//   - What only the combination needs, such as a test over two pull requests: --fix with its commit.
//     One pushed on top of develop counts too. It is put on every new develop where it applies, and
//     waits where it does not.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const FILE = 'develop.json';

// The open pull requests, as GitHub lists them, from this repository only: develop runs on your Mac
// with the right to press keys there, and anyone can open one from a copy.
const fromHere = pulls => pulls.filter(p => p.head.repo && p.head.repo.full_name === p.base.repo.full_name)
  .map(p => ({ number: p.number, head: p.head.sha, branch: p.head.ref, base: p.base.ref, title: p.title }));

// By number, each after the one it is based on.
function ordered(prs) {
  const out = [];
  const add = (p, above = []) => {
    if (out.includes(p) || above.includes(p)) return;
    const under = prs.find(o => o.branch === p.base);
    if (under) add(under, [...above, p]);
    out.push(p);
  };
  [...prs].sort((a, b) => a.number - b.number).forEach(p => add(p));
  return out;
}

// check(folder): null, or what is wrong with the build in it.
// `add`: commits that go on top from now on; `drop`: those that no longer do.
// `stop`: at a conflict nobody settled yet, or when the tests fail, return { stopped: folder } with it there.
function build({ repo, prs, check, add = [], drop = [], log = () => {}, push = true, stop = false, env = process.env }) {
  const run = (cwd, args) => spawnSync('git', ['-c', 'rerere.enabled=true', '-c', 'rerere.autoupdate=true', ...args], { cwd, env, encoding: 'utf8', maxBuffer: 1 << 28 });
  const git = (cwd, ...args) => {
    const r = run(cwd, args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${(r.stderr || r.stdout || String(r.error)).trim()}`);
    return r.stdout.trim();
  };
  const ok = (cwd, ...args) => run(cwd, args).status === 0;
  const lines = text => text.split('\n').filter(Boolean);
  const all = ordered(prs);

  git(repo, 'fetch', '-q', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main', ...all.map(p => `refs/pull/${p.number}/head`));
  const had = ok(repo, 'fetch', '-q', '--no-tags', 'origin', '+refs/heads/develop:refs/remotes/origin/develop');
  const main = git(repo, 'rev-parse', 'origin/main');
  const before = had ? git(repo, 'rev-parse', 'origin/develop') : null;
  const last = had ? JSON.parse(git(repo, 'show', `${before}:${FILE}`)) : { prs: [], leftOut: [], fixes: [], waiting: [] };
  // Commits put on top of develop since it was made.
  const made = had ? git(repo, 'log', '-1', '--format=%H', before, '--', FILE) : null;
  const known = new Set([...last.fixes, ...last.waiting].map(f => f.commit));
  const added = [...(had ? lines(git(repo, 'rev-list', '--reverse', '--no-merges', `${made}..${before}`)) : []), ...add.map(c => git(repo, 'rev-parse', `${c}^{commit}`))]
    .filter(c => !known.has(c));
  const fixes = [...last.fixes, ...last.waiting, ...added.map(commit => ({ commit, title: git(repo, 'log', '-1', '--format=%s', commit) }))]
    .filter(f => !drop.some(c => f.commit === git(repo, 'rev-parse', `${c}^{commit}`)));

  const heads = list => list.map(p => `${p.number} ${p.head}`).sort().join();
  if (had && !added.length && !drop.length && last.main === main && heads([...last.prs, ...last.leftOut]) === heads(all) && !(stop && last.leftOut.length)) {
    log('develop has all of this already');
    return { ...last, fixes: last.fixes.map(f => f.title), waiting: last.waiting.map(f => f.title), head: before, same: true };
  }

  const tree = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'develop-')), 'tree');
  const discard = () => { run(repo, ['worktree', 'remove', '--force', tree]); fs.rmSync(path.dirname(tree), { recursive: true, force: true }); };
  const unsettled = () => lines(git(tree, 'diff', '--name-only', '--diff-filter=U'));
  const scrap = () => { run(tree, ['reset', '-q', '--hard']); git(tree, 'clean', '-qfd'); };

  // How the last develop settled its conflicts, for a git that has not seen them.
  function learn() {
    for (const merge of lines(git(repo, 'rev-list', '--reverse', '--first-parent', '--merges', `${main}..${made}^1`))) {
      git(tree, 'checkout', '-q', '--detach', `${merge}^1`);
      if (!ok(tree, 'merge', '-q', '--no-commit', '--no-ff', `${merge}^2`) && unsettled().length) {
        git(tree, 'checkout', merge, '--', '.');
        run(tree, ['rerere']);
      }
      scrap();
    }
  }

  // Main with these on top. `dropped`: numbers left out beforehand, each with why.
  function combine(dropped = new Map()) {
    git(tree, 'checkout', '-q', '--detach', main);
    const leftOut = [];
    const inside = [];
    const kept = [];
    const waiting = [];
    for (const p of all) {
      const said = { number: p.number, head: p.head, title: p.title };
      const under = leftOut.find(o => all.find(x => x.number === o.number).branch === p.base);
      if (under || dropped.has(p.number)) { leftOut.push({ ...said, why: under ? `is based on ${under.number}` : dropped.get(p.number) }); continue; }
      if (!ok(tree, 'merge', '-q', '--no-ff', '-m', `Merge #${p.number}: ${p.title}`, p.head)) {
        const files = unsettled();
        if (files.length && stop) return { stopped: tree, number: p.number, files };
        if (files.length) { scrap(); leftOut.push({ ...said, why: `conflicts in ${files.join(', ')}` }); continue; }
        git(tree, 'commit', '-q', '--no-edit');
      }
      inside.push(said);
    }
    for (const f of fixes) {
      if (ok(tree, 'cherry-pick', f.commit)) { kept.push(f); continue; }
      // Settled as before, in the way of another change, or already in main.
      const open = unsettled().length;
      const empty = !open && ok(tree, 'diff', '--cached', '--quiet');
      if (!open && !empty && ok(tree, '-c', 'core.editor=true', 'cherry-pick', '--continue')) { kept.push(f); continue; }
      run(tree, ['cherry-pick', '--abort']);
      scrap();
      if (!empty) waiting.push(f);
    }
    return { prs: inside, leftOut, fixes: kept, waiting };
  }

  let keep = false;
  try {
    git(repo, 'worktree', 'add', '-q', '--detach', tree, main);
    if (had) learn();
    let out = combine();
    if (out.stopped) { keep = true; return out; }
    let wrong = check(tree);
    if (wrong && stop) { keep = true; return { stopped: tree, why: wrong }; }
    if (wrong) {
      log(`with everything in: ${wrong}`);
      // Which one does it? The newest first, being the likeliest.
      const suspects = [...out.prs].reverse();
      const whole = wrong;
      for (const p of suspects) {
        log(`trying without ${p.number}`);
        out = combine(new Map([[p.number, whole]]));
        wrong = check(tree);
        if (!wrong) break;
      }
      if (wrong) throw new Error(`the tests fail whichever pull request is left out, so develop stays as it was: ${whole}`);
    }
    for (const p of out.leftOut) log(`left out: ${p.number} ${p.title} (${p.why})`);
    for (const f of out.waiting) log(`does not apply now, kept for later: ${f.title} (${f.commit.slice(0, 7)})`);
    fs.writeFileSync(path.join(tree, FILE), `${JSON.stringify({ main, ...out }, null, 2)}\n`);
    git(tree, 'add', FILE);
    // The commits kept for later builds are parents of this one, so that they are fetched with it.
    const message = `develop: main ${main.slice(0, 7)} with ${out.prs.map(p => `#${p.number}`).join(', ') || 'nothing open'}`;
    const head = git(tree, 'commit-tree', git(tree, 'write-tree'), '-m', message, ...[git(tree, 'rev-parse', 'HEAD'), ...[...out.fixes, ...out.waiting].map(f => f.commit)].flatMap(c => ['-p', c]));
    // Only over the develop this was made from: a commit pushed meanwhile is not lost.
    if (push) git(repo, 'push', '-q', `--force-with-lease=refs/heads/develop:${before || ''}`, 'origin', `${head}:refs/heads/develop`);
    return { ...out, fixes: out.fixes.map(f => f.title), waiting: out.waiting.map(f => f.title), main, head };
  } finally {
    if (!keep) discard();
  }
}

// Returns check(tree): `npm test` in a build, with what it printed in the file `out`. What fails runs
// once more by itself, since a test that waits on a browser can be late on a busy computer. After a
// failure the next build runs what failed first, so finding the one to leave out is quick.
function tester(repo, out, install = npmCi) {
  const packages = packer(repo, install);
  let suspect = [];
  const run = (tree, files) => {
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: tree, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
    fs.writeFileSync(out, `${r.stdout}${r.stderr}`);
    if (r.status === 0) return null;
    // Top level only: a test inside another fails the outer one too.
    const names = [...r.stdout.matchAll(/^not ok \d+ - (.+)$/gm)].map(m => m[1]);
    const from = [...r.stdout.matchAll(/^ +location: '(.+?):\d+:\d+'$/gm)].map(m => path.relative(fs.realpathSync(tree), fs.realpathSync(m[1])));
    return { files: [...new Set(from)], said: `tests fail: ${names.join('; ') || `see ${out}`}` };
  };
  return tree => {
    packages(tree);
    const first = suspect.filter(f => fs.existsSync(path.join(tree, f)));
    if (first.length) { const r = run(tree, first); if (r) return r.said; }
    const all = run(tree, []);
    if (!all) return null;
    const again = all.files.length ? run(tree, all.files) : all;
    if (!again) return null;
    suspect = again.files;
    return again.said;
  };
}

// The packages a build's package-lock.json names: this checkout's if that is the same, else its own.
// Returns packages(tree), which does nothing while the tree has the right ones.
function packer(repo, install) {
  const lock = at => { try { return fs.readFileSync(path.join(at, 'package-lock.json'), 'utf8'); } catch { return null; } };
  const has = new Map(); // tree -> the lock its packages are for
  return tree => {
    const wanted = lock(tree);
    if (has.has(tree) && has.get(tree) === wanted) return;
    const mine = path.join(tree, 'node_modules');
    if (has.has(tree)) fs.rmSync(mine, { recursive: true, force: true }); // a link goes, not what it leads to
    has.delete(tree);
    if (!fs.existsSync(mine)) {
      const ours = path.join(repo, 'node_modules');
      if (fs.existsSync(ours) && lock(repo) === wanted) fs.symlinkSync(fs.realpathSync(ours), mine);
      else install(tree);
    }
    has.set(tree, wanted);
  };
}
const npmCi = tree => execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: tree, stdio: 'inherit' });

if (require.main === module) {
  const has = flag => process.argv.includes(flag);
  const repo = path.join(__dirname, '..');
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: repo, encoding: 'utf8' }).trim();
  const [, name] = /[/:]([^/:]+\/[^/]+?)(?:\.git)?$/.exec(url);
  const pulls = JSON.parse(execFileSync('gh', ['api', `repos/${name}/pulls?state=open&per_page=100`], { encoding: 'utf8', maxBuffer: 1 << 28 }));
  const named = flag => process.argv.flatMap((a, i, all) => (a === flag ? [all[i + 1]] : []));
  const out = build({ repo, add: named('--fix'), drop: named('--drop'), prs: fromHere(pulls), check: tester(repo, path.join(os.tmpdir(), 'develop-tests.txt')), log: m => console.log(m), push: !has('--dry'), stop: has('--stop') });
  if (out.stopped) {
    if (out.files) console.log(`#${out.number} conflicts in ${out.files.join(', ')}.\nSettle it in ${out.stopped}, commit there, then build again.`);
    else console.log(`With everything in, ${out.why}.\nIf the fix belongs to no pull request, commit it in ${out.stopped} and build again with --fix and that commit.`);
    process.exitCode = 3;
  } else console.log(`${out.same ? 'unchanged' : has('--dry') ? 'built, not pushed' : 'pushed'}: ${out.head.slice(0, 7)} = main ${out.main.slice(0, 7)} with ${out.prs.map(p => `#${p.number}`).join(', ')}`);
}

module.exports = { build, fromHere, tester };
