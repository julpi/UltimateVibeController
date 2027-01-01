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
// Each build keeps its own config.json. If the new build does not start, everything is put back.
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
    dir, config: path.join(dir, 'config.json'), state: path.join(dir, 'build.json'),
    agent: path.join(home, 'Library/LaunchAgents', `${LABEL}.plist`), hook: path.join(home, '.claude/hooks', HOOK),
  };
};
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const put = (f, text) => { if (text === null) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, text); };
const buildOf = at => { try { return JSON.parse(read(at.state)).build; } catch { return null; } };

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
    wait(3000);
    if (!/state = running/.test(loaded(LABEL) || '')) throw new Error('the deck does not start; its log is launchd.err.log');
  };
  return { git, tries, loaded, stop, start };
}

// run(cmd, args) returns what it prints, and throws if it fails. wait(ms) blocks.
function switchTo(build, { root, home, run, wait, log }) {
  if (!BUILDS.includes(build)) throw new Error('say develop or main');
  const at = places(home);
  const { git, tries, loaded, stop, start } = tools({ run, wait });
  const on = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (on !== 'HEAD') throw new Error(`${root} is on branch ${on}: run this in the folder kept for the deck, not in one you work in`);
  if (git('status', '--porcelain', '--untracked-files=no')) throw new Error(`${root} has changes that are not committed`);
  const node = (/<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]+)</.exec(read(at.agent) || '') || [])[1];
  if (!node) throw new Error(`no login item to take the deck's Node from: run install.sh first`);

  git('fetch', '-q', 'origin', ...BUILDS.map(b => `+refs/heads/${b}:refs/remotes/origin/${b}`));
  const before = git('rev-parse', 'HEAD');
  const target = git('rev-parse', `origin/${build}`);
  const from = buildOf(at) || 'main';
  const agent = plist(node, root, at.dir);
  if (before === target && buildOf(at) === build && read(at.agent) === agent && loaded(LABEL) !== null) { log(`already on the newest ${build}, ${target.slice(0, 7)}`); return; }

  const differs = (...files) => git('diff', '--name-only', before, target, '--', ...files) !== '';
  const packages = differs('package-lock.json') || !fs.existsSync(path.join(root, 'node_modules'));
  const was = Object.fromEntries(['config', 'state', 'agent', 'hook'].map(k => [k, read(at[k])]));
  const normal = loaded(LABEL) !== null;
  const trial = loaded(TRIAL) !== null;
  const own = b => path.join(at.dir, `config.${b}.json`);
  stop(TRIAL);
  stop(LABEL);
  try {
    git('checkout', '-q', '--detach', target);
    if (packages) run('npm', ['ci', '--no-audit', '--no-fund']);
    const hook = b => tries('git', ['show', `${b}:hooks/${HOOK}`]);
    if (was.hook !== null && was.hook !== hook(target)) {
      if (was.hook === hook(before)) put(at.hook, hook(target));
      else log(`${at.hook} is not the one of the build that ran until now, so it stays as it is`);
    }
    if (from !== build) {
      put(own(from), was.config);
      if (read(own(build)) !== null) put(at.config, read(own(build)));
    }
    put(at.state, `${JSON.stringify({ build })}\n`);
    put(at.agent, agent);
    start(at.agent);
  } catch (e) {
    log(`${build} does not start, so the one from before comes back`);
    stop(LABEL);
    git('checkout', '-q', '--detach', before);
    if (packages) run('npm', ['ci', '--no-audit', '--no-fund']);
    for (const k of Object.keys(was)) put(at[k], was[k]);
    if (trial) run('launchctl', ['bootstrap', DOMAIN, path.join(at.dir, 'trial.plist')]);
    else if (normal) start(at.agent);
    throw e;
  }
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
  const build = buildOf(at);
  git('fetch', '-q', 'origin', ...BUILDS.map(b => `+refs/heads/${b}:refs/remotes/origin/${b}`));
  const commit = git('rev-parse', 'HEAD');
  const { prs = [], leftOut = [] } = build === 'develop' ? JSON.parse(read(path.join(root, 'develop.json')) || '{}') : {};
  return { build, commit, prs, leftOut, running: loaded(LABEL) !== null, newer: !!build && git('rev-parse', `origin/${build}`) !== commit };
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
