// Made-up apps for the simulator: which one is in front, and a Claude app with sessions that react
// to what the deck sends. It leaves the traces the real ones leave on disk (session records, the
// state files of the status hook, the app's log), because that is where the deck reads them.
//
// A session: { id, title, project, state, model, effort, ago, rc, tool, summary }
//   state   working | input (a card to approve) | question (one with choices) | done | seen | error | idle
//   ago     how long it has been so, in minutes
//   allowed what its last request was allowed with from its other choices: always or auto
//   note    the card's field for a note is open
//   rc      a `claude rc` session, reached over the deck's own line instead of the app
//   inApp   one that the app can show too, as it is on claude.ai
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const Card = require('../../src/app-card');

const FRONT = {
  claude: { proc: 'Claude', path: '/Applications/Claude.app', bundle: 'com.anthropic.claudefordesktop' },
  codex: { proc: 'ChatGPT', path: '/Applications/ChatGPT.app', bundle: 'com.openai.codex' },
  antigravity: { proc: 'Antigravity', path: '/Applications/Antigravity.app', bundle: 'com.google.antigravity' },
  other: { proc: 'Safari', path: '/Applications/Safari.app', bundle: 'com.apple.Safari' },
};
const TURN_MS = 6000; // how long a made-up turn works
// What a request of a `claude rc` session can be allowed with (choicesOf in plugin/hooks/link.mjs).
const CHOICES = [{ id: 'always', scope: 'localSettings', detail: 'Bash(npm test)' }, { id: 'auto', scope: 'session', detail: '' }];
const HOOK = { working: 'working', input: 'input', question: 'input', done: 'stopped', seen: 'stopped', error: 'error' };

