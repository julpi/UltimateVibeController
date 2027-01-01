// Switches the deck between the integration build and the stable one (macOS):
//
//   node tools/switch.js develop    main plus every open pull request, for testing (tools/develop.js)
//   node tools/switch.js main       the stable build
//   node tools/switch.js status     which one runs, what is in it, and whether there is a newer one
//
// It restarts the deck. The same command again takes the newest version of that build.
//
// Run it in the folder the deck runs from, a git worktree kept for that, or name that folder after the
// build when the version in it does not have this file yet. That folder is moved to the
// build, and the login item is pointed at it, so a login or a restart of the Mac keeps your choice.
// The status hook goes along, and the deck-link plugin does because it runs from the same folder.
// Each build keeps its own config.json. New packages are fetched while the old build still runs. The
// pad has to be plugged in: if the new build does not get it, everything is put back. A switch that was
// cut short is put back first by the next one.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const LABEL = 'com.vibecontroller.deck';
const TRIAL = `${LABEL}-trial`; // tools/trial.sh
const BUILDS = ['develop', 'main'];
const DOMAIN = `gui/${process.getuid ? process.getuid() : 0}`;
const HOOK = 'claude-deck-hook.mjs';

const places = home => {
  const dir = path.join(home, 'Library/Application Support/ClaudeDeck');
  return {
    dir, config: path.join(dir, 'config.json'), log: path.join(dir, 'deck.log'), state: path.join(dir, 'build.json'),
    agent: path.join(home, 'Library/LaunchAgents', `${LABEL}.plist`), hook: path.join(home, '.claude/hooks', HOOK),
  };
};
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const put = (f, text) => { if (text === null) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, text); };
// { build, kept }: the one that runs, and for each one left, whether it had a config.json.
const stateOf = at => { try { return JSON.parse(read(at.state)) || {}; } catch { return {}; } };
const READY_MS = 10000;

const plist = (node, root, dir) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${node}</string><string>${root}/src/main.js</string></array>
  <key>WorkingDirectory</key><string>${root}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${dir}/launchd.out.log</string>
  <key>StandardErrorPath</key><string>${dir}/launchd.err.log</string>
