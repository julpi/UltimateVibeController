// A review of a pull request of this repository, by anyone but its author, and GitHub is told whether
// it passed: the status `review` on the commit reviewed. `main` takes a pull request only with that.
// Codex is the reviewer unless another is named: a person, or another agent.
//
//   node tools/review.js 24                            Codex reviews it as pushed
//   node tools/review.js 24 --replies FILE             the same, with the author's answers to the last findings
//   node tools/review.js 24 --by NAME --at BASE...COMMIT --passed
//                                                      NAME read that commit, compared with that one of the base branch, and it is fine
//   node tools/review.js 24 --by NAME --at BASE...COMMIT --findings FILE
//                                                      what NAME found in it, as JSON shaped
//                                                      like the Codex plugin's schemas/review-output.schema.json
//   node tools/review.js 24 --settled FILE --at BASE...COMMIT
//                                                      after three rounds: how the author settled each finding
//                                                      left, fixed or not, in that commit. That ends the review
//   node tools/review.js 24 --more                     three more rounds: only when Jules said so
//
// Codex runs where its plugin for Claude Code is installed and signed in, through that plugin's
// adversarial review: the one of its two reviews that answers with a verdict and a list.
// Exit code: 0 passed, 2 findings to settle, 3 three rounds are used up: settle what is left, 1 it broke.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const MODEL = 'gpt-6.3-astra';
const EFFORT = 'low'; // what Codex calls its lightest
const ROUNDS = 3;
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const BLOCKING = ['critical', 'high', 'medium'];

const FOCUS = 'This is a desk controller that presses keys and answers permission requests on its owner\'s Mac. '
  + 'Weigh most: a press that reaches the wrong session, an approval nobody gave, and anything that keeps the pad from answering within 200 ms. '
  + 'Report only what this change causes.';

const listed = findings => findings.map(f => `- [${f.severity}] ${f.title} (${f.file}:${f.line_start}): ${f.body} Suggested: ${f.recommendation}`).join('\n');

function counted(findings) {
  const some = SEVERITIES.map(s => [findings.filter(f => f.severity === s).length, s]).filter(([n]) => n);
  return some.map(([n, s]) => `${n} ${s}`).join(', ') || 'no findings';
}

function checked(answer) {
  const ok = answer && ['approve', 'needs-attention'].includes(answer.verdict) && Array.isArray(answer.findings)
    && answer.findings.every(f => SEVERITIES.includes(f.severity));
  if (!ok) throw new Error(`this is not a review: ${JSON.stringify(answer)}`);
  return answer;
}