// watch(line): a line of the app watcher (frontmost-mac.jxa). changed(all): after every change.
function createApps({ dirs, watch, changed }) {
  const sessions = new Map();
  let open = null;
  let front = 'claude';
  let made = 0;
  let files = 0;

  const local = id => `local_${id}`;
  // What the app calls a session: one from claude.ai has a name of its own there.
  const named = id => ((sessions.get(id) || {}).inApp ? `session_${id}` : local(id));
  const write = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, typeof data === 'string' ? data : JSON.stringify(data));
    fs.renameSync(`${file}.tmp`, file);
  };

  function save(s) {
    const cwd = `/work/${s.project}`;
    const ask = s.state === 'input' ? { tool: s.tool, detail: `Allow ${s.tool}?` }
      : s.state === 'question' ? { tool: 'AskUserQuestion', detail: 'AskUserQuestion' } : null;
    const hook = {
      agent: 'claude', cwd, state: HOOK[s.state] || 'idle', detail: ask ? ask.detail : '', event: s.state === 'input' ? 'PermissionRequest' : '',
      firstPrompt: s.title, model: '', effort: s.effort, at: s.at, ...(ask ? { asks: [{ ...ask, agent: '', call: '', at: s.at }] } : {}),
    };
    if (s.rc) {
      write(path.join(dirs.state, `rc_${s.id}.json`), { ...hook, key: `rc_${s.id}`, linked: true, cliSessionId: s.id, pid: process.pid });
      if (s.inApp) { // Claude Code's own note of the running session
        s.file = s.file || ++files;
        write(path.join(dirs.live, `${s.file}.json`), {
          pid: process.pid, sessionId: s.id, bridgeSessionId: `session_${s.id}`, entrypoint: 'sdk-cli', name: s.title, cwd, startedAt: s.at, status: 'idle',
        });
      }
      return;
    }
    write(path.join(dirs.records, `${local(s.id)}.json`), {
      sessionId: local(s.id), cliSessionId: s.id, title: s.title, cwd, originCwd: cwd, effort: s.effort, model: s.model,
      createdAt: s.at, lastActivityAt: s.at, completedTurns: s.state === 'idle' ? 0 : 1,
      lastFocusedAt: s.state === 'seen' ? s.at + 60e3 : 0,
    });
    write(path.join(dirs.state, `${local(s.id)}.json`), { ...hook, key: local(s.id), hostSessionId: local(s.id), cliSessionId: s.id, entrypoint: 'claude-desktop' });
  }

  const tell = () => changed({
    sessions: Object.fromEntries([...sessions].map(([id, { line, card, timer, ...s }]) => [id, s])), open, front,
  });

  function set(id, change = {}) {
    const was = sessions.get(id);
    change = { note: false, ...change };
    const s = {
      id, title: String(id), project: 'project', state: 'idle', model: 'claude-opus-5', effort: 'high', tool: 'Bash', summary: 'npm test', got: [], connected: false,
      ...was, ...change, at: Date.now() - (change.ago || 0) * 60e3,
    };
    clearTimeout(s.timer);
    sessions.set(id, s);
    save(s);
    if (s.rc) link(s);
    tell();
    return s;
  }
  // A turn: it works for a while, then it is done.
  function run(id) {
    const s = set(id, { state: 'working' });
    s.timer = setTimeout(() => set(id, { state: 'done' }), TURN_MS);
  }

  // ---------- a `claude rc` session's end of the line (plugin/hooks/link.mjs) ----------
  function connect(first, take) {
    const sock = net.connect(path.join(dirs.deck, 'link.sock'));
    const say = m => sock.write(`${JSON.stringify(m)}\n`);
    let buf = '';
    sock.on('connect', () => say(first));
    sock.on('data', d => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      lines.forEach(l => take(JSON.parse(l), say));
    });
    return sock;
  }
  function link(s) {
    const { id } = s;
    const now = () => sessions.get(id);
    if (!s.line) {
      const dial = () => {
        s.line = connect({ type: 'session', session: id }, (m, say) => {
          const it = now();
          if (m.op === 'hello') { it.connected = true; tell(); return; }
          it.got.push(m.op === 'command' ? `/${m.name} ${m.args || ''}`.trim() : m.op === 'prompt' ? m.text : m.op);
          if (m.op === 'command' && (m.name === 'model' || m.name === 'effort')) it[m.name] = m.args;
          if (m.op === 'prompt') run(id);
          if (m.op === 'stop') set(id, { state: 'done' });
          say({ type: 'ack', session: id, id: m.id, ok: true, model: m.name === 'model' ? m.args : undefined });
          tell();
        });
        s.line.on('error', () => setTimeout(() => { if (now() === s || now().line === s.line) dial(); }, 200));
      };
      dial();
    }
    if (s.state === 'input' && !s.card) {
      s.card = connect({ type: 'permission', session: id, tool: s.tool, summary: s.summary, choices: CHOICES }, m => {
        const it = now();
        it.got.push(`${m.behavior}${m.choice ? ` ${m.choice}` : ''}${m.note ? `: ${m.note}` : ''}`);
        if (m.choice) it.allowed = m.choice;
        it.card = null;
        if (m.behavior === 'allow') run(id); else set(id, { state: 'done' });
      });
      s.card.on('error', () => {});
    } else if (s.state !== 'input' && s.card) { s.card.destroy(); s.card = null; }
  }

  // ---------- the app ----------
  // You, or a link, open a chat. The app writes it in its log.
  function show(id) {
    open = id;
    fs.mkdirSync(dirs.logs, { recursive: true });
    fs.appendFileSync(path.join(dirs.logs, 'main.log'), `2026-01-01 00:00:00 [info] [CCD] LocalSessions.setFocusedSession: sessionId=${id === null ? 'null' : named(id)}\n`);
    tell();
  }
  function bring(app) {
    if (!FRONT[app]) throw new Error(`no app called ${app}`);
    front = app;
    watch(`fg ${JSON.stringify({ title: '', ...FRONT[app] })}`);
    tell();
  }
  const running = () => watch(`apps ${JSON.stringify({ names: ['Claude', 'ChatGPT'], bundles: [FRONT.claude.bundle, FRONT.codex.bundle] })}`);

  // What the key sender was told. Only the Claude app reacts; for the others it is just recorded.
  function take(cmd) {
    const target = cmd.target || 'claude';
    if (FRONT[target] && front !== target) bring(target);
    if (target !== 'claude') return;
    if (cmd.op === 'open') {
      const url = new URL(cmd.url);
      const chat = (url.searchParams.get('session') || path.basename(url.pathname)).replace(/^(local|session)_/, '');
      if (sessions.has(chat)) show(chat);
      else if (/\/new$/.test(url.pathname)) {
        const id = `new-${++made}`;
        set(id, { title: `New task ${made}`, project: path.basename(url.searchParams.get('folder') || 'home') });
        show(id);
      }
      return;
    }
    const s = sessions.get(open);
    if (!s) return;
    const [, name, value] = /^\/(model|effort) (\S+)/.exec(cmd.text || '') || [];
    if (name) { s[name] = value; set(s.id, { ago: (Date.now() - s.at) / 60e3 }); }
    else if (cmd.op === 'type' && cmd.enter) run(s.id);
    // In the field for a note it sends that note, which denies.
    else if (cmd.op === 'keys' && s.state === 'input' && cmd.keys.includes('{ENTER}')) { if (s.note) set(s.id, { state: 'done' }); else run(s.id); }
    else if (cmd.op === 'keys' && ((s.state === 'input' && cmd.keys === '#.') || (s.state === 'working' && cmd.keys === '{ESC}'))) set(s.id, { state: 'done' });
  }

  // ---------- its permission card ----------
  // The window as accessibility shows it, with the card of the chat on screen, for the deck's own
  // src/app-card.js. What a press does is up to this app.
  let menu = false;
  function windowOf(s) {
    const button = (name, press, role = 'AXButton') => ({ role, names: [name], press });
    const allow = (name, allowed) => role => button(name, () => { run(s.id); sessions.get(s.id).allowed = allowed; menu = false; tell(); }, role);
    const [once, always, auto] = [allow('Allow once', 'once'), allow('Always allow', 'always'), allow('Allow and switch to Auto', 'auto')];
    const field = { role: 'AXTextArea', names: ['Note for Claude'] };
    const buttons = () => [button('Add note', () => { sessions.get(s.id).note = true; tell(); }), button('Deny', () => set(s.id, { state: 'done' })), always(),
      { ...button('More allow options', () => { menu = !menu; }, 'AXPopUpButton'), more: true }];
    return () => ({ role: 'AXWindow', names: ['Claude'], children: [
      ...(sessions.get(s.id).state === 'input' ? [{ role: 'AXGroup', names: [`Permission request: Run ${s.summary}`], children: sessions.get(s.id).note ? [field] : buttons() }] : []),
      ...(menu ? [{ role: 'AXMenu', names: [], children: [once('AXMenuItem'), auto('AXMenuItem')] }] : []),
    ] });
  }
  // One command about the card, as app-card-mac.jxa does it. Returns what that says.
  function card(cmd) {
    menu = false;
    const s = sessions.get(open);
    const text = file => { try { return fs.readFileSync(file); } catch { return Buffer.alloc(0); } };
    const ax = {
      root: s && !s.rc ? windowOf(s) : () => null,
      role: el => el.role, names: el => el.names, children: el => el.children || [], enabled: () => true, expanded: el => (el.more ? menu : null),
      press(el) { el.press(); return true; }, focus() {}, wait() {},
      moved: () => Card.leftChat(text(cmd.log.file).toString('latin1', cmd.log.pos), cmd.chat) || !Card.sameRequest(String(text(cmd.request.file)), cmd.request.asks),
      late: () => Date.now() > cmd.until,
    };
    const said = cmd.do === 'read' ? JSON.stringify(Card.read(ax)) : Card[cmd.do](ax, cmd);
    if (cmd.do === 'note' && !said.startsWith('err')) bring('claude');
    return said;
  }

  // You close the card's field for a note, and the card has its buttons again.
  function closeNote(id) { sessions.get(id).note = false; tell(); }

  return { set, show, bring, running, take, card, tell, closeNote };
}

module.exports = { createApps, FRONT };
