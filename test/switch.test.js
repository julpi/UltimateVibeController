// Switching the deck between the integration build (develop) and the stable one (main): real git and
// files in a made-up home; launchd, npm and claude are stood in for.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { switchTo, status } = require('../tools/switch');

const dirs = [];
after(() => dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true })));
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
const PLIST = (node, root) => `<plist><dict><key>Label</key><string>com.vibecontroller.deck</string><key>ProgramArguments</key>\n<array><string>${node}</string><string>${root}/src/main.js</string></array></dict></plist>`;

function rig() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'switch-')));
  dirs.push(dir);
  const at = (...p) => path.join(dir, ...p);
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  const read = f => fs.readFileSync(f, 'utf8');
  git(dir, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  git(dir, 'clone', '-q', 'origin.git', 'work');
  const commit = (branch, files) => {
    git(at('work'), 'checkout', '-q', '-B', branch);
    for (const [f, text] of Object.entries(files)) put(at('work', f), text);
    git(at('work'), 'add', '-A');
    git(at('work'), 'commit', '-qm', branch);
    git(at('work'), 'push', '-qf', 'origin', branch);
  };
  commit('main', { 'src/main.js': '// main', 'package.json': '{}', 'package-lock.json': '1', 'hooks/claude-deck-hook.mjs': 'hook 1', 'plugin/x': '1', '.gitignore': 'node_modules\n' });
  commit('develop', { 'src/main.js': '// develop', 'package-lock.json': '2', 'hooks/claude-deck-hook.mjs': 'hook 2', 'plugin/x': '2', 'develop.json': JSON.stringify({ prs: [{ number: 7, title: 'Seven' }], leftOut: [{ number: 8, title: 'Eight', why: 'conflicts in a' }] }) });
  git(dir, 'clone', '-q', 'origin.git', 'deck');
  git(at('deck'), 'checkout', '-q', '--detach', 'origin/main');
  put(at('deck/node_modules/made-from'), '1');
  const home = at('home');
  const support = path.join(home, 'Library/Application Support/ClaudeDeck');
  const files = { config: path.join(support, 'config.json'), hook: path.join(home, '.claude/hooks/claude-deck-hook.mjs'), agent: path.join(home, 'Library/LaunchAgents/com.vibecontroller.deck.plist') };
  put(files.config, '{"a":"main"}');
  put(files.hook, 'hook 1');
  put(files.agent, PLIST('/the deck/node', '/old'));
  const r = { dir, home, files, put, read, commit, calls: [], loaded: new Set(['com.vibecontroller.deck-trial']), log: [], broken: null, mute: null, noNetwork: false, online: [], git: (...a) => git(at('deck'), ...a), deck: at('deck') };
  const label = a => a.at(-1).split('/').pop().replace('.plist', '');
  const logFile = path.join(support, 'deck.log');
  put(logFile, '[old] deck ready: before\n');
  const run = (cmd, args) => {
    if (r.cut && r.cut(cmd, args)) throw r.killed = new Error('killed');
    if (r.killed) throw r.killed; // nothing runs after that
    if (cmd === 'git') return execFileSync('git', args, { cwd: at('deck'), env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    r.calls.push([cmd, ...args].join(' ').replaceAll(dir, ''));
    if (cmd === 'npm') {
      r.online.push(r.loaded.size); // whether a deck runs meanwhile
      if (r.noNetwork) throw new Error('no network');
      const to = args[args.indexOf('--prefix') + 1];
      put(path.join(to, 'node_modules/made-from'), read(path.join(to, 'package-lock.json')));
    }
    if (cmd === 'launchctl') {
      if (args[0] === 'print') { if (!r.loaded.has(label(args))) throw new Error('not loaded'); return 'state = running'; }
      if (args[0] === 'bootout') { r.loaded.delete(label(args)); if (r.lastWords) fs.appendFileSync(logFile, '[now] deck ready: the old one\n'); }
      if (args[0] === 'bootstrap') { if (r.broken && read(at('deck/src/main.js')) === r.broken) throw new Error('it does not start'); r.loaded.add(label(args)); if (read(at('deck/src/main.js')) !== r.mute) fs.appendFileSync(logFile, '[now] deck ready: n1\n'); }
    }
    return '';
  };
  const opts = { root: at('deck'), home, run, log: m => r.log.push(m), wait: () => {} };
  r.to = build => switchTo(build, opts);
  r.status = () => status(opts);
  r.packages = () => read(at('deck/node_modules/made-from'));
  r.code = () => read(at('deck/src/main.js'));
  return r;
}

test('to develop and back: code, login item, packages, status hook and settings go together', () => {
  const r = rig();
  r.to('develop');
  assert.equal(r.code(), '// develop');
  assert.equal(r.read(r.files.hook), 'hook 2');
  // The login item itself runs it, so it is still this one after a login; the trial is gone.
  assert.deepEqual([...r.loaded], ['com.vibecontroller.deck']);
  const plist = r.read(r.files.agent);
  assert.match(plist, new RegExp(`<string>/the deck/node</string>\\s*<string>${r.deck}/src/main.js</string>`));
  assert.match(plist, /<key>RunAtLoad<\/key><true\/>/);
  assert.equal(r.calls.filter(c => c.startsWith('npm ci')).length, 1);
  assert.equal(r.calls.filter(c => /^claude plugin update deck-link@vibe-controller --scope user/.test(c)).length, 1);
  assert.match(r.log.join('\n'), /restart `claude rc`/);
  // What you change while on develop stays with develop.
  assert.equal(r.read(r.files.config), '{"a":"main"}');
  r.put(r.files.config, '{"a":"develop"}');
  r.to('main');
  assert.deepEqual([r.code(), r.read(r.files.hook), r.read(r.files.config)], ['// main', 'hook 1', '{"a":"main"}']);
  r.to('develop');
  assert.equal(r.read(r.files.config), '{"a":"develop"}');
});

test('a newer develop: the same command; nothing newer: nothing is restarted', () => {
  const r = rig();
  r.to('develop');
  r.calls.length = 0;
  r.to('develop');
  assert.deepEqual(r.calls.filter(c => /bootout|bootstrap|npm/.test(c)), []);
  r.commit('develop', { 'src/main.js': '// newer' });
  r.put(r.files.config, '{"a":"mine"}');
  r.to('develop');
  assert.deepEqual([r.code(), r.read(r.files.config)], ['// newer', '{"a":"mine"}']);
  assert.equal(r.calls.filter(c => c.startsWith('npm')).length, 0);
});

test('a build that does not start: everything is as it was, and running', () => {
  const r = rig();
  r.to('main');
  const agent = r.read(r.files.agent);
  r.broken = '// develop';
  assert.throws(() => r.to('develop'), /does not start/);
  assert.deepEqual([r.code(), r.read(r.files.hook), r.read(r.files.config), r.read(r.files.agent)], ['// main', 'hook 1', '{"a":"main"}', agent]);
  assert.deepEqual([...r.loaded], ['com.vibecontroller.deck']);
  assert.equal(r.status().build, 'main');
});

test('a folder someone works in is not touched, and neither is the running deck', () => {
  const r = rig();
  r.put(path.join(r.deck, 'src/main.js'), '// mine');
  assert.throws(() => r.to('develop'), /changes/);
  r.git('checkout', '-q', '--', '.');
  r.git('checkout', '-q', '-B', 'work');
  assert.throws(() => r.to('develop'), /branch work/);
  assert.deepEqual([...r.loaded], ['com.vibecontroller.deck-trial']);
  assert.throws(() => r.to('other'), /develop or main/);
});

test('a status hook changed by hand is left alone, and said', () => {
  const r = rig();
  r.put(r.files.hook, 'my own');
  r.to('develop');
  assert.equal(r.read(r.files.hook), 'my own');
  assert.match(r.log.join('\n'), /claude-deck-hook\.mjs/);
});

test('status says which build runs, what is in it, and whether there is a newer one', () => {
  const r = rig();
  assert.deepEqual([r.status().build, r.status().running], [null, true]); // a trial runs too
  r.to('develop');
  let s = r.status();
  assert.deepEqual([s.build, s.running, s.newer], ['develop', true, false]);
  assert.deepEqual([s.prs.map(p => p.number), s.leftOut.map(p => p.number)], [[7], [8]]);
  r.commit('develop', { 'src/main.js': '// newer' });
  s = r.status();
  assert.equal(s.newer, true);
});

test('the packages are fetched while the deck still runs, and going back needs no network', () => {
  const r = rig();
  r.to('main');
  r.calls.length = 0;
  r.noNetwork = true;
  assert.throws(() => r.to('develop'), /no network/);
  assert.deepEqual([r.code(), r.packages(), r.calls.filter(c => c.includes('bootout'))], ['// main', '1', []]);
  r.noNetwork = false;
  r.online.length = 0;
  r.broken = '// develop';
  assert.throws(() => r.to('develop'), /does not start/);
  assert.deepEqual([r.packages(), r.online], ['1', [1]]); // one fetch, with the deck running, and none to go back
  r.broken = null;
  r.to('develop');
  assert.equal(r.packages(), '2');
});

test('a build that runs but never gets the pad is not taken', () => {
  const r = rig();
  r.to('main');
  r.mute = '// develop';
  r.lastWords = true; // the old one gets the pad once more as it goes: that is not the new one's
  assert.throws(() => r.to('develop'), /pad/);
  assert.deepEqual([r.code(), [...r.loaded]], ['// main', ['com.vibecontroller.deck']]);
});

test('a build that had no settings of its own gets none of the other one\'s', () => {
  const r = rig();
  fs.rmSync(r.files.config);
  r.to('develop');
  assert.equal(fs.existsSync(r.files.config), false);
  r.put(r.files.config, '{"layout":{"key1":{"single":"approve"}}}');
  r.to('main');
  assert.equal(fs.existsSync(r.files.config), false);
  r.to('develop');
  assert.match(r.read(r.files.config), /approve/);
});

// Killed at each step in turn: the next switch first puts back what was there.
for (const [when, cut] of Object.entries({
  'before the new code': (c, a) => c === 'git' && a[0] === 'checkout',
  'after the new code and packages': (c, a) => c === 'git' && a[0] === 'show' && /hook/.test(a[1]),
  'as the new build starts': (c, a) => c === 'launchctl' && a[0] === 'bootstrap',
})) test(`a switch cut short ${when} leaves no build with another one's packages`, () => {
  const r = rig();
  r.to('main');
  r.cut = cut;
  assert.throws(() => r.to('develop'), /killed/);
  r.cut = r.killed = null;
  r.noNetwork = true; // so this one only puts back
  assert.throws(() => r.to('develop'), /no network/);
  assert.deepEqual([r.code(), r.packages(), r.read(r.files.hook), [...r.loaded]], ['// main', '1', 'hook 1', ['com.vibecontroller.deck']]);
  r.noNetwork = false;
  r.to('develop');
  assert.deepEqual([r.code(), r.packages(), r.status().build], ['// develop', '2', 'develop']);
});