// pull(): the pull request as GitHub gives it. status(sha, state, text, context): tells GitHub.
// ask({ tree, base, focus }): the review, by `by`. `settled`: what the author did about each finding of the third round.
function review({ repo, number, pull, status, ask, by = 'Codex', at = '', replies = '', settled = '', more = false, log = console.log, env = process.env }) {
  const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (at || settled) exact(at);
  const p = pull();
  if (!p.head.repo || p.head.repo.full_name !== p.base.repo.full_name) throw new Error(`#${number} comes from another repository: not reviewed here`);
  const head = p.head.sha;
  git('fetch', '-q', '--no-tags', 'origin', `+refs/heads/${p.base.ref}:refs/remotes/origin/${p.base.ref}`, `refs/pull/${number}/head`);
  // The status is on the commit, whatever pull request it is in. So one into another branch gets its own
  // name, or it would open main to what that branch holds.
  const tell = (state, said) => status(head, state, said, p.base.ref === 'main' ? 'review' : `review into ${p.base.ref}`);
  const base = git('rev-parse', `refs/remotes/origin/${p.base.ref}`);
  const from = git('merge-base', base, head);
  if (at) {
    const [against, read] = at.split('...');
    if (head !== read) throw new Error(`#${number} has moved on from ${read.slice(0, 7)} to ${head.slice(0, 7)}: that one was not reviewed`);
    if (git('merge-base', against, head) !== from) throw new Error(`#${number} is now compared with something else than ${against.slice(0, 7)}: there is more in it than was reviewed`);
  }
  const tree = commit => git('rev-parse', `${commit}^{tree}`);
  if (tree(from) === tree(head)) throw new Error(`#${number} changes nothing`);
  // Is what was reviewed then all there is to review now? Yes if that commit with today's main merged
  // in, and nothing by hand, is this one, and what it was compared with is in today's base.
  const same = e => {
    try {
      git('merge-base', '--is-ancestor', e.from, base);
      return e.head === head || git('merge-tree', '--write-tree', e.head, from) === tree(head);
    } catch { return false; } // not in the base, a conflict, or a commit git has cleaned up
  };

  // Kept beside the repository's own data, so every worktree sees the same rounds.
  const file = path.join(path.resolve(repo, git('rev-parse', '--git-common-dir')), 'reviews', `${number}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const free = lock(file.replace(/json$/, 'lock'), number);
  try { return rounds(); } finally { free(); }

  function rounds() {
    const past = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
    const keep = entry => {
      past.push({ ...entry, at: new Date().toISOString() });
      fs.writeFileSync(`${file}.new`, `${JSON.stringify(past, null, 2)}\n`);
      fs.renameSync(`${file}.new`, file);
    };
    const reviews = () => past.filter(e => e.round);
    const used = () => past.length - 1 - Math.max(past.findLastIndex(e => e.passed), past.findLastIndex(e => e.more));
    const done = (out, said) => {
      tell(out.passed ? 'success' : 'failure', said);
      log(`#${number} at ${head.slice(0, 7)}: ${said}`);
      if (out.findings.length) log(listed(out.findings));
      return { ...out, decide: !out.passed && used() >= ROUNDS };
    };

    const ended = e => e.accepted ? 'Three rounds done, what was left accepted' : `Three rounds done, the last with ${counted(e.findings)}, settled by the author`;

    const before = reviews().at(-1);
    const passed = past.findLast(e => e.passed && same(e));
    if (passed) return done(passed, `${passed.settled || passed.accepted ? ended(passed) : `${passed.by}: passed`}; the change is the same`);
    if (settled) {
      if (used() < ROUNDS) throw new Error(`#${number} has had ${used()} of its three rounds: nothing to settle yet`);
      keep({ head, from, passed: true, settled, findings: before.findings });
      return done(past.at(-1), ended(past.at(-1)));
    }
    if (more && used() >= ROUNDS) keep({ more: true });
    if (used() >= ROUNDS) return done({ passed: false, round: ROUNDS, findings: before.findings }, 'Three rounds used: the author settles what is left');
    if (!more && !replies && before && !before.passed && before.by === by && same(before)) return done(before, `${by}, round ${before.round} of ${ROUNDS}: ${counted(before.findings)}`);

    const round = used() + 1;
    let focus = `${FOCUS}\n\nThe pull request: ${p.title}`;
    if (before && !before.passed) {
      focus += `\n\nThe last review found:\n${listed(before.findings) || '(nothing it named)'}\n\nCheck each against the code as it is now. Report again only what still holds.`;
      const said = replies || past.at(-1).settled;
      if (said) focus += `\n\nWhat the author answered, to be checked and not taken on trust:\n${said}`;
    }
    tell('pending', `${by}, round ${round} of ${ROUNDS}: reading`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
    const copy = path.join(dir, 'tree');
    let answer;
    try {
      git('worktree', 'add', '-q', '--detach', copy, head);
      answer = checked(ask({ tree: copy, base, focus }));
    } catch (e) {
      tell('error', 'The review did not finish: run it again');
      throw e;
    } finally {
      try { git('worktree', 'remove', '--force', copy); } catch { /* it was never made */ }
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const { findings } = answer;
    // A verdict against it with nothing named is no pass either.
    const ok = answer.verdict === 'approve' ? !findings.some(f => BLOCKING.includes(f.severity)) : findings.length > 0 && !findings.some(f => BLOCKING.includes(f.severity));
    keep({ head, from, by, round, passed: ok, summary: answer.summary, findings });
    return done(past.at(-1), `${by}, round ${round} of ${ROUNDS}: ${ok ? 'passed, ' : ''}${counted(findings)}`);
  }
}

// Short ids can be two commits, and the one on GitHub can change while you type.
function exact(at) {
  if (!/^[0-9a-f]{40}\.\.\.[0-9a-f]{40}$/.test(at)) throw new Error('say which commit this is about, in full: --at BASE...COMMIT');
}

// One review of a pull request at a time. What a dead one left is never cleared here: two that both
// saw it dead could each remove the other's new one.
function lock(file, number) {
  try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const pid = Number(fs.readFileSync(file, 'utf8'));
    let gone = false;
    try { process.kill(pid, 0); } catch (k) { gone = k.code === 'ESRCH'; }
    throw new Error(gone ? `#${number} was being reviewed by process ${pid}, which is gone: delete ${file} and run again` : `#${number} is being reviewed already, by process ${pid}`);
  }
  return () => fs.rmSync(file, { force: true });
}