</dict>
</plist>
`;

function tools({ run, wait }) {
  const git = (...a) => run('git', a).trim();
  const tries = (...a) => { try { return run(...a); } catch { return null; } };
  const loaded = label => tries('launchctl', ['print', `${DOMAIN}/${label}`]);
  const stop = label => {
    if (loaded(label) === null) return;
    tries('launchctl', ['bootout', `${DOMAIN}/${label}`]);
    for (let i = 0; i < 50; i++) { if (loaded(label) === null) return; wait(200); }
    throw new Error(`${label} did not stop`);
  };
  const start = agent => {
    run('launchctl', ['bootstrap', DOMAIN, agent]);
    wait(1000);
    if (!/state = running/.test(loaded(LABEL) || '')) throw new Error('the deck does not start; its log is launchd.err.log');
  };
  // It can run and still not have the pad: it says so in its log once it does.
  const ready = (log, seen) => {
    for (let t = 0; t < READY_MS; t += 500) {
      const now = read(log) || '';
      // A long log is set aside, and a new one begun.
      if ((now.startsWith(seen) ? now.slice(seen.length) : now).includes('] deck ready: ')) return;
      wait(500);
    }
    throw new Error('the deck runs but did not get the pad within 10 seconds: is it plugged in?');
  };
  return { git, tries, loaded, stop, start, ready };
}

// Puts everything back as the journal of a switch says it was, whatever step the switch had come to.
// journal: { before, had, was, normal, trial }; had: whether there was a node_modules.
function undo(j, { root, at, aside, t, run, log }) {
  try { t.stop(LABEL); } catch (x) { log(x.message); }
  t.git('checkout', '-q', '--force', '--detach', j.before);
  const mine = path.join(root, 'node_modules');
  const old = path.join(aside, 'before');
  if (fs.existsSync(old)) {
    fs.rmSync(mine, { recursive: true, force: true });
    fs.renameSync(old, mine);
  } else if (!j.had) fs.rmSync(mine, { recursive: true, force: true });
  for (const k of Object.keys(j.was)) put(at[k], j.was[k]);
  if (j.trial) { if (t.loaded(TRIAL) === null) run('launchctl', ['bootstrap', DOMAIN, path.join(at.dir, 'trial.plist')]); }
  else if (j.normal) t.start(at.agent);
  fs.rmSync(aside, { recursive: true, force: true });
}

// run(cmd, args) returns what it prints, and throws if it fails. wait(ms) blocks.
function switchTo(build, { root, home, run, wait, log }) {
  if (!BUILDS.includes(build)) throw new Error('say develop or main');
  const at = places(home);
  const t = tools({ run, wait });
  const { git, tries, loaded, stop, start, ready } = t;
  const on = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (on !== 'HEAD') throw new Error(`${root} is on branch ${on}: run this in the folder kept for the deck, not in one you work in`);
  // Beside the worktree's own git files: the same disk, and out of sight.
  const aside = path.resolve(root, git('rev-parse', '--git-dir'), 'switch');
  const journal = path.join(aside, 'journal.json');
  const putBack = j => undo(j, { root, at, aside, t, run, log });
  if (read(journal) !== null) {
    log('the last switch was cut short, so what it changed is put back first');
    putBack(JSON.parse(read(journal)));
  }
  if (git('status', '--porcelain', '--untracked-files=no')) throw new Error(`${root} has changes that are not committed`);
  const node = (/<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]+)</.exec(read(at.agent) || '') || [])[1];
  if (!node) throw new Error(`no login item to take the deck's Node from: run install.sh first`);

  git('fetch', '-q', 'origin', ...BUILDS.map(b => `+refs/heads/${b}:refs/remotes/origin/${b}`));
  const before = git('rev-parse', 'HEAD');
  const target = git('rev-parse', `origin/${build}`);
  const state = stateOf(at);
  const from = state.build || 'main';
  const agent = plist(node, root, at.dir);
  if (before === target && state.build === build && read(at.agent) === agent && loaded(LABEL) !== null) { log(`already on the newest ${build}, ${target.slice(0, 7)}`); return; }

  const differs = (...files) => git('diff', '--name-only', before, target, '--', ...files) !== '';
  const mine = path.join(root, 'node_modules');
  const fetched = path.join(aside, 'node_modules');
  const old = path.join(aside, 'before');
  const packages = differs('package-lock.json') || !fs.existsSync(mine);
  fs.rmSync(aside, { recursive: true, force: true }); // from a fetch that was cut short
  fs.mkdirSync(aside);
  if (packages) {
    for (const f of ['package.json', 'package-lock.json']) fs.writeFileSync(path.join(aside, f), run('git', ['show', `${target}:${f}`]));
    run('npm', ['ci', '--no-audit', '--no-fund', '--prefix', aside]);
  }
  const was = Object.fromEntries(['config', 'state', 'agent', 'hook'].map(k => [k, read(at[k])]));
  const entry = { before, had: fs.existsSync(mine), was, normal: loaded(LABEL) !== null, trial: loaded(TRIAL) !== null };
  fs.writeFileSync(`${journal}.new`, JSON.stringify(entry));
  fs.renameSync(`${journal}.new`, journal); // whole, or not there
  const own = b => path.join(at.dir, `config.${b}.json`);
  try {
    stop(TRIAL);
    stop(LABEL);
    git('checkout', '-q', '--detach', target);
    if (packages) {
      if (fs.existsSync(mine)) fs.renameSync(mine, old);
      fs.renameSync(fetched, mine);
    }
    const hook = b => tries('git', ['show', `${b}:hooks/${HOOK}`]);
    if (was.hook !== null && was.hook !== hook(target)) {
      if (was.hook === hook(before)) put(at.hook, hook(target));
      else log(`${at.hook} is not the one of the build that ran until now, so it stays as it is`);
    }
    const kept = { ...state.kept };
    if (from !== build) {
      put(own(from), was.config);
      kept[from] = was.config !== null;
      // One never used starts with the settings in use; one that had none has none again.
      if (build in kept) put(at.config, kept[build] ? read(own(build)) : null);
    }
    put(at.state, `${JSON.stringify({ build, kept })}\n`);
    put(at.agent, agent);
    const seen = read(at.log) || ''; // the old deck has stopped: what comes next is the new one's
    start(at.agent);
    ready(at.log, seen);
  } catch (e) {
    log(`${build} does not work, so the one from before comes back`);
    putBack(entry);
    throw e;
  }
  fs.rmSync(journal);
  fs.rmSync(aside, { recursive: true, force: true });
  log(`the deck runs ${build}, ${target.slice(0, 7)}`);
  if (differs('plugin')) {
    // It already runs from this folder; this sets the version Claude Code shows.
    if (tries('claude', ['plugin', 'update', 'deck-link@vibe-controller', '--scope', 'user']) === null) log('the deck-link plugin could not be updated: see `claude plugin list`');
    log('the deck-link plugin changed: restart `claude rc`');
  }
}

function status({ root, home, run, wait }) {
  const at = places(home);
  const { git, loaded } = tools({ run, wait });
  const { build = null } = stateOf(at);
  git('fetch', '-q', 'origin', ...BUILDS.map(b => `+refs/heads/${b}:refs/remotes/origin/${b}`));
  const commit = git('rev-parse', 'HEAD');
  const { prs = [], leftOut = [] } = build === 'develop' ? JSON.parse(read(path.join(root, 'develop.json')) || '{}') : {};
  return { build, commit, prs, leftOut, running: [LABEL, TRIAL].some(l => loaded(l) !== null), newer: !!build && git('rev-parse', `origin/${build}`) !== commit };
}

if (require.main === module) {
  const root = path.resolve(process.argv[3] || path.join(__dirname, '..'));
  const opts = {
    root, home: os.homedir(), log: m => console.log(m),
    run: (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
    wait: ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  };
  try {
    if (process.argv[2] === 'status') {
      const s = status(opts);
      console.log(`${s.build || 'neither develop nor main'}, ${s.commit.slice(0, 7)}, ${s.running ? 'running' : 'not running'}${s.newer ? ', a newer one is there' : ''}`);
      for (const p of s.prs) console.log(`  #${p.number} ${p.title}`);
      for (const p of s.leftOut) console.log(`  left out: #${p.number} ${p.title} (${p.why})`);
    } else switchTo(process.argv[2], opts);
  } catch (e) { console.error(`${e.message}${e.stderr ? `\n${e.stderr}` : ''}`); process.exit(1); }
}

module.exports = { switchTo, status };
