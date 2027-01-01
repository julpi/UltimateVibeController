// The deck's end of the line to `claude rc` sessions (the deck-link plugin, plugin/hooks/link.mjs).
// Each session keeps one connection open for commands; each permission request opens its own and
// waits on it. A Unix socket only this user can open: nothing listens on the network.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

// A press must follow what the key showed: a request (or a session) that reached the keys less
// than this long ago is not acted on.
const SETTLE_MS = 500;

// chats(): whether questions of the Claude app's own chats are wanted. If not, their hooks are hung up
// on, so that none waits for an answer that cannot come.
function createLink({ dir, log, onChange = () => {}, now = Date.now, chats = () => true }) {
  const file = path.join(dir, 'link.sock');
  const sessions = new Map(); // session id -> its command connection
  const asks = [];            // waiting requests, oldest first: { session, chat, tool, summary, questions, choices, at, sock }
  const phone = [];           // requests only the phone can answer: { session, tool, sock }
  const waiting = new Map();  // command id -> callback(ok, message)
  const models = new Map();   // session id -> the model it last said it uses
  // session id -> { level, was }: effort set from here. Claude Code only tells its hooks the effort,
  // at the next turn, so this stands until what they recorded is no longer `was`.
  const efforts = new Map();
  const states = new Map();   // session id -> { n, status }: what the session last said it is doing
  let seq = 0;
  let server = null;

  const say = (sock, m) => { try { sock.write(JSON.stringify(m) + '\n'); return true; } catch { return false; } };

  // The request is over (answered here, on the phone, or the turn stopped): unless another one
  // waits, the session is at work again. Its state file said "input" and nothing else would
  // correct it until the tool finishes, which can take minutes.
  function settle(session) {
    if ([...asks, ...phone].some(a => a.session === session)) return;
    correct(session, st => st.state === 'input' && st.event === 'PermissionRequest', 'working');
  }

  function correct(session, wrong, state) {
    const f = path.join(dir, 'state', `rc_${session}.json`);
    try {
      const st = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (!wrong(st)) return;
      fs.writeFileSync(`${f}.deck.tmp`, JSON.stringify({ ...st, state, detail: '', at: now() }));
      fs.renameSync(`${f}.deck.tmp`, f);
    } catch {}
  }

  // A stopped turn runs no Stop hook, so its state file would say "working" for good. Checked a
  // moment after the session went idle, when the hooks of a turn that ended normally have run.
  function idled(session) {
    setTimeout(() => {
      if ((states.get(session) || {}).status !== 'idle') return;
      correct(session, st => st.state === 'working' || st.state === 'input', 'idle');
      onChange();
    }, 1000).unref();
  }

  function message(sock, m) {
    if (m.type === 'session' && m.session) {
      sock.session = m.session;
      sessions.set(m.session, sock);
      say(sock, { op: 'hello' });
      log(`link: session ${m.session} connected`);
    } else if (m.type === 'permission' && m.session) {
      const questions = Array.isArray(m.questions) && m.questions.length ? m.questions : null; // a question with choices
      // `chat`: from a session of the Claude app, its id there ('' when the hook was not told it); else null.
      const chat = typeof m.chat === 'string' ? m.chat : null;
      if (chat !== null && !chats()) { sock.destroy(); return; }
      sock.ask = { session: m.session, chat, tool: String(m.tool || 'tool'), summary: String(m.summary || ''), questions, choices: Array.isArray(m.choices) ? m.choices : null, at: now(), sock };
      asks.push(sock.ask);
      log(`link: ${m.session} asks to use ${sock.ask.tool}`);
    } else if (m.type === 'settled' && m.session) {
      for (const a of asksOf(m.session)) if (a.chat !== null) a.sock.destroy();
      return;
    } else if (m.type === 'elsewhere' && m.session) {
      sock.phone = { session: m.session, tool: String(m.tool || 'tool'), sock };
      phone.push(sock.phone);
      log(`link: ${m.session} waits on the phone to use ${sock.phone.tool}`);
    } else if (m.type === 'ack') {
      const cb = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.session && m.model) models.set(m.session, m.model);
      if (cb) cb(!!m.ok, m.error || m.text || '');
      return;
    } else if (m.type === 'state' && m.session) {
      const was = states.get(m.session) || { n: 0, status: '' };
      if (!(m.n > was.n)) return;
      states.set(m.session, { n: m.n, status: m.status });
      if (m.model) models.set(m.session, m.model);
      // It waited on someone and no longer does: whatever the keys still offer was answered elsewhere.
      if (m.status === 'idle' || (m.status === 'busy' && was.status === 'waiting')) {
        for (const a of [...asks, ...phone]) if (a.session === m.session) a.sock.destroy();
      }
      if (m.status === 'idle') idled(m.session);
    } else return;
    onChange();
  }

  function gone(sock) {
    if (sock.session && sessions.get(sock.session) === sock) {
      sessions.delete(sock.session);
      models.delete(sock.session);
      efforts.delete(sock.session);
      states.delete(sock.session);
      log(`link: session ${sock.session} disconnected`);
      onChange();
    }
    const i = phone.indexOf(sock.phone);
    if (i !== -1) {
      phone.splice(i, 1);
      settle(sock.phone.session);
      onChange();
    }
    if (drop(sock.ask)) onChange();
  }

  // Takes a request off the keys, however it ended. The one behind it shows from now on, so it needs
  // its own moment there: a press already on its way was meant for this one.
  function drop(a) {
    const i = asks.indexOf(a);
    if (i === -1) return false;
    const shown = asksOf(a.session)[0] === a;
    asks.splice(i, 1);
    const next = asksOf(a.session)[0];
    if (shown && next) next.shownAt = now();
    settle(a.session);
    return true;
  }

  function start() {
    fs.mkdirSync(dir, { recursive: true });
    try { fs.unlinkSync(file); } catch {} // left by a deck that was killed; only one deck runs at a time
    server = net.createServer(sock => {
      let buf = '';
      sock.setEncoding('utf8');
      sock.on('error', () => {});
      sock.on('close', () => gone(sock));
      sock.on('data', d => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          let m = null;
          try { m = JSON.parse(line); } catch {}
          if (m) message(sock, m);
        }
        if (buf.length > 65536) sock.destroy();
      });
    });
    server.on('error', e => log(`link: ${e.message}`));
    // Only you can use the socket. The mask is the whole deck's, and programs it starts inherit it, so it
    // is back before anything else runs: listen() has made the socket's file when it returns.
    return new Promise(done => {
      const mask = process.umask(0o177);
      try { server.listen(file, () => done()); } finally { process.umask(mask); }
    });
  }

  function stop() {
    if (!server) return;
    server.close();
    for (const s of sessions.values()) s.destroy();
    for (const a of [...asks, ...phone]) a.sock.destroy();
    try { fs.unlinkSync(file); } catch {}
  }

  // Sends one command; `done(ok, message)` once the session has carried it out. Slash commands
  // wait there until the running turn ends, so there is no short limit.
  function send(session, cmd, done = () => {}) {
    const sock = sessions.get(session);
    const id = `c${process.pid}-${++seq}`;
    if (!sock || !say(sock, { id, ...cmd })) { done(false, 'not connected'); return false; }
    waiting.set(id, done);
    return true;
  }

  const asksOf = session => asks.filter(a => a.session === session);
  // Hangs up on the chats' questions that came before they were no longer wanted.
  const check = () => { if (!chats()) for (const a of [...asks]) if (a.chat !== null) a.sock.destroy(); };
  // The question that waits in a chat of the Claude app, if any.
  const questionIn = ({ id, cliSessionId }) => asks.find(a => a.chat !== null && a.questions
    && ((id && a.chat === id) || (cliSessionId && a.session === cliSessionId))) || null;

  const elsewhere = session => phone.find(a => a.session === session) || null;

  // A snapshot in which a session with a request on the phone waits, whatever its state file says:
  // another tool of the same turn writes "working" there when it finishes.
  function withWaiting(snap) {
    const hooks = (snap.hooks || []).map(h => {
      const a = h.linked && h.state === 'working' && elsewhere(h.cliSessionId);
      return a ? { ...h, state: 'input', detail: `Allow ${a.tool}?` } : h;
    });
    return { ...snap, hooks };
  }

  // Answers the request the keys show for this session (its oldest). `shownSince`: when the keys
  // turned to this session. `answers`: for a question, its text -> the chosen label, a list of
  // them, or your own words. `choice`: with allow, the id of one of the request's `choices`.
  // `note`: with deny, your words for Claude.
  function answer(session, behavior, shownSince = 0, answers = null, { choice, note } = {}) {
    const a = asksOf(session)[0];
    if (!a) return 'nothing to answer';
    if (a.questions && behavior === 'allow' && !answers) return 'a question needs an answer';
    if (choice && !(a.choices || []).some(c => c && c.id === choice)) return 'that choice is not offered';
    // Answers were chosen for this very question after it came up, so they need no such moment.
    if (!answers && now() - Math.max(a.at, a.shownAt || 0, shownSince) < SETTLE_MS) return 'the request only just appeared';
    say(a.sock, { behavior, ...(answers && { answers }), ...(choice && { choice }), ...(note && { note }) });
    drop(a);
    onChange();
    return null;
  }

  return {
    start, stop, send, answer, asksOf, questionIn, check, elsewhere, withWaiting, file,
    status: session => (states.get(session) || {}).status || '',
    connected: session => sessions.has(session),
    ids: () => [...sessions.keys()],
    setEffort: (session, level, was) => efforts.set(session, { level, was: was || '' }),
    // A session as the store has it, with the model and effort it really runs with now.
    current(s) {
      const id = s.cliSessionId;
      const e = efforts.get(id);
      if (e && e.was !== (s.effort || '')) efforts.delete(id);
      return { ...s, model: models.get(id) || s.model, effort: efforts.has(id) ? efforts.get(id).level : s.effort };
    },
  };
}

module.exports = { createLink, SETTLE_MS };