// Codex, or whoever is named, with what they say about it.
function reviewer({ by = '', at = '', passed = false, findings = '' }) {
  if (!by) {
    if (passed || findings) throw new Error('say who reviewed it: --by NAME');
    return { by: 'Codex', ask: q => askCodex({ ...q, plugin: pluginIn(os.homedir()) }) };
  }
  // Everything here is done with one GitHub account, so this is a reminder and not a lock.
  if (/claude|opus|sonnet|haiku|fable/i.test(by)) throw new Error('Claude writes them, so Claude is not the reviewer');
  exact(at);
  if (passed === Boolean(findings)) throw new Error('--by needs --passed or --findings FILE');
  const answer = passed ? { verdict: 'approve', summary: '', findings: [] } : JSON.parse(fs.readFileSync(findings, 'utf8'));
  return { by, at, ask: () => answer };
}

// The plugin's own program, where Claude Code put it.
function pluginIn(home) {
  const file = path.join(home, '.claude/plugins/installed_plugins.json');
  const found = fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).plugins['codex@openai-codex'];
  if (!found || !found.length) throw new Error('the Codex plugin for Claude Code is not installed here');
  return path.join(found[0].installPath, 'scripts', 'codex-companion.mjs');
}

// The plugin takes a model for a review but no effort, and would use the one in ~/.codex/config.toml,
// which is for all of Jules's Codex work. So the `codex` it starts is a small script that adds it.
function askCodex({ plugin, tree, base, focus, env = process.env }) {
  const real = execFileSync('/bin/sh', ['-c', 'command -v codex'], { env, encoding: 'utf8' }).trim();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-light-'));
  // Not the Codex that a Claude session may have running already: it has its own effort.
  const own = { ...env, PATH: `${bin}${path.delimiter}${env.PATH}`, CODEX_COMPANION_APP_SERVER_ENDPOINT: undefined };
  try {
    fs.writeFileSync(path.join(bin, 'codex'), `#!/bin/sh\nexec '${real}' -c 'model_reasoning_effort="${EFFORT}"' "$@"\n`, { mode: 0o755 });
    const r = spawnSync(process.execPath, [plugin, 'adversarial-review', '--json', '--base', base, '--model', MODEL, focus], {
      cwd: tree, encoding: 'utf8', maxBuffer: 1 << 28, env: own,
    });
    let out;
    try { out = JSON.parse(r.stdout); } catch { throw new Error(`Codex did not review: ${(r.stderr || r.stdout || String(r.error)).trim()}`); }
    if (out.codex.status !== 0 || !out.result) throw new Error(`Codex did not review: ${out.parseError || out.codex.stderr || out.codex.stdout}`);
    return out.result;
  } finally {
    // The plugin leaves a Codex running for this folder until the Claude session ends. Its end is now.
    spawnSync(process.execPath, [path.join(path.dirname(plugin), 'session-lifecycle-hook.mjs'), 'SessionEnd'], { cwd: tree, env: own, input: JSON.stringify({ cwd: tree }) });
    fs.rmSync(bin, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const after = flag => {
    const i = args.indexOf(flag);
    if (i < 0) return '';
    if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`${flag} needs something after it`);
    return args[i + 1];
  };
  const number = Number(args[0]);
  if (!Number.isInteger(number) || number < 1) throw new Error('which pull request? node tools/review.js 24');
  const repo = path.join(__dirname, '..');
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: repo, encoding: 'utf8' }).trim();
  const [, name] = /[/:]([^/:]+\/[^/]+?)(?:\.git)?$/.exec(url);
  const gh = (...a) => JSON.parse(execFileSync('gh', ['api', ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }));
  const text = flag => { const file = after(flag); return file && fs.readFileSync(file, 'utf8').trim(); };
  const out = review({
    repo, number, settled: text('--settled'), more: args.includes('--more'), replies: text('--replies'),
    pull: () => gh(`repos/${name}/pulls/${number}`),
    status: (sha, state, description, context) => gh('-X', 'POST', `repos/${name}/statuses/${sha}`, '-f', `state=${state}`, '-f', `context=${context}`, '-f', `description=${description}`),
    at: after('--at'), ...reviewer({ by: after('--by'), at: after('--at'), passed: args.includes('--passed'), findings: after('--findings') }),
  });
  process.exitCode = out.passed ? 0 : out.decide ? 3 : 2;
}

module.exports = { review, reviewer, askCodex, pluginIn };
