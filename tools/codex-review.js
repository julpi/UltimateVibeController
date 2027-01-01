// Codex reviews a pull request of this repository, and GitHub is told whether it passed: the status
// `codex-review` on the commit reviewed. `main` takes a pull request only with that status.
//
//   node tools/codex-review.js 24                      review it as pushed
//   node tools/codex-review.js 24 --replies FILE       the same, with Claude's answers to the last findings
//   node tools/codex-review.js 24 --accept "WHY"       take what is left after three rounds: only when Jules said so
//   node tools/codex-review.js 24 --more               three more rounds: only when Jules said so
//
// Runs on the Mac, where the Codex plugin for Claude Code is installed and signed in, through that
// plugin's adversarial review: the one of its two reviews that answers with a verdict and a list.
// Exit code: 0 passed, 2 findings to settle, 3 three rounds are used up and Jules decides, 1 it broke.
const crypto = require('node:crypto');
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

// What a pull request changes, as one fingerprint. Where in a file it lands is left out, so taking in
// a main that changed elsewhere gives the same one.
function fingerprint(diff) {
  const same = diff.split('\n').filter(l => !/^index [0-9a-f]+\.\./.test(l)).map(l => l.replace(/^@@ .*/, '@@'));
  return crypto.createHash('sha256').update(same.join('\n')).digest('hex');
}

const listed = findings => findings.map(f => `- [${f.severity}] ${f.title} (${f.file}:${f.line_start}): ${f.body} Suggested: ${f.recommendation}`).join('\n');

function counted(findings) {
  const some = SEVERITIES.map(s => [findings.filter(f => f.severity === s).length, s]).filter(([n]) => n);
  return some.map(([n, s]) => `${n} ${s}`).join(', ') || 'no findings';
}

function checked(answer) {
  const ok = answer && ['approve', 'needs-attention'].includes(answer.verdict) && Array.isArray(answer.findings)
    && answer.findings.every(f => SEVERITIES.includes(f.severity));
  if (!ok) throw new Error(`what Codex answered is not a review: ${JSON.stringify(answer)}`);
  return answer;
}

// pull(): the pull request as GitHub gives it. status(sha, state, text): tells GitHub.
// codex({ tree, base, focus }): the review. `accept`: why Jules takes it as it is.
function review({ repo, number, pull, status, codex, replies = '', accept = '', more = false, log = console.log, env = process.env }) {
  const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const p = pull();
  if (!p.head.repo || p.head.repo.full_name !== p.base.repo.full_name) throw new Error(`#${number} comes from another repository: not reviewed here`);
  const head = p.head.sha;
  git('fetch', '-q', '--no-tags', 'origin', `+refs/heads/${p.base.ref}:refs/remotes/origin/${p.base.ref}`, `refs/pull/${number}/head`);
  const base = git('rev-parse', `origin/${p.base.ref}`);
  const diff = git('-c', 'core.quotePath=true', 'diff', '--no-color', '--no-ext-diff', '--binary', '--full-index', `${base}...${head}`);
  if (!diff) throw new Error(`#${number} changes nothing`);
  const change = fingerprint(diff);

  // Kept beside the repository's own data, so every worktree sees the same rounds.
  const file = path.join(path.resolve(repo, git('rev-parse', '--git-common-dir')), 'codex-review', `${number}.json`);
  const past = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  const keep = entry => {
    past.push({ ...entry, at: new Date().toISOString() });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(past, null, 2)}\n`);
  };
  const reviews = () => past.filter(e => e.round);
  const used = () => past.length - 1 - Math.max(past.findLastIndex(e => e.passed), past.findLastIndex(e => e.more));
  const done = (out, said) => {
    status(head, out.passed ? 'success' : 'failure', said);
    log(`#${number} at ${head.slice(0, 7)}: ${said}`);
    if (out.findings.length) log(listed(out.findings));
    return { ...out, decide: !out.passed && used() >= ROUNDS };
  };

  const before = reviews().at(-1);
  const passed = past.findLast(e => e.passed && e.change === change);
  if (passed) return done(passed, passed.accepted ? 'Accepted by the owner after three rounds; the change is the same' : 'Passed; the change is the same');
  if (accept) {
    if (used() < ROUNDS) throw new Error(`#${number} has had ${used()} of its three rounds: nothing to accept yet`);
    keep({ change, head, passed: true, accepted: accept, findings: [] });
    return done(past.at(-1), 'Accepted by the owner after three rounds');
  }
  if (more && used() >= ROUNDS) keep({ more: true });
  if (used() >= ROUNDS) return done({ passed: false, round: ROUNDS, findings: before.findings }, 'Three rounds used, findings left: the owner decides');
  if (!more && !replies && before && !before.passed && before.change === change) return done(before, `Round ${before.round} of ${ROUNDS}: ${counted(before.findings)}`);

  const round = used() + 1;
  let focus = `${FOCUS}\n\nThe pull request: ${p.title}`;
  if (before && !before.passed) {
    focus += `\n\nYour last review found:\n${listed(before.findings) || '(nothing it named)'}\n\nCheck each against the code as it is now. Report again only what still holds.`;
    if (replies) focus += `\n\nWhat the author answered, to be checked and not taken on trust:\n${replies}`;
  }
  status(head, 'pending', `Round ${round} of ${ROUNDS}: Codex is reading`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-review-'));
  const tree = path.join(dir, 'tree');
  let answer;
  try {
    git('worktree', 'add', '-q', '--detach', tree, head);
    answer = checked(codex({ tree, base, focus }));
  } catch (e) {
    status(head, 'error', 'The review did not finish: run it again');
    throw e;
  } finally {
    try { git('worktree', 'remove', '--force', tree); } catch { /* it was never made */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const { findings } = answer;
  // A verdict against it with nothing named is no pass either.
  const ok = answer.verdict === 'approve' ? !findings.some(f => BLOCKING.includes(f.severity)) : findings.length > 0 && !findings.some(f => BLOCKING.includes(f.severity));
  keep({ change, head, round, passed: ok, summary: answer.summary, findings });
  return done(past.at(-1), `Round ${round} of ${ROUNDS}: ${ok ? 'passed, ' : ''}${counted(findings)}`);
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
  if (!Number.isInteger(number) || number < 1) throw new Error('which pull request? node tools/codex-review.js 24');
  const repo = path.join(__dirname, '..');
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: repo, encoding: 'utf8' }).trim();
  const [, name] = /[/:]([^/:]+\/[^/]+?)(?:\.git)?$/.exec(url);
  const gh = (...a) => JSON.parse(execFileSync('gh', ['api', ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }));
  const plugin = pluginIn(os.homedir());
  const replies = after('--replies');
  const out = review({
    repo, number, accept: after('--accept'), more: args.includes('--more'), replies: replies && fs.readFileSync(replies, 'utf8'),
    pull: () => gh(`repos/${name}/pulls/${number}`),
    status: (sha, state, description) => gh('-X', 'POST', `repos/${name}/statuses/${sha}`, '-f', `state=${state}`, '-f', 'context=codex-review', '-f', `description=${description}`),
    codex: q => askCodex({ ...q, plugin }),
  });
  process.exitCode = out.passed ? 0 : out.decide ? 3 : 2;
}

module.exports = { review, askCodex, pluginIn };
