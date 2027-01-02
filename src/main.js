// Vibe Controller: a Claude Code & Codex Desktop control deck on the VSD N1, straight over USB HID.
// No VSD Craft, no plugin host. Run with `npm start`.
//
// The pieces:
//   device.js       opens the pad, writes key images, turns input reports into events
//   protocol.js     the byte layouts (the only file that cares about the wire format)
//   controls.js     the physical pad: keys, round buttons, knob, strip screens
//   layout.js       what each control does and shows (default-layout.json + config.json)
//   virtual-pad/    the pad as a window: its drawing, its page and the deck's side of it
//   locale.js       every text, in the language chosen (lang/), and number and date formats
//   actions.js      everything the deck can do, by name
//   pictures.js     your own pictures on keys, loaded once and watched
//   gestures.js     single, double, triple and long press
//   push-to-talk.js Voice held down: talk while it is down, send on release
//   platform.js     OS paths and fonts (Windows and macOS)
//   providers/      session readers, deep links, models, keystroke maps per app
//   link.js         the line to `claude rc` sessions (the deck-link plugin, plugin/)
//   aim.js          which rc session the action keys drive
//   open-chat.js    which chat the Claude app has on screen
//   target.js       which session the keys act on
//   only-one.js     one deck at a time: the one started last
//   store.js        builds the session list from a provider's snapshot (sticky slots, projects)
//   painter.js      puts the faces on the pad one at a time, so a press never waits for all
//   freeze.js       tells presses that waited while the deck stood still
//   render.js       draws each key face and rasterises it
//   sendkeys.ps1    detects front app, focuses the target app, and sends keystrokes (sendkeys-mac.js on macOS)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFile } = require('node:child_process');

const L = require('./locale');
const { t } = L;
const R = require('./render');
const { createShow } = require('./easter-egg');
const C = require('./controls');
const A = require('./actions');
const Layout = require('./layout');
const { Deck, isPresent } = require('./device');
const { Store, snapshot: takeSnapshot, loadConfig, configError, configStamp, DECK_DIR, STATE_DIR, CONFIG_FILE, readJson } = require('./store');
const { createLayoutWatch } = require('./layout-watch');
const { saveSettings } = require('./config-edit');
const Profiles = require('./profiles');
const { createPictures } = require('./pictures');
const { writeEditorFiles } = require('./editor-files');
const { getProvider, listProviders, matchProvider } = require('./providers');
const { createGestures } = require('./gestures');
const { createLink, SETTLE_MS } = require('./link');
const { readyHelper } = require('./menubar-build');
const { claim, closeWindows } = require('./only-one');
const { createAim } = require('./aim');
const { createQuestionPage } = require('./question-page');
const { createAllowPage } = require('./allow-page');
const { createAskText, createReturn } = require('./ask-text');
const { targetOf, requestOn, placeOf } = require('./target');
const { createArrival } = require('./open-chat');
const { createAssistantPage, offered, OPEN: OPEN_ASSISTANT } = require('./assistant-page');
const { createProjectPage, canGroup } = require('./project-page');
const { createPushToTalk } = require('./push-to-talk');
const { createVirtualPad, page: virtualPadPage } = require('./virtual-pad');
const { createPainter, tintFor } = require('./painter');
const { createFreeze } = require('./freeze');
const { appOf } = require('./sendkeys-mac');
const { createEditor } = require('./virtual-pad/editor');
const { helpOf } = require('./virtual-pad/help');
const { draftFaces } = require('./virtual-pad/draft-faces');

let protocol = null;
try { protocol = require('./protocol'); } catch (e) { protocol = null; }

fs.mkdirSync(DECK_DIR, { recursive: true });
const LOG_FILE = path.join(DECK_DIR, 'deck.log');
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 1024 * 1024) fs.renameSync(LOG_FILE, `${LOG_FILE}.old`);
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch {}
  if (process.env.DECK_VERBOSE) console.log(line);
}
process.on('uncaughtException', e => log(`uncaught: ${e.stack || e}`));
process.on('unhandledRejection', e => log(`unhandled: ${(e && e.stack) || e}`));

// Only one at a time: this one takes over from the deck that runs (only-one.js). Windows let two
// processes open the pad at once, and they then fight over it: doubled key presses and interleaved
// image writes.
if (!claim(path.join(DECK_DIR, 'deck.pid'), { log })) process.exit(0);

// ---------- key sender (one long-lived helper: PowerShell on Windows, Node + osascript on macOS) ----------
let helper = null;
let fgInfo = { proc: '', title: '', path: '' };
function sender() {
  if (helper && !helper.killed && helper.exitCode === null) return helper;
  helper = process.platform === 'darwin'
    ? spawn(process.execPath, [path.join(__dirname, 'sendkeys-mac.js')], { stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'sendkeys.ps1')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  helper.stdout.on('data', d => {
    buf += String(d);
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line.startsWith('done ')) {
        const [, id, result] = line.split(' ');
        const cb = doneCallbacks.get(id);
        doneCallbacks.delete(id);
        openings.delete(id);
        if (cb) cb(result === 'ok');
        continue;
      }
      if (line.startsWith('card ')) {
        const [, id] = line.split(' ');
        const cb = cardReads.get(id);
        cardReads.delete(id);
        try { if (cb) cb(JSON.parse(line.slice(6 + id.length))); } catch (e) { log(`card: ${e.message}`); }
        continue;
      }
      if (line.startsWith('fg ')) {
        try { fgInfo = JSON.parse(line.slice(3)); } catch {}
        checkActiveTarget();
      } else if (line && (!line.startsWith('ok ') || line.startsWith('ok call '))) {
        log(`helper: ${line}`);
      }
    }
  });
  helper.stderr.on('data', d => log(`helper err: ${String(d).trim()}`));
  helper.on('exit', c => {
    log(`helper exit ${c}`);
    for (const cb of doneCallbacks.values()) cb(false);
    doneCallbacks.clear();
    openings.clear();
  });
  return helper;
}
// Commands that carry an id get a "done <id> ok|err" line from the macOS helper once they ran.
const doneCallbacks = new Map();
const cardReads = new Map(); // id of a command that reads the app's card -> callback(what it offers)
let doneSeq = 0;
function onDone(cb, timeoutMs = 60000) {
  const id = `d${++doneSeq}`;
  let fired = false;
  const once = ok => { if (!fired) { fired = true; doneCallbacks.delete(id); cb(ok); } };
  doneCallbacks.set(id, once);
  setTimeout(() => once(false), timeoutMs);
  return id;
}
// What a command that has to wait (virtual-pad/) is meant for: the chat on screen, and for an answer
// the request in it. By the time it can go out you may be in another chat, or at another request.
// `null`: an answer with no telling which request it is for, as in an app that does not say which chat
// is on screen.
const ANSWERS = ['approve', 'reject'];
// What acts on the session with the white border.
const ON_TARGET = [...ANSWERS, 'composer.clear', 'stop', 'ship', 'plan', 'code-review', 'voice.toggle', 'voice.send-slow', 'voice.call', 'voice.hold', 'model.next', 'model.default', 'effort.down', 'effort.up', 'effort.apply'];
function meantFor(answers) {
  const store = active();
  if (answers) return requestOn({ store, arriving: D.arriving(), closed: appClosed(activeProviderId()) });
  return placeOf({ store, target: targetKey(), chat: activeProviderId() === 'claude' ? openChat() : store.focused && store.focused.id });
}
// The links the macOS helper was given and has not opened yet, by the id of the command. It says when
// it has, or it is gone; until then no chat or request on screen is surely the one you mean.
const openings = new Set();
// `anyChat`: it goes out whichever chat is on screen, as one that opens or starts something does.
// `refused()`: it was not sent.
let pressing = null; // the press being carried out: { name, index, meant }
function sendLocal({ anyChat = false, refused = () => {}, ...cmd }) {
  const write = () => {
    if (cmd.op === 'open' && process.platform === 'darwin') {
      cmd.id = cmd.id || `d${++doneSeq}`;
      openings.add(cmd.id);
    }
    try { sender().stdin.write(JSON.stringify(cmd) + '\n'); } catch (e) { openings.delete(cmd.id); log(`send failed: ${e.message}`); }
    virtual.typed(appOf(cmd.target || 'claude'));
  };
  const press = pressing;
  const free = anyChat || cmd.launch || ['fg', 'open', 'focus'].includes(cmd.op);
  const answers = !!press && ANSWERS.includes(press.name);
  const refuse = why => {
    log(`${cmd.op} not sent: ${why}`);
    const cb = doneCallbacks.get(cmd.id);
    if (cb) cb(false);
    refused();
    if (press) setImmediate(showAlert, press.index); // after the press's own green flash
  };
  const wait = virtual.holdsKeys() && cmd.op !== 'fg';
  if (!free && openings.size && !wait) { refuse('a chat is still being opened'); return; }
  if (!wait) { write(); return; }
  const unsure = 'the request on screen is not surely the one it was for';
  let meant = free ? '' : meantFor(answers);
  if (answers) {
    // Nor behind another press: that one may open another chat, or answer this request.
    if (press.meant === undefined) press.meant = virtual.waiting() ? null : meant;
    meant = press.meant;
    if (meant === null) { virtual.giveBack(); refuse(unsure); return; }
  }
  virtual.beforeTyping(() => {
    if (free || (!openings.size && meant !== null && meantFor(answers) === meant)) write();
    else refuse(answers ? unsure : 'another chat or request is on screen');
  }, () => refuse('the virtual pad kept the keyboard'));
}

// ---------- remote PCs & per-provider stores ----------
function request(remote, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, remote.url);
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(u, {
      method, timeout: 2500,
      headers: { 'x-deck-token': remote.token, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) },
    }, res => {
      let out = '';
      res.on('data', d => { out += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} ${out.slice(0, 80)}`));
        try { resolve(JSON.parse(out)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

const stores = new Map(); // `${providerId}:${host}` -> Store
let remotes = {};
function syncRemotes() {
  remotes = loadConfig().remotes || {};
}
syncRemotes();

function getStore(pid, host) {
  const key = `${pid}:${host}`;
  let st = stores.get(key);
  if (st) return st;
  if (host === 'local') {
    st = new Store(log, 'local', pid === 'claude' ? () => link.withWaiting(takeSnapshot(loadConfig(), pid)) : null, pid);
  } else {
    const urlPath = pid === 'claude' ? '/snapshot' : `/snapshot?provider=${encodeURIComponent(pid)}`;
    st = new Store(log, host, () => {
      const r = remotes[host];
      return r ? request(r, 'GET', urlPath) : Promise.reject(new Error('remote removed'));
    }, pid);
  }
  st.reach = () => Layout.reachWith(Layout.forApp(layoutWatch.current(), pid), !!assistantOf(pid, host));
  st.canGroup = () => canGroup(Layout.forApp(layoutWatch.current(), pid).controls);
  stores.set(key, st);
  return st;
}

// Target selection:
// - `mode` is 'auto' (follow front app + RDP), a provider id ('claude', 'codex', 'antigravity')
//   to lock that local app, or a remote host name (lock that remote PC, following front app).
// - When none of the supported apps is in front, `lastProvider` stays sticky on the last one used.
let mode = 'auto';
let lastProvider = 'claude';

const providerIds = () => listProviders().map(p => p.id);

// Holding Page cycles through the apps. config.json "pageCycle": "all" (the default) offers every
// supported app; "running" offers only the ones that are open. macOS: the app watcher reports
// launches and quits as they happen. Windows: checked once a minute, only while "running" is set.
const APP_NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
const APP_IDS = { claude: 'com.anthropic.claudefordesktop', codex: 'com.openai.codex' }; // macOS
let runningApps = null; // Set of app ids, or null while unknown (then every app is offered)
function setRunningApps({ names = [], bundles = [] }) {
  const next = new Set(Object.keys(APP_NAMES).filter(id => bundles.includes(APP_IDS[id]) || names.includes(APP_NAMES[id])));
  const was = runningApps ? [...runningApps].join(',') : null;
  runningApps = next;
  if ([...next].join(',') !== was) log(`running apps: ${[...next].join(', ') || 'none'}`);
}
// Windows: the same tests as sendkeys.ps1. Claude Desktop runs from its AnthropicClaude folder;
// Codex runs as ChatGPT.exe from its OpenAI.Codex package (or as Codex.exe).
const WIN_RUNNING_PS = "Get-Process -Name claude,antigravity,ChatGPT,Codex -ErrorAction SilentlyContinue | ForEach-Object { $_.ProcessName + '|' + $_.Path }";
function refreshRunningAppsWindows() {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_RUNNING_PS], { windowsHide: true, maxBuffer: 8 << 20 }, (err, out) => {
    if (err) { runningApps = null; return; }
    const found = new Set();
    for (const line of String(out).split(/\r?\n/)) {
      const [name = '', exe = ''] = line.trim().split('|');
      const n = name.toLowerCase();
      // claude.exe also names the Claude Code CLI; only the desktop app's install counts.
      if (n === 'claude' && /AnthropicClaude/i.test(exe)) found.add('claude');
      else if (n === 'antigravity') found.add('antigravity');
      else if (n === 'codex' || /OpenAI\.Codex/i.test(exe)) found.add('codex');
    }
    runningApps = found;
  });
}
// Any `claude rc` session on the deck, drivable or not: they run without the Claude app.
const rcSessions = () => [...getStore('claude', 'local').all.values()].some(s => s.linked);
const cycleRunningOnly = () => String(loadConfig().pageCycle || 'all').toLowerCase() === 'running';
const cycleProviderIds = () => providerIds().filter(id => (id === 'claude' && rcSessions()) || !cycleRunningOnly() || !runningApps || !(id in APP_NAMES) || runningApps.has(id));
if (process.platform !== 'darwin') {
  if (cycleRunningOnly()) refreshRunningAppsWindows();
  setInterval(() => { if (cycleRunningOnly()) refreshRunningAppsWindows(); }, 60 * 1000);
}
const isProviderMode = m => providerIds().includes(m);

function remoteFor(title) {
  const host = String(title || '').split(' - ')[0].trim().toLowerCase();
  return Object.keys(remotes).find(h => h.toLowerCase() === host) || null;
}

function activeProviderId() {
  if (isProviderMode(mode)) return mode;
  return lastProvider;
}

function activeHost() {
  if (isProviderMode(mode)) return 'local';
  if (mode !== 'auto') return remotes[mode] ? mode : 'local';
  if (/^(mstsc|msrdc)$/i.test(fgInfo.proc || '')) return remoteFor(fgInfo.title) || 'local';
  return 'local';
}

const activeProvider = () => getProvider(activeProviderId());
const active = () => getStore(activeProviderId(), activeHost());
const appKey = () => `${activeProviderId()}:${activeHost()}`;
const targetKey = () => { const s = aimed(); return appKey() + (s ? `#${s.key}` : ''); };

// ---------- `claude rc` sessions ----------
// They run with no window here, so nothing can be typed into them: the keys reach the one they
// are aimed at (aim.js) over the link (link.js).
// config.json can keep the questions of the Claude app's own chats off the pad.
const chatQuestions = () => loadConfig().desktopQuestions !== false;
const link = createLink({ dir: DECK_DIR, log, chats: chatQuestions, onChange: () => { checkActiveTarget(); refreshAndDraw(); } });
const aim = createAim({
  ids: () => link.ids(),
  visible: key => getStore('claude', 'local').all.has(key),
  alone: () => appClosed('claude', 'local'),
});
const arrival = createArrival(); // the desktop chat the pad last opened
// The rc session the action keys drive now, with what was set from here on top, or null.
function aimed() {
  if (activeProviderId() !== 'claude' || activeHost() !== 'local') return null;
  const id = aim.current();
  const s = id && getStore('claude', 'local').all.get(`rc_${id}`);
  return s ? link.current(s) : null;
}
const aimedAsk = () => { const s = aimed(); return (s && link.asksOf(s.cliSessionId)[0]) || null; };
const chatQuestion = chat => (chatQuestions() ? link.questionIn(chat) : null);
// The question the keys can answer: of that session, or of the chat on screen in the Claude app.
function questionHere() {
  const s = aimed();
  if (s) return { ask: aimedAsk(), title: s.title };
  if (activeProviderId() !== 'claude' || activeHost() !== 'local') return {};
  const { focused, all } = active();
  const chat = focused && all.get(focused.id);
  // Only if the app says that chat is open, now, and the pad is not on its way to another.
  if (!chat || chat.onScreen !== true || D.arriving() || !activeProvider().openChatSure()) return {};
  return { ask: chatQuestion(focused), title: chat.title };
}
// The answer to that question: null once sent, or why it was not.
function answerQuestion(ask, behavior, answers) {
  const why = link.asksOf(ask.session)[0] !== ask ? 'the question is gone'
    : ask.chat !== null && !getProvider('claude').openChatCertain() ? 'the app\'s log does not say for sure which chat is open'
    : link.answer(ask.session, behavior, Math.max(aim.since(), questionSince), answers);
  log(`link: question ${behavior === 'allow' ? 'answered' : 'skipped'} on ${ask.chat || `rc_${ask.session}`}${why ? `: not sent, ${why}` : ''}`);
  return why;
}
// The same for a permission request, with one of its other choices or a note (allow-page.js).
function answerRequest(ask, behavior, { choice, note } = {}, index) {
  if (ask.app) return answerCard(ask, behavior, choice, index);
  const why = link.asksOf(ask.session)[0] === ask ? link.answer(ask.session, behavior, aim.since(), null, { choice, note }) : 'the request is gone';
  log(`link: ${behavior}${choice ? ` (${choice})` : ''}${note ? ' with a note' : ''} on rc_${ask.session}${why ? `: not sent, ${why}` : ''}`);
  return why;
}
// A permission card open in the chat on screen in the Claude app, as a request for the same page. The
// deck knows that it is there; what it offers is read off the card when Approve is held (app-card.js).
let appCard = null;
function appAsk() {
  const chat = process.platform === 'darwin' && !aimed() && activeProviderId() === 'claude' && activeHost() === 'local'
    && D.assistantWaiting() === undefined && !D.arriving() && !appClosed('claude', 'local') && active().all.get((active().focused || {}).id);
  // Only a chat the app says is on screen: its buttons are pressed where nothing else tells whose they are.
  const asks = chat && chat.card && chat.onScreen === true ? openRequests(chat.hostId) : null;
  if (!asks) { appCard = null; return null; }
  const key = JSON.stringify(asks);
  if (!appCard || appCard.id !== chat.hostId || appCard.key !== key) {
    appCard = { app: true, id: chat.hostId, key, title: chat.title, tool: asks[0].tool || 'Claude', label: '', summary: '', choices: [] };
  }
  return appCard;
}
// The requests open in a chat, as the hook keeps them: each with when it came, so the same command asked
// again is another one. Null when they cannot be told apart, or one is a plan, which has its own buttons.
const requestFile = id => path.join(STATE_DIR, `${id}.json`);
function openRequests(id) {
  const { asks } = (id && readJson(requestFile(id))) || {};
  if (!Array.isArray(asks) || !asks.length || asks.some(a => a.tool === 'ExitPlanMode')) return null;
  return new Set(asks.map(a => `${a.tool} ${a.call}`)).size === asks.length ? asks : null;
}
// Sends one command about that card. done(ok, found): `found` is what a reading gave. The helper needs a
// moment to get to the buttons, so it gets what it takes to see that the chat and the request are still
// the same: how far the app's log was read when the deck last made sure of the chat, and the hook's list.
const CARD_MS = 6000;
let atCard = 0; // how many are under way: the app keeps the keyboard, as its menu could close without it
function cardCommand(ask, cmd, done) {
  const claude = getProvider('claude');
  const here = openChat() === ask.id && claude.openChatCertain();
  const read = claude.openChatWhere();
  if (!here || !read) { log('card: the chat is not on screen any more'); done(false, null); return; }
  let found = null;
  atCard++;
  const id = onDone(ok => { atCard--; cardReads.delete(id); done(ok, found); }, 30000);
  if (cmd.do === 'read') cardReads.set(id, r => { found = r; });
  runAction([{
    op: 'card', ...cmd, chat: ask.id, log: read, request: { file: requestFile(ask.id), asks: ask.key }, until: Date.now() + CARD_MS, id,
  }], 'claude', 'local');
}
function readCard(ask) {
  cardCommand(ask, { do: 'read' }, (ok, found) => {
    if (!found || found.error) log(`card: not read, ${(found && found.error) || (ok ? 'no answer' : 'the helper failed')}`);
    allowPage.fill(ask, found || { error: 'not read' });
    draw();
  });
}
// The requests a note was opened for from the pad, by chat. Its field takes the shortcuts of Approve
// and Reject, and Approve's sends what is in it, as a rejection. So as long as one of them waits, a tap
// presses the card's own button. Nothing tells when you close the field.
const noted = new Map();
function tapOnCard(name, i) {
  if (!noted.size || aimed() || D.assistantWaiting() !== undefined || !['approve', 'reject'].includes(name) || activeProviderId() !== 'claude') return false;
  const chat = active().all.get((active().focused || {}).id);
  const was = chat && chat.card && noted.get(chat.hostId);
  if (!was) return false;
  const asks = openRequests(chat.hostId);
  if (asks && !asks.some(a => was.includes(JSON.stringify(a)))) { noted.delete(chat.hostId); return false; }
  const ask = appAsk();
  if (!ask) { log(`${name}: not sent, a note may be open on the card`); showAlert(i); return true; }
  cardCommand(ask, { do: 'tap', choice: name === 'approve' ? 'once' : 'deny' }, ok => { log(`card: ${name} ${ok ? 'pressed' : 'not pressed, its note may be open'}`); (ok ? showOk : showAlert)(i); });
  return true;
}
function cardNote(ask, k) {
  noted.set(ask.id, [...new Set([...(noted.get(ask.id) || []), ...JSON.parse(ask.key).map(a => JSON.stringify(a))])]);
  cardCommand(ask, { do: 'note', label: allowPage.isOpen() ? ask.label : '' }, ok => { log(`card: note ${ok ? 'opened' : 'not opened'}`); if (ok) virtual.stayInApp(); else showAlert(k.index); });
}
// Every answer names the request and the very option it is for, so the card must have been read.
function answerCard(ask, behavior, picked, i) {
  if (appAsk() !== ask || openChat() !== ask.id) return 'the card is gone';
  if (!ask.label) return 'the card was not read';
  const choice = behavior === 'allow' ? picked || 'once' : 'deny';
  const option = ask.choices.find(c => c.id === choice);
  cardCommand(ask, { do: 'pick', label: ask.label, choice, name: option && option.name }, ok => { log(`card: ${choice} ${ok ? 'pressed' : 'failed'}`); if (!ok) showAlert(i); });
  return null;
}
function answerAsk(s, behavior, i) {
  const why = link.answer(s.cliSessionId, behavior, aim.since());
  log(`link: ${behavior} on ${s.key}${why ? `: not sent, ${why}` : ''}`);
  if (why) showAlert(i); else showOk(i);
}
// `then(ok)`: once the session has carried the command out. The key flashes then, not before.
function tellSession(s, cmd, i, then = () => {}) {
  link.send(s.cliSessionId, cmd, (ok, message) => {
    log(`link: ${cmd.op}${cmd.name ? ` /${cmd.name}` : ''} on ${s.key}: ${ok ? 'done' : `failed, ${message}`}`);
    then(ok);
    if (i !== undefined) { if (ok) showOk(i); else showAlert(i); }
    refreshAndDraw();
  });
}

function exec(cmd, pid = activeProviderId(), host = activeHost()) {
  const payload = { ...cmd, target: pid };
  if (host === 'local') return sendLocal(payload);
  const r = remotes[host];
  if (!r) return;
  const { anyChat, ...there } = payload;
  request(r, 'POST', '/cmd', there).catch(e => log(`remote ${host} cmd failed: ${e.message}`));
}

// The pad asked the Claude app for an rc session it has no line to, and the app does not show it: what
// is typed now would reach the chat that was open before.
const unsure = () => !aimed() && activeProviderId() === 'claude' && activeHost() === 'local' && arrival.unsure(openChat());

function runAction(cmds, pid = activeProviderId(), host = activeHost()) {
  if (pid === 'claude' && host === 'local' && unsure()) {
    if (cmds.some(c => c.op === 'open')) arrival.chosen(); // it goes elsewhere, such as to a new session
    else { log('not sent: the app does not show the chosen session yet'); return; }
  }
  for (const c of cmds) exec(c, pid, host);
}

const openUrl = (url, pid = activeProviderId(), host = activeHost()) => exec({ op: 'open', url }, pid, host);

// ---------- deck state ----------
let deck = null;
// The pad's window (virtual-pad/). It shows what the pad shows, and works without one.
const virtual = createVirtualPad({
  send: m => (menubar ? menubar.stdin.write(`pad ${JSON.stringify(m)}\n`) : true),
  texts: () => L.padTexts(),
  fresh: async () => { followChat(); await active().refresh(); },
  finished: then => { try { sender().stdin.write(`${JSON.stringify({ op: 'after', id: onDone(then) })}\n`); } catch (e) { log(`send failed: ${e.message}`); then(false); } },
  keep: () => opening.size > 0 || atCard > 0 || Object.keys(listeningByProvider).some(pid => dictating(pid, 'local')),
  log,
});
// Its edit mode. Until it is saved, only that window shows the draft.
const editor = createEditor({
  file: CONFIG_FILE, log,
  send: m => { if ('on' in m) virtual.setEditing(m.on); virtual.send(m); if (m.on === false) draw(); },
  faces: draft => {
    pictures.use([...usedPictures(), ...Object.values(draft.controls)]);
    return draftFaces(draft, { face: faceFor, session: i => active().slot(i), widgets: stripData() });
  },
  // The draft's pictures stay until the layout that has them is in force.
  saved: () => { layoutWatch.check('edited on the virtual pad'); usePictures(); },
});
virtual.on('edit', m => editor.receive(m));
virtual.on('closed', () => { editor.closed(); help = null; });
// What its "?" shows, while it is open: told again when a button does something else.
let help = null; // what it was told last, as JSON
virtual.on('help', on => { help = on ? '' : null; tellHelp(); });
function tellHelp() {
  if (help === null) return;
  const now = helpOf(bind);
  if (JSON.stringify(now) === help) return;
  help = JSON.stringify(now);
  virtual.send({ op: 'help', ...now });
}
const drawing = () => !!deck || virtual.isOpen();
let page = 0;
let tick = 0;
const painter = createPainter({
  encode: (target, svg) => (typeof target === 'number' ? protocol.encodeImage(svg) : protocol.encodeImage(svg, protocol.stripPx)),
  send: (target, image) => {
    if (!deck) return null;
    if (typeof target === 'number') return deck.setKeyImage(target, image);
    return deck.setStripImage(Number(target.slice('strip:'.length)), image);
  },
  log: m => log(m),
});
const flash = new Map();     // key index -> { kind: 'ok'|'alert'|'new'|'newer', until }

let effortPick = null;
let effortPickAt = 0;
let effortTimer = null;

// The real model comes from the open session's own record, the same place as effort.
let modelPick = null;   // what we just asked for, until the record catches up
let modelPickAt = 0;
const listeningByProvider = {}; // dictation state per app
const opening = new Set();        // apps Voice is opening, until dictation has started
const sendingUntil = {};          // per app and host: until the Enter that sends a dictated message is due
const sendsPending = {};          // per app and host (macOS helper): Enters not yet reported
let effortDeferred = null;        // the target a knob pick is waiting on, until dictation finishes
const dictating = (pid, host = activeHost()) => !!listeningByProvider[pid]
  || (sendsPending[`${pid}@${host}`] || 0) > 0 || Date.now() < (sendingUntil[`${pid}@${host}`] || 0);

const isListening = () => !!listeningByProvider[activeProviderId()];
const focusedNow = () => aimed() || active().focused;
const sessionModel = () => (focusedNow() && focusedNow().model) || '';

function shownModel() {
  const prov = activeProvider();
  if (picksHeld(prov)) return (picks[prov.id] || {}).model || sessionModel();
  const cur = sessionModel();
  // Our own pick wins briefly so the key reacts the instant you press it.
  if (modelPick) {
    const caughtUp = cur && (
      cur.toLowerCase() === modelPick.toLowerCase()
      || (prov.id === 'claude' && prov.modelFamily(cur) === modelPick)
    );
    if (caughtUp || Date.now() - modelPickAt > 8000) modelPick = null;
    else return modelPick;
  }
  return cur;
}

// The effort the deck last sent, until the session's own record catches up (it takes a second or
// two). Without it the knob would step from the stale recorded value: medium sent, record still
// high, one step up lands on xhigh.
let effortSent = null; // { target, level, at }
const effortTarget = () => `${targetKey()}/${(!aimed() && active().focused && active().focused.id) || ''}`;
function currentEffort() {
  const prov = activeProvider();
  if (picksHeld(prov) && (picks[prov.id] || {}).effort) return picks[prov.id].effort;
  const recorded = focusedNow() && focusedNow().effort;
  if (effortSent && effortSent.target === effortTarget()) {
    if (recorded === effortSent.level || Date.now() - effortSent.at > 10000) effortSent = null;
    else return effortSent.level;
  }
  return recorded || prov.defaultEffort || 'high';
}

// Apps with stepEffort take relative steps, so the deck only has to know the level to show it. It
// does when the app says which thread is open; otherwise the strip shows the steps alone.
let effortDelta = 0;
const effortSteps = prov => !!prov.actions.stepEffort && !picksHeld(prov);
function effortView(prov = activeProvider()) {
  const efforts = prov.effortsFor(picksHeld(prov) ? shownModel() : sessionModel());
  if (!effortSteps(prov)) return { level: effortPick || currentEffort(), pending: !!effortPick, efforts };
  const open = active().focused;
  // Without a recorded level currentEffort() is only a default, so it must not be shown as real.
  const cur = open && open.focused && open.effort ? efforts.indexOf(currentEffort()) : -1;
  const level = cur !== -1
    ? efforts[Math.max(0, Math.min(efforts.length - 1, cur + effortDelta))]
    : effortDelta ? `${effortDelta > 0 ? '+' : '-'}${Math.abs(effortDelta)}` : '+/-';
  return { level, cur, known: cur !== -1, pending: effortDelta !== 0, efforts };
}

function sourceInfo() {
  const host = activeHost();
  const prov = activeProvider();
  const st = active();
  return {
    label: host === 'local' ? t('page.thisPc') : host,
    remote: host !== 'local',
    forced: mode !== 'auto' && !isProviderMode(mode),
    online: st.online,
    providerLabel: prov.label,
    providerAccent: prov.accent,
    providerForced: isProviderMode(mode),
  };
}

// ---------- drawing ----------
// The layout in force (layout-watch.js), and one control's binding in it.
const layoutWatch = createLayoutWatch({
  file: CONFIG_FILE, loadConfig, configError, resolve: Layout.resolve, stamp: configStamp, log,
  repaint: () => {
    dropTaps(undefined, true); // they were for what the controls did in the layout that is gone
    if (page >= layout().pages) page = 0;
    usePictures();
    updateAssistant();
    updateProject();
    draw(); // what changed: drawing every key again takes longer than a press may wait
  },
  onConfig: cfg => {
    const { changed, problems } = L.apply(cfg);
    for (const p of problems) log(p);
    if (changed) localeChanged();
    if (JSON.stringify([Profiles.menu(cfg), onTop(cfg)]) !== menuShown) tellMenubar();
  },
  onError: (e, unreadable) => { layoutError = e && { text: e, unreadable }; tellMenubar(); },
});
let menubar = null;     // the menu bar helper's process (startMenubar)
const onTop = cfg => cfg.virtualPadOnTop !== false; // the virtual pad's window, over the others
let menuShown = ''; // what the helper's menu has of config.json, as JSON
let layoutError = null; // { text, unreadable }: why the default layout stands in for the one in config.json
const pictures = createPictures({ dir: DECK_DIR, log, changed: () => draw() });
const layout = () => Layout.forApp(layoutWatch.current(), activeProviderId());
// The assistant of an app on a PC, if it has one (assistant-page.js). It has a key on the first page
// (layout.js), which is an ordinary session key everywhere else.
const assistantOf = (pid, host) => (host === 'local' ? offered(getProvider(pid).assistant, loadConfig()) : null);
const assistantHere = () => assistantOf(activeProviderId(), activeHost());
const controls = () => Layout.controlsOn(layout(), page, !!assistantHere());
// The pictures of every app's layout, so switching apps never waits for a file.
function usePictures(how) {
  pictures.use(usedPictures(), how);
}
function usedPictures() {
  const all = layoutWatch.current();
  return [all, ...Object.values(all.apps)].flatMap(l => Object.values(l.controls));
}
// The page of the assistant's subthreads lies over the session keys while it is open (assistant-page.js).
const assistantPage = createAssistantPage({ changed: () => dropTaps(id => !assistantPage.changes(id, controls()[id] || {})) });
// A Claude project's sessions lie over them while you are inside it (project-page.js). Never both.
const projectPage = createProjectPage({ changed: () => dropTaps(id => !projectPage.changes(id, controls()[id] || {})) });
const updateProject = () => projectPage.update(active(), Layout.controlsOn(layout(), 0, !!assistantHere()));
// A question with choices lies over both: Answer and Skip, then the page of choices (question-page.js).
const questionPage = createQuestionPage({
  base: id => assistantPage.bind(id, projectPage.bind(id, controls()[id] || {})),
  controls: () => controls(),
  canType: () => process.platform === 'darwin',
  changed: same => dropTaps(same),
});
// Approve held on a permission request: its choices; Reject held: a note (allow-page.js). A request is a question or
// not, so only one of the two pages is ever in play.
const allowPage = createAllowPage({
  base: id => questionPage.bind(id),
  controls: () => controls(),
  canType: () => process.platform === 'darwin',
  changed: same => dropTaps(same),
});
const bind = id => allowPage.bind(id);
let questionShown = null;
let questionSince = 0; // when the keys turned to it
function updateQuestion() {
  link.check();
  const { ask = null, title } = questionHere();
  if (ask !== questionShown) { questionShown = ask; questionSince = Date.now(); }
  questionPage.update(ask, { title });
  // A request of the `claude rc` session the keys drive, or the card of the chat on screen in the app.
  const request = aimedAsk() || appAsk();
  allowPage.update(request, { title: title || (request && request.title) });
}
// The window for "Other", and for a note. It comes to the front, and closing it brings the app from before back: that
// is not you going to that app (see watchFrontmost).
const askText = createAskText({ spawn: (...a) => spawn(...a), log });
const appReturn = createReturn({ isApp: info => matchProvider(info) === 'claude' });
function typeAnswer(opts, done) {
  const over = () => appReturn.closed();
  const shut = askText(opts, text => { over(); done(text); });
  appReturn.opened(shut.pid);
  return () => { over(); shut(); };
}
function updateAssistant() {
  // The assistant's key is its own to the page whatever page of sessions is on screen, so Back is there.
  const assistant = assistantHere();
  assistantPage.update(assistant, loadConfig(), Layout.controlsOn(layout(), 0, !!assistant));
}
const slotsPerPage = () => layout().slotsPerPage;
// The pages worth turning to: up to the last one holding a session, and always the second when the
// layout has one, so the Page key is never dead. Empty pages after that are skipped.
function pagesInUse() {
  const last = active().slots.reduce((max, key, i) => (key ? i : max), -1);
  return slotsPerPage() ? Math.max(1, Math.ceil((last + 1) / slotsPerPage())) : 1;
}
const pageCount = () => Math.min(layout().pages, Math.max(2, pagesInUse()));
// The session a slot face shows, on the page shown.
// Inside a project the key names its session instead of a position.
const slotFor = b => (b.face !== 'slot' ? null : 'thread' in b ? projectPage.session(b.thread) : active().slot(b.slot - 1 + page * slotsPerPage()));

// The request that Approve and Reject answer now: a number for that of an rc session, and for the card open
// in the app its chat and when it was asked. 0 for none that is certain.
const askNumbers = new WeakMap();
let lastAsk = 0;
function askNumber() {
  if (!aimed()) return meantFor(true) || 0;
  const a = aimedAsk();
  if (a && !askNumbers.has(a)) askNumbers.set(a, ++lastAsk);
  return a ? askNumbers.get(a) : 0;
}
// What a press on a key with this binding is for: the binding, the session it lists and the request it answers.
const askOn = b => ([...C.GESTURES, ...C.TURNS].some(g => ANSWERS.includes(b[g])) ? askNumber() : 0);
const purpose = b => JSON.stringify([b, (slotFor(b) || {}).key, askOn(b)]);

// The session the keys act on, whose key gets the white border. Worked out once per redraw.
let target = null;
function updateTarget() {
  // On the assistant's own page Approve and Reject answer its subthreads, not the chat on screen.
  target = D.assistantWaiting() !== undefined ? null
    : targetOf({ aimed: aimed(), store: active(), arriving: D.arriving(), closed: appClosed() });
}
// The session the keys act on as of this moment, and not of the last redraw.
function targetNow() { updateTarget(); return target ? target.key : null; }
// Whether the pad still has the border on another session: the press is for that one. Also while it is not
// known yet which one comes next.
function marksAnother() {
  const now = targetNow();
  return C.KEYS.some(k => { const on = painter.standsFor(k.index); return !!on && !!on.marks && on.marks !== now; });
}

// A key's face with its own picture, symbol or name on it, where the layout gives it one. A
// picture that cannot be read leaves the face as it was.
function faceFor(b) {
  // A key that answers an rc session's request shows that request, whatever it shows otherwise.
  const ask = ['approve', 'reject'].includes(b.single) && aimedAsk();
  if (ask) {
    return R.askFace(b.single, {
      title: aimed().title, tool: ask.tool, text: ask.summary, more: link.asksOf(ask.session).length - 1,
      tap: b.single === 'approve' ? allowPage.tap() : null,
    });
  }
  if (b.face === 'question.page') return R.pageFace(questionPage.page(), questionPage.pages(), 0, sourceInfo(), questionPage.perPage());
  if (b.face === 'allow.page') return R.pageFace(0, 1, 0, sourceInfo(), slotsPerPage());
  const over = R.questionFace(b, questionPage.show(b)) || R.allowFace(b, allowPage.show(b))
    || (b.face === 'focus.next' ? R.commandFace('page', t('page.of', { page: projectPage.page() + 1, pages: projectPage.pages() })) : R.assistantPageFace(b, assistantPage, tick));
  if (over) return over;
  const image = pictures.get('image', b.image);
  if (Layout.LIVE_FACES.includes(b.face)) {
    const svg = liveFace(b);
    return svg && image ? R.behindFace(svg, image) : svg;
  }
  const label = b.label ?? R.faceName(b.face);
  // Approve and Reject glow while the key's own single press can act.
  const inactive = unavailable(b.single);
  if (image) return R.pictureFace(image, label, { name: b.face, inactive });
  const symbol = pictures.get('icon', b.icon);
  if (b.face === 'blank' && !symbol && !label) return R.frame('');
  const svg = R.commandFace(b.face, label, { inactive, symbol });
  return b.single === 'approve' && b.face === 'approve' ? R.tapBadge(svg, allowPage.tap()) : svg;
}

function liveFace(b) {
  const st = active();
  const prov = activeProvider();
  const host = activeHost();
  switch (b.face) {
    case 'slot': {
      if (!st.online) return R.offlineFace(host);
      const s = slotFor(b);
      const on = aimed();
      if (!s || !s.linked) return R.slotFace(s && { ...s, questions: ((chatQuestion({ id: s.hostId, cliSessionId: s.cliSessionId }) || {}).questions || []).length }, tick);
      return R.slotFace({ ...s, aimed: !!on && s.key === on.key, connected: link.connected(s.cliSessionId), questions: ((link.asksOf(s.cliSessionId)[0] || {}).questions || []).length }, tick);
    }
    case 'model': return R.modelFace(shownModel(), picksHeld(prov) ? heldLabel(prov) : !!modelPick, prov);
    case 'effort': { const e = effortView(prov); return R.effortFace(e.level, e.pending, tick, e.efforts, layout().effortColors); }
    case 'next': {
      const list = A.needsYou(D);
      return R.nextFace(list.length, list.some(s => s.state === 'error'));
    }
    case 'assistant': return R.assistantFace(assistantPage.summary());
    case 'page': return assistantPage.isOpen()
      ? R.pageFace(assistantPage.page(), assistantPage.pages(), 0, sourceInfo(), assistantPage.perPage())
      : projectPage.isOpen()
        ? R.pageFace(projectPage.page(), projectPage.pages(), 0, sourceInfo(), projectPage.perPage())
        : R.pageFace(page, pagesShown(), st.overflow, sourceInfo(), slotsPerPage());
    case 'project': {
      const name = st.projectName();
      const i = name ? st.projects.findIndex(p => p.name.toLowerCase() === name.toLowerCase()) : -1;
      const here = st.needsMe(true).length;
      const elsewhere = st.needsMe(false).length;
      if (assistantPage.isPlace()) {
        const s = assistantPage.summary();
        return R.projectFace(s.name, 0, 0, s.waiting + s.failed, here + elsewhere, t('project.assistant'));
      }
      if (projectPage.isPlace()) {
        const inside = projectPage.needs().length;
        return R.projectFace(projectPage.name(), 0, 0, inside, here + elsewhere - inside, t('project.inside'));
      }
      const threads = assistantPage.needs().length;
      return R.projectFace(name, Math.max(0, i), st.projects.length, here + (name ? 0 : threads), elsewhere + (name ? threads : 0));
    }
    default: return null;
  }
}
// "Page 2 of 3": the pages holding sessions, and the one on screen even if it is empty.
const pagesShown = () => Math.max(pagesInUse(), page ? page + 1 : 1);

// Keys that can do nothing right now are drawn under a black veil, so you can see at a glance what
// will act. config.json "dimUnavailable" sets the veil's opacity; 0 turns it off. Most presses still
// go through (actions.js says which do not): state can lag a moment, and hold
// actions (Reject held clears the message box) work regardless. Decided on every redraw from the
// session state the deck already keeps, so this adds no polling of its own.
const DIM = 0.6;
function dimLevel() {
  const v = Number(loadConfig().dimUnavailable ?? DIM);
  return Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : DIM;
}
// Whether an action can do nothing right now (actions.js decides, from the session state).
const unavailable = name => !!name && !A.available(D, name);
function dimIfUnavailable(svg, action) {
  const level = dimLevel();
  if (!level || !unavailable(action)) return svg;
  return svg.replace(/<\/svg>$/, `<rect width="100%" height="100%" fill="#000" opacity="${level}"/></svg>`);
}

// A pressed key gets a brief tint so you can see the deck registered it.
function flashOverlay(svg, kind) {
  const c = { alert: R.COLORS.error, new: R.COLORS.input, newer: R.COLORS.working }[kind] || R.COLORS.done;
  return svg.replace(/<\/svg>$/, `<rect width="100%" height="100%" fill="${c}" opacity="0.28"/></svg>`);
}

// What the strip widgets show, gathered once per redraw.
function stripData() {
  const st = active();
  const prov = activeProvider();
  const held = picksHeld(prov);
  const effort = effortView(prov);
  const waiting = assistantPage.isPlace() ? assistantPage.waiting() : A.needsYou(D);
  const model = shownModel();
  // The page lying over the session keys, if any.
  const over = [assistantPage, projectPage].find(p => p.isOpen());
  return {
    tick,
    question: questionPage.strip() || allowPage.strip(),
    providerAccent: prov.accent,
    providerLabel: prov.label,
    level: effort.level,
    pending: effort.pending || held,
    efforts: effort.efforts,
    effortColors: layout().effortColors,
    listening: isListening(),
    opening: opening.has(prov.id),
    working: [...st.all.values()].filter(s => s.state === 'working').length,
    model: model ? (prov.modelLabel || R.modelLabel)(model) : '',
    modelPending: held || !!modelPick,
    waiting: waiting.length,
    waitingError: waiting.some(s => s.state === 'error'),
    waitingTitle: waiting.length ? waiting[0].title : '',
    project: assistantPage.isPlace() ? assistantPage.summary().name : projectPage.isPlace() ? projectPage.name() : st.projectName(),
    page: over ? over.page() : page,
    pages: over ? over.pages() : pagesShown(),
    overflow: projectPage.isOpen() ? 0 : st.overflow,
    pageOverflow: over ? 0 : st.overflow,
    // The sessions on the keys, in key order over all pages, up to the last one.
    sessions: projectPage.isOpen() ? projectPage.states() : st.slots.slice(0, Math.max(slotsPerPage(), pagesInUse() * slotsPerPage())).map((_, i) => (st.slot(i) || {}).state || null),
  };
}

// ---------- hold mark ----------
// Keys with a hold carry a faint bar on the right; it lights while a press has become a hold,
// and fades again once the press passes the cancel time, where releasing does nothing.
const holdLit = new Set();        // presses that are holds now: "pad:control id", for each pad
const holdTimers = new Map();     // the same -> [lightTimer, cancelTimer]
function holdColor(face, slot) {
  // A project's key has no hold.
  if (face === 'slot') return slot && !slot.group ? R.COLORS[slot.state] || R.HOLD_GREY : null;
  return R.KEY_BORDERS[face] || R.HOLD_GREY;
}
// `mark`: false on all but the last screen of a wide strip widget, which goes amber as a whole.
function withHoldMark(svg, id, face, slot, bright = false, mark = true) {
  if (!hasHold(id)) return svg;
  const color = holdColor(face, slot);
  if (!color) return svg;
  const armed = INPUTS.some(name => holdLit.has(`${name}:${id}`));
  // Armed: the whole key goes amber until release (then the usual green flash) or cancel.
  if (armed) svg = svg.replace(/<\/svg>$/, `<rect width="100%" height="100%" fill="${R.COLORS.input}" opacity="0.32"/></svg>`);
  if (!mark) return svg;
  // A greyed-out key whose hold works shows its mark above the veil at the session slots' level.
  const rest = slot || bright ? R.HOLD_REST.slot : R.HOLD_REST.key;
  return R.holdMark(svg, color, armed, rest);
}
// A key whose single press can do nothing now but whose hold still can (Reject: held, it clears
// the message box even with nothing waiting): the key dims, but its hold mark is drawn on top, bright.
const holdWorksGreyed = b => !!b.long && unavailable(b.single) && !unavailable(b.long);
function holdStart(name, id) {
  if (!hasHold(id)) return;
  holdEnd(name, id);
  const press = `${name}:${id}`;
  holdTimers.set(press, [
    setTimeout(() => { holdLit.add(press); draw(); }, C.HOLD_MS),
    setTimeout(() => { holdLit.delete(press); draw(); }, holdCancelMs()),
  ]);
}
function holdEnd(name, id) {
  const press = `${name}:${id}`;
  for (const t of holdTimers.get(press) || []) clearTimeout(t);
  holdTimers.delete(press);
  if (holdLit.delete(press)) draw();
}

// Which gesture of a control does what a strip widget names, or null: then the widget has nothing
// to do with that control. It is what the widget's greying follows.
function namedBy(b, face) {
  return [...C.GESTURES, ...C.TURNS].find(g => b[g] && A.action(b[g])?.face === face) || null;
}

// What is on the pad at `at`, a key or "strip:0", may still stand for another request than `ask`. Then the key,
// or the control under that screen, gets a tint for a moment, also if the two look the same. Returns the color
// that `index` has now, as in `flash`; `svg`: the picture without it. Until the pad has that picture, a press does nothing (unseen).
function flashOn(at, index, ask, svg) {
  const now = Date.now();
  let f = flash.get(index);
  if (f && f.until <= now) { flash.delete(index); f = undefined; }
  const tint = deck && tintFor(painter.standsFor(at), ask, f && f.kind, painter.shows(at, svg));
  if (tint && tint !== (f && f.kind)) { f = { kind: tint, until: now + 350 }; flash.set(index, f); }
  return f ? f.kind : null;
}

function drawStrip() {
  if (!drawing() || !protocol.stripCount) return;
  const screens = C.STRIPS.slice(0, protocol.stripCount);
  const data = stripData();
  for (const strip of screens) {
    const { face, span = 1, covered } = bind(strip.id);
    if (covered) continue; // drawn by the widget lying over it
    const under = face === 'blank' ? null : C.STRIPS.slice(strip.index, strip.index + span)
      .map(s => s.below).find(id => namedBy(bind(id), face));
    R.stripWidget(face, data, span).forEach((part, n) => {
      const i = strip.index + n;
      if (i >= screens.length) return;
      let svg = part;
      // A widget naming what the control below it does shows that control's hold and greying: the
      // round buttons and the knob have no screen of their own.
      if (under) {
        svg = withHoldMark(svg, under, face, null, false, n === span - 1);
        svg = dimIfUnavailable(svg, bind(under)[namedBy(bind(under), face)]);
      }
      // The screen above a control without one also says that its press or turn did nothing, or that it
      // is for another request now.
      const below = bind(screens[i].below);
      const ask = askOn(below);
      let tint = flashOn(`strip:${i}`, pressed(C.BY_ID[screens[i].below]).index, ask, svg);
      if (tint === 'ok' && !ask) tint = null;
      if (tint) svg = flashOverlay(svg, tint);
      if (show) svg = show.applyStrip(svg, i);
      virtual.show(`strip:${i}`, svg);
      if (deck) painter.show(`strip:${i}`, svg, !!tint, { is: purpose(below), ask, tint });
    });
  }
}

function draw() {
  if (!drawing()) return;
  drawStrip();
  updateTarget();
  for (const k of C.KEYS) {
    const b = bind(k.id);
    let svg = faceFor(b);
    if (!svg) continue;
    const slot = slotFor(b);
    if (holdWorksGreyed(b) && dimLevel()) {
      svg = withHoldMark(dimIfUnavailable(svg, b.single), k.id, b.face, slot, true);
    } else {
      svg = withHoldMark(svg, k.id, b.face, slot);
      svg = dimIfUnavailable(svg, b.single);
    }
    const marks = target && slot && slot.key === target.key ? target.key : null;
    if (marks) svg = R.markTarget(svg);
    const ask = askOn(b);
    const tint = flashOn(k.index, k.index, ask, svg);
    if (tint) svg = flashOverlay(svg, tint);
    if (show) svg = show.apply(svg, k.row, k.col);
    virtual.show(k.index, svg);
    // The SVG string is the face's identity: one already there is not drawn again.
    // The border goes first, because until it has moved the keys wait (marksAnother).
    if (deck) painter.show(k.index, svg, !!tint || marks !== ((painter.standsFor(k.index) || {}).marks || null), { is: purpose(b), marks, ask, tint });
  }
  editor.refresh();
  tellHelp();
}

function repaintAll() {
  painter.forget();
  draw();
}

let refreshing = false;
async function refreshAndDraw() {
  if (refreshing) return;
  refreshing = true;
  try {
    syncRemotes();
    layoutWatch.poke();
    updateAssistant();
    pictures.poke();
    await active().refresh();
    updateProject();
    rememberLastUsed();
  } catch (e) { log(`refresh: ${e.stack || e}`); }
  refreshing = false;
  checkActiveTarget(); // an rc session may have come or gone, and a pick for it must not go elsewhere
  draw();
}

const showOk = i => { flash.set(i, { kind: 'ok', until: Date.now() + 350 }); draw(); };
const showAlert = i => { flash.set(i, { kind: 'alert', until: Date.now() + 500 }); draw(); };

// ---------- actions ----------
// While the deck is opening an app and typing its setup, other keys that type into it wait: one
// pressed now would land between the setup commands.
function busyOpening(pid, i, host = activeHost()) {
  if (host !== 'local' || !launching.has(pid)) return false;
  log(`${pid} is still opening; key ignored`);
  showAlert(i);
  return true;
}
// New or Voice on a closed app: one ordered batch, built now so a later target change cannot
// redirect it. Open the app and wait until it is ready, open a new session, apply the stored
// model and effort where the app takes them as plain commands, then (Voice) start dictation last.
function startWithPicks(prov, st, voice) {
  const pid = prov.id;
  const host = 'local';
  if (launching.has(pid)) { log(`${voice ? 'voice' : 'new'}: ${pid} is still opening`); return; }
  // A knob turn not yet applied counts as the pick.
  if (effortPick) {
    clearTimeout(effortTimer);
    if (picksHeld(prov)) setPick(pid, 'effort', effortPick);
    effortPick = null;
  }
  const open = prov.actions.newSession
    ? prov.actions.newSession(st.projectFolder(), st.projectName())
    : [{ op: 'open', url: prov.newUrl(st.projectFolder()) }];
  launching.add(pid);
  if (voice) opening.add(pid);
  staleFocus[pid] = st.focused ? st.focused.id : null;
  const finish = (ok, why) => {
    launching.delete(pid);
    opening.delete(pid);
    if (voice) listeningByProvider[pid] = ok;
    if (!ok) delete staleFocus[pid];
    log(`${voice ? 'voice' : 'new'} on closed ${pid}: ${ok ? 'ready' : `failed (${why})`}`);
    draw();
  };
  // Typing into the new session: each command focuses the app again on its own, so keys that
  // follow a wait cannot land in another app. The picks are read only now, so one made while the
  // app was opening is the one applied.
  const type = () => {
    const p = picks[pid] || {};
    const cmds = [];
    const pause = ms => cmds.push({ op: 'seq', steps: [{ wait: ms }] });
    pause(1500);
    if (prov.picksOnNewSession) {
      if (p.model) { cmds.push(...prov.actions.applyModel(p.model)); pause(700); }
      if (p.effort) { cmds.push(...prov.actions.applyEffort(p.effort)); pause(700); }
      log(`applying to the new ${pid} session: model ${p.model || '-'}, effort ${p.effort || '-'}`);
    }
    if (voice) cmds.push(...prov.actions.voiceToggle());
    // One command at a time; the first one that fails stops the rest.
    const next = n => {
      if (n >= cmds.length) return finish(true);
      const id = onDone(ok => (ok ? next(n + 1) : finish(false, 'a setup command failed')), 30000);
      runAction([{ ...cmds[n], id }], pid, host);
    };
    next(0);
  };
  // Stage 1: launch the app and wait for its first window. Stage 2: open the new session.
  // Each stage goes on only if the one before reported success.
  const opened = () => {
    const cmds = open.map(c => ({ ...c }));
    const last = cmds.length - 1;
    cmds[last] = { ...cmds[last], id: onDone(ok => (ok ? type() : finish(false, 'could not open the new session')), 30000) };
    runAction(cmds, pid, host);
  };
  // The launch can take up to about 45 s (process, first window, settle), so allow more than that.
  const launched = onDone(ok => (ok ? opened() : finish(false, 'the app did not open')), 90000);
  runAction([{ op: 'focus', launch: true, id: launched }], pid, host);
  log(`${voice ? 'voice' : 'new'}: opening ${pid} for a new session`);
}

function jump(s, i) {
  if (s && s.key !== targetNow()) dropEffort();
  // An rc session's key turns the action keys to it, and shows it in the Claude app if that is
  // open. It never starts the app: rc sessions are there to work without it.
  if (s && s.linked) {
    const url = activeHost() === 'local' && runningApps && runningApps.has('claude') ? activeProvider().jumpUrl(s) : null;
    const reached = link.connected(s.cliSessionId);
    log(reached ? `keys drive ${s.key}` : `${s.key} is not connected to the deck`);
    // Without a line to it the keys would act on what the app shows, so the app has to say what that is:
    // if it did not go there, they would reach the chat that was open before.
    if (!reached && (!url || openChat() === undefined)) return showAlert(i);
    if (reached) aim.set(s.cliSessionId); else aim.clear();
    if (url) { arrival.go(s.remoteId, { sure: !reached }); openUrl(url); } else arrival.drop();
    checkActiveTarget();
    return showOk(i);
  }
  if (s) { aim.clear(); checkActiveTarget(); }
  const prov = activeProvider();
  if (s && s.hostId && prov.openChat && activeHost() === 'local') arrival.go(s.hostId);
  const cmds = prov.actions.jump
    ? prov.actions.jump(s)
    : (prov.jumpUrl(s) ? [{ op: 'open', url: prov.jumpUrl(s) }] : null);
  if (!cmds) { if (s) log(`no desktop id for ${s.key}`); return showAlert(i); }
  runAction(cmds);
  showOk(i);
}

function applyEffort(i) {
  clearTimeout(effortTimer);
  followChat(); // you may have gone to another chat since the last look, which drops it
  if (!effortPick) return;
  const prov = activeProvider();
  if (!aimed() && dictating(prov.id) && !picksHeld(prov) && effortPick) {
    // Typing /effort now would land in the message being dictated: wait until it has been sent.
    effortDeferred = targetKey();
    effortTimer = setTimeout(() => { if (effortPick) applyEffort(); }, 1000);
    return;
  }
  effortDeferred = null;
  const level = effortPick || currentEffort();
  effortPick = null;
  if (picksHeld(prov)) {
    setPick(prov.id, 'effort', level);
    log(`effort -> ${level} for the next ${prov.id} session (app closed)`);
    if (i !== undefined) showOk(i);
    draw();
    return;
  }
  const on = aimed();
  if (on) {
    tellSession(on, { op: 'command', name: 'effort', args: level }, i, ok => {
      const s = getStore('claude', 'local').all.get(on.key);
      if (ok && s) link.setEffort(on.cliSessionId, level, s.effort); else effortSent = null;
    });
    effortSent = { target: effortTarget(), level, at: Date.now() };
    log(`effort -> ${level} on ${targetKey()}`);
    return;
  }
  if (!prov.actions.applyEffort) return draw(); // picked while the app was closed, and it has opened since
  runAction(prov.actions.applyEffort(level));
  effortSent = { target: effortTarget(), level, at: Date.now() };
  log(`effort -> ${level} on ${targetKey()}`);
  if (i !== undefined) showOk(i);
  setTimeout(refreshAndDraw, 1500);
}

// Send the knob's steps to an app that takes relative ones.
function sendEffortSteps(i) {
  clearTimeout(effortTimer);
  const prov = activeProvider();
  const { level, known } = effortView(prov);
  const n = effortDelta;
  effortDelta = 0;
  const cmds = effortSteps(prov) ? prov.actions.stepEffort(n) : null;
  if (cmds) {
    runAction(cmds);
    if (known) effortSent = { target: effortTarget(), level, at: Date.now() };
    log(`effort ${n > 0 ? '+' : ''}${n}${known ? ` (${level})` : ''} on ${targetKey()}`);
    if (i !== undefined) showOk(i);
  }
  draw();
}

function applyModel(next, i) {
  const prov = activeProvider();
  const on = aimed();
  if (on) {
    modelPick = next;
    modelPickAt = Date.now();
    log(`model -> ${next} on ${targetKey()}`);
    tellSession(on, { op: 'command', name: 'model', args: next }, i, ok => {
      modelPick = null;
    });
    return;
  }
  if (dictating(prov.id) && !picksHeld(prov)) {
    // Typing /model now would land in the message being dictated.
    log(`model: not changed while dictating on ${targetKey()}`);
    showAlert(i);
    return;
  }
  if (picksHeld(prov)) {
    setPick(prov.id, 'model', next);
    log(`model -> ${next} for the next ${prov.id} session (app closed)`);
    showOk(i);
    draw();
    return;
  }
  modelPick = next;
  modelPickAt = Date.now();
  runAction(prov.actions.applyModel(next));
  log(`model -> ${next} on ${targetKey()}`);
  showOk(i);
  setTimeout(refreshAndDraw, 2000);
}


// ---------- model and effort for a closed app (macOS) ----------
// While an app is closed (or still launching), the Model key and the knob store the pick here
// instead of sending keys; the same file keeps the last model and effort seen in that app, so a
// closed app shows your last choice. New and Voice on a closed app open it, start a new session
// and apply these before anything else is typed.
const PICKS_FILE = path.join(STATE_DIR, 'deck-picks.json');
let picks = readJson(PICKS_FILE) || {};
const launching = new Set();
function setPick(pid, field, value) {
  if (!value || (picks[pid] || {})[field] === value) return;
  picks = { ...picks, [pid]: { ...picks[pid], [field]: value } };
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(PICKS_FILE, JSON.stringify(picks, null, 2));
  } catch (e) { log(`picks: ${e.message}`); }
}
function appClosed(pid = activeProviderId(), host = activeHost()) {
  return host === 'local' && process.platform === 'darwin' && !!runningApps && pid in APP_NAMES
    && (!runningApps.has(pid) || launching.has(pid));
}
// Closed and able to keep a pick: apps whose model is set from a picker (Antigravity) are left out.
function picksHeld(prov = activeProvider()) {
  return !prov.modelPickerOnly && appClosed(prov.id) && !aimed();
}
// What the Model key says under a held pick: applied to the next session, or only kept (the app's
// own model and effort keys cannot be replayed into a new session yet).
const heldLabel = (prov = activeProvider()) => (prov.picksOnNewSession ? 'next' : 'saved');
// The session that was open when the deck opened an app on a new session: until another one is
// focused, its model and effort are not the new session's, so they must not replace the picks.
const staleFocus = {};
// Remember what the open session uses, so it is the starting point next time the app is closed.
function rememberLastUsed() {
  const pid = activeProviderId();
  if (activeHost() !== 'local' || appClosed(pid)) return;
  const f = active().focused;
  if (!f) return;
  if (pid in staleFocus) {
    if (f.id === staleFocus[pid]) return;
    delete staleFocus[pid];
  }
  if (f.model) setPick(pid, 'model', f.model);
  if (f.effort) setPick(pid, 'effort', f.effort);
}

function cycleMode() {
  const order = ['auto', ...cycleProviderIds(), ...Object.keys(remotes)];
  mode = order[(order.indexOf(mode) + 1) % order.length];
  if (isProviderMode(mode)) lastProvider = mode;
  log(`source mode -> ${mode} (target ${targetKey()})`);
  checkActiveTarget();
}

// ---------- the deck, as actions.js sees it ----------
// Voice: press once to start talking. Press again to send, or hold to send with extra time for a
// long prompt's text to finish landing. Held while not listening, it is push-to-talk
// (push-to-talk.js), which calls the start and stop below by itself.
function voicePress(i, long) {
  const pid = activeProviderId();
  if (listeningByProvider[pid] && !opening.has(pid) && !appClosed(pid)) voiceStop({ pid, host: activeHost() }, { long });
  else if (!voiceStart() && (aimed() || unsure())) { showAlert(i); return; }
  showOk(i);
  draw();
}

// Starts dictation in the app on screen. Returns which app and PC took it, so it is stopped there
// even if another app has come to the front since; null if the app is still opening.
function voiceStart() {
  const prov = activeProvider();
  const pid = prov.id;
  const host = activeHost();
  if (opening.has(pid) || launching.has(pid)) { log(`voice: ${pid} is still opening`); return null; }
  // Dictation types into the app in front, which is not the session the keys drive.
  if (aimed()) { log(`voice: not available on ${targetKey()}`); return null; }
  if (unsure()) { log('voice: the app does not show the chosen session yet'); return null; }
  if (appClosed(pid, host)) {
    // Closed (it may have quit mid-dictation): one press opens it on a new session with the
    // stored model and effort, and starts dictation once it is ready.
    listeningByProvider[pid] = false;
    startWithPicks(prov, active(), true);
    return { pid, host };
  }
  // Starting dictation may launch the app if it is closed.
  listeningByProvider[pid] = true;
  const refused = () => { listeningByProvider[pid] = false; draw(); };
  runAction(prov.actions.voiceToggle().map(c => ({ ...c, launch: true, refused })), pid, host);
  log(`voice listening (${pid})`);
  return { pid, host };
}

// Stops dictation where voiceStart began it, and (unless send is false) presses Enter once the text
// has had time to land. Let go while the app is still opening, dictation starts when it is ready
// and stays on, as after a tap.
function voiceStop({ pid, host }, { long = false, send = true } = {}) {
  if (opening.has(pid)) { log(`voice: ${pid} is still opening; dictation will stay on`); return; }
  if (!listeningByProvider[pid]) return;
  const prov = getProvider(pid);
  listeningByProvider[pid] = false;
  // Not taken, it is still on: then nothing is sent either.
  let on = false;
  const refused = () => { on = true; listeningByProvider[pid] = true; draw(); };
  runAction(prov.actions.voiceToggle().map(c => ({ ...c, anyChat: true, refused })), pid, host);
  if (!send) log(`voice stopped (${pid}), nothing sent`);
  else {
    const cfg = loadConfig();
    const wait = long
      ? Number(cfg.voiceHoldSendMs ?? (Number(cfg.voiceSendMs ?? 1000) + 1500))
      : Number(cfg.voiceSendMs ?? 1000);
    const sendKey = `${pid}@${host}`;
    if (host === 'local' && process.platform === 'darwin') {
      // Held until the helper reports the Enter, so a deferred /effort cannot join an unsent draft.
      // Each send counts on its own; the wait allows for a slow launch queued ahead of it.
      sendsPending[sendKey] = (sendsPending[sendKey] || 0) + 1;
      setTimeout(() => {
        const cmds = prov.actions.voiceSend();
        const last = cmds.length - 1;
        cmds[last] = { ...cmds[last], id: onDone(ok => {
          sendsPending[sendKey] = Math.max(0, (sendsPending[sendKey] || 0) - 1);
          if (!ok && effortDeferred === `${pid}:${host}`) {
            effortPick = null;
            effortDeferred = null;
            clearTimeout(effortTimer);
            log(`voice send failed on ${pid}; effort change dropped`);
            draw();
          }
        }, 120000) };
        if (on) doneCallbacks.get(cmds[last].id)(false);
        else runAction(cmds, pid, host);
      }, wait);
    } else {
      sendingUntil[sendKey] = Date.now() + wait + 500;
      setTimeout(() => { if (!on) runAction(prov.actions.voiceSend(), pid, host); }, wait);
    }
    log(`voice sent (${pid}), Enter in ${wait}ms${long ? ' (held)' : ''}`);
  }
}

// Voice call: the app's spoken conversation, started or ended by pressing its own button on this
// Mac. Only where the app has one, and never over a dictation still running or being sent. When it is
// the control's single press, that press also sends a dictation that is on, and is plain Voice in an
// app without calls, so the button is never dead.
const canCall = (prov = activeProvider(), host = activeHost()) => host === 'local' && !!prov.actions.voiceCall;
function voiceCall(i, id) {
  const prov = activeProvider();
  const pid = prov.id;
  if (busyOpening(pid, i)) return;
  if (id && bind(id).single === 'voice.call' && (isListening() || !canCall(prov))) { voicePress(i, false); return; }
  const no = aimed() ? 'the keys drive an rc session' : unsure() ? 'the app does not show the chosen session yet' : !canCall(prov) ? 'not available here' : appClosed(pid) ? 'the app is closed' : dictating(pid) ? 'dictation is on' : '';
  if (no) { log(`voice call on ${targetKey()}: ${no}`); showAlert(i); return; }
  const cmds = prov.actions.voiceCall();
  const last = cmds.length - 1;
  cmds[last] = { ...cmds[last], id: onDone(ok => {
    log(`voice call button on ${pid}: ${ok ? 'pressed' : 'failed'}`);
    if (ok) showOk(i); else showAlert(i);
  }, 30000) };
  runAction(cmds, pid, 'local');
}

// Model: next model, or (held) back to the default.
function modelPress(i, long) {
  const prov = activeProvider();
  if (prov.modelPickerOnly && prov.actions.openModelSelector) {
    runAction(prov.actions.openModelSelector());
    log(`open model selector on ${targetKey()}`);
    showOk(i);
    return;
  }
  const models = prov.modelsList(loadConfig());
  if (!models.length) { showAlert(i); return; }
  const curModel = shownModel();
  let cur = models.findIndex(m => String(m).toLowerCase() === String(curModel).toLowerCase());
  if (cur === -1) cur = models.findIndex(m => prov.modelFamily(m) === prov.modelFamily(curModel));
  const def = typeof prov.defaultModel === 'function' ? prov.defaultModel() : prov.defaultModel;
  const next = long ? (def || models[0]) : models[(cur + 1) % models.length];
  applyModel(next, i);
}

// An effort still being picked is for the chat you turned the knob in, and not for the next one.
function dropEffort() {
  if (!effortPick && !effortDelta) return;
  log('effort change dropped: the keys went to another session first');
  effortPick = null;
  effortDelta = 0;
  effortDeferred = null;
  clearTimeout(effortTimer);
  showAlert('knob');
}

// The knob's effort pick, applied now (reachable only from a binding).
function effortPress(i) {
  const prov = activeProvider();
  if (prov.modelPickerOnly && prov.actions.openModelSelector) {
    runAction(prov.actions.openModelSelector());
    showOk(i);
  } else if (effortDelta) {
    sendEffortSteps(i);
  } else if (effortPick) {
    applyEffort(i);
  } else {
    showOk(i);
  }
}

const D = {
  store: () => active(),
  provider: () => activeProvider(),
  host: () => activeHost(),
  target: () => targetKey(),
  aimed: () => aimed(),
  ask: () => aimedAsk(),
  // Read again at the press: you may have left the chat a moment ago.
  arriving: () => (openings.size > 0 && activeHost() === 'local') || active() === getStore('claude', 'local') && (arrival.pending(active().openChat) || openChat() !== active().openChat),
  unsure: () => unsure(),
  // On the way to a page that is no session's chat: the app then says none is open.
  leaveChat: () => { if (activeHost() === 'local') arrival.go(null); },
  answer: (s, behavior, i) => answerAsk(s, behavior, i),
  tell: (s, cmd, i) => tellSession(s, cmd, i),
  answerQuestion: (ask, behavior, answers) => answerQuestion(ask, behavior, answers),
  draw: () => draw(),
  answerRequest: (ask, behavior, more, i) => answerRequest(ask, behavior, more, i),
  typeAnswer: (opts, done) => typeAnswer(opts, done),
  readCard: ask => readCard(ask),
  cardNote: (ask, k) => cardNote(ask, k),
  log: m => log(m),
  send: (cmds, pid, host) => runAction(cmds, pid, host),
  ok: i => showOk(i),
  alert: i => showAlert(i),
  after: (fn, ms) => setTimeout(fn, ms),
  launching: pid => launching.has(pid),
  busyOpening: (pid, i, host) => busyOpening(pid, i, host),
  appClosed: (pid, host) => appClosed(pid, host),
  startWithPicks: (prov, st, voice) => startWithPicks(prov, st, voice),
  jump: (s, i) => jump(s, i),
  page: () => page,
  setPage: n => {
    // A tap still being counted on the assistant's key was for what that key was on the old page.
    if (n !== page && assistantHere()) dropTaps(id => id !== layout().assistant);
    page = n;
  },
  pageCount: () => pageCount(),
  slotsPerPage: () => slotsPerPage(),
  repaintAll: () => repaintAll(),
  cycleMode: () => cycleMode(),
  voice: (i, long) => voicePress(i, long),
  voiceCall: (i, id) => voiceCall(i, id),
  model: (i, long) => modelPress(i, long),
  effortStep: delta => effortStep(delta),
  effortPress: i => effortPress(i),
  fireworks: () => startShow(),
  // Made-up subthreads must not light Approve: it acts on the real chat on screen.
  assistantWaiting: () => {
    const s = assistantPage.summary();
    if (!assistantPage.isOpen() || s.sample) return undefined;
    return s.waiting > 0 || (assistantPage.isPlace() ? false : undefined);
  },
  assistantIsOpen: () => assistantPage.isOpen(),
  assistantIsPlace: () => assistantPage.isPlace(),
  assistantPeek: () => assistantPage.peek(),
  environmentPeek: () => loadConfig().environmentPeek !== false,
  assistantCanOpen: () => assistantPage.canOpen(),
  assistantClose: () => assistantPage.close(),
  assistantNeeds: () => assistantPage.needs(),
  assistantReady: () => assistantPage.summary().ready,
  assistantOpen: k => assistantPage.perform(D, OPEN_ASSISTANT, k),
  projectPage,
  openUrl: url => openUrl(url),
};

// Runs one action for a pressed control k ({ id, index, slot }), then refreshes the session
// state soon after, so the keys catch up with what the press did.
function perform(name, k) {
  pressing = { name, index: k.index };
  try { carryOut(name, k); } finally { pressing = null; }
}
function carryOut(name, k) {
  // You opened a chat since the deck last looked, which took the keys: the press was for the session
  // they were on, so it goes nowhere.
  const was = targetKey();
  followChat();
  if (targetKey() !== was) { log(`${name}: not sent, the keys just moved to another chat`); return showAlert(k.index); }
  // The same for a request that was answered elsewhere a moment ago: Answer and Skip have just turned
  // back into Approve and Reject, which would answer whatever card the app has open.
  if (['approve', 'reject'].includes(name) && Date.now() - questionSince < SETTLE_MS) { log(`${name}: not sent, the key only just turned to it`); return showAlert(k.index); }
  // The request you pressed for is gone, and another one is in its place.
  if (ANSWERS.includes(name) && k.ask !== undefined && k.ask !== askNumber()) { log(`${name}: not sent, another request took the place of the one it was for`); return showAlert(k.index); }
  // Held, or still being counted, while the keys went to another session.
  if (ON_TARGET.includes(name) && k.target !== undefined && k.target !== targetNow()) { log(`${name}: not sent, the keys went to another session since the press`); return showAlert(k.index); }
  if (questionPage.perform(D, name, k) || allowPage.perform(D, name, k)) return;
  if (name !== OPEN_ASSISTANT && assistantPage.perform(D, name, k)) return;
  if (tapOnCard(name, k.index)) return;
  if (projectPage.perform(D, name, k) || A.perform(D, name, k)) setTimeout(refreshAndDraw, 50);
}

// One knob detent: the effort pick moves one level, and applies itself once the knob rests.
function effortStep(delta) {
  const prov = activeProvider();
  if (prov.modelPickerOnly) return;
  if (effortSteps(prov)) {
    // The shortcuts are written for this computer: a Mac's do not exist on a Windows PC, where the
    // arrow key in them could reach the message box.
    if (process.platform === 'darwin' && activeHost() !== 'local') { log(`effort: no shortcut for ${targetKey()} from a Mac`); return; }
    // Stop at the ends of a known range, so turning back from the end counts at once.
    const { cur, efforts: range } = effortView(prov);
    const [low, high] = cur === -1 ? [-9, 9] : [-cur, range.length - 1 - cur];
    effortDelta = Math.max(low, Math.min(high, effortDelta + Math.sign(delta)));
    effortPickAt = Date.now();
    clearTimeout(effortTimer);
    const rest = Number(loadConfig().effortApplyMs ?? 700);
    if (effortDelta && rest > 0) effortTimer = setTimeout(() => sendEffortSteps(), rest);
    draw();
    return;
  }
  const efforts = prov.effortsFor(picksHeld(prov) ? shownModel() : sessionModel());
  const curLevel = effortPick || currentEffort();
  const cur = efforts.indexOf(curLevel);
  const fallback = Math.min(2, efforts.length - 1);
  const next = Math.max(0, Math.min(efforts.length - 1, (cur === -1 ? fallback : cur) + Math.sign(delta)));
  effortPick = efforts[next] === currentEffort() ? null : efforts[next];
  if (!effortPick) effortDeferred = null;
  effortPickAt = Date.now();
  clearTimeout(effortTimer);
  // Turning applies by itself once the knob rests; each further step restarts the wait.
  const ms = Number(loadConfig().effortApplyMs ?? 700);
  if (effortPick && ms > 0) effortTimer = setTimeout(() => { if (effortPick) applyEffort(); }, ms);
  draw();
}

// ---------- the chat on screen in the Claude app ----------
// Approve, Reject and Stop go to that chat, so they follow it as soon as it changes (open-chat.js).
const { openChat, openChatsPassed } = getProvider('claude');
let lastOpenChat = openChat();
let undecided = false; // it came on screen while another one was still to come
const rcOn = id => id && [...getStore('claude', 'local').all.values()].find(s => s.linked && s.remoteId === id);
// Turns the keys to the chat on screen: over the link if it is an rc session, else to the app.
function aimAtScreen(id) {
  const s = rcOn(id);
  if (s && link.connected(s.cliSessionId)) aim.set(s.cliSessionId); else aim.clear();
}
function followChat() {
  const id = openChat();
  const was = lastOpenChat;
  // Those that came and went since the last look: their links have landed.
  for (const chat of openChatsPassed()) if (chat) arrival.lands(chat);
  if (id === was) {
    // The other one never came, so this is where you are.
    const how = undecided ? arrival.lands(id) : 'between';
    if (how !== 'between') { undecided = false; if (!(how === 'late' && aimed())) aimAtScreen(id); checkActiveTarget(); refreshAndDraw(); return; }
    // The same chat, but its question goes once the app's log cannot be read any more.
    const shown = questionShown;
    updateQuestion();
    if (questionShown !== shown) refreshAndDraw();
    return;
  }
  lastOpenChat = id;
  undecided = false;
  log(`chat on screen: ${id === undefined ? 'unknown' : id || 'none'}`);
  if (!aimed() && activeProviderId() === 'claude' && activeHost() === 'local') dropEffort();
  // Opening a chat in the app hands the keys to it, like going to the app does.
  // After two keys in a row the app may show the first one in between: the keys stay with the last.
  const how = id ? arrival.lands(id) : null;
  if (how === 'between') undecided = true;
  else if (id && !(how === 'late' && aimed())) aimAtScreen(id);
  // Left for a page with no chat, such as a project's: the keys do not stay on what is gone.
  if (id === null && was && (aimed() || {}).remoteId === was) aim.clear();
  checkActiveTarget();
  refreshAndDraw();
}
setInterval(followChat, 300);

// ---------- foreground-driven switching ----------
let lastTarget = targetKey();
let lastApp = appKey();
function checkActiveTarget() {
  updateQuestion();
  const matched = matchProvider(fgInfo);
  if (matched) lastProvider = matched;
  const now = targetKey();
  if (now !== lastTarget) {
    log(`deck target -> ${now} (${fgInfo.proc}: ${fgInfo.title})`);
    lastTarget = now;
    dropTaps();
    if (appKey() !== lastApp) { // another app or PC; turning to an rc session keeps the page
      page = 0;
      assistantPage.close();
      projectPage.close();
    }
    lastApp = appKey();
    updateAssistant();
    dropEffort();
    clearTimeout(effortTimer);
    effortDeferred = null;
    modelPick = null;
    repaintAll();
    refreshAndDraw();
  }
}

// ---------- connect, and reconnect when the pad comes back ----------
// ---------- easter egg ----------
// Fireworks in front of the faces for 15 s, or the glass shatters and falls: one of the two at
// random (easter-egg.js). Set off by a gesture binding (by default: the knob pressed three times).
let show = null;
let showTimer = null;
let showBusy = false;
function startShow() {
  if (!drawing()) return;
  const picked = createShow({ cols: C.COLS, rows: C.ROWS, strips: Math.min(C.STRIPS.length, protocol.stripCount || 0), only: loadConfig().easterEgg });
  show = picked.show;
  clearInterval(showTimer);
  log(`easter egg: ${picked.name}!`);
  showTimer = setInterval(() => {
    if (!show || !drawing()) return;
    if (!show.active) {
      clearInterval(showTimer);
      show = null;
      repaintAll();
      return;
    }
    // One frame at a time: the next waits until the pad has taken the last one.
    if (showBusy) return;
    show.step();
    showBusy = true;
    draw();
    painter.idle().then(() => deck && deck.queue).then(() => { showBusy = false; }, () => { showBusy = false; });
  }, 120);
}

// ---------- gestures ----------
// Single, double, triple and long press on every control: see gestures.js. Each pad has its own, and
// its own push-to-talk: a press on one is no part of a double press, a hold or a dictation on the other.
const INPUTS = ['pad', 'window'];
const gesturesOf = () => createGestures({
  loadConfig,
  bindings: bind,
  run: perform,
  nothing: k => showAlert(k.index),
  log,
  where: targetKey,
  // A tap that stops a dictation does not wait for a second tap, which could start a call; nor
  // does any tap in an app without calls. Push-to-talk's own runs carry no single: they count.
  instant: (k, b) => b.single === 'voice.toggle' && b.double === 'voice.call' && !b.triple
    && (isListening() || !canCall()),
});
const talkDone = () => { draw(); setTimeout(refreshAndDraw, 50); };
const talkOf = G => createPushToTalk({
  gestures: G,
  voice: {
    listening: isListening,
    current: () => ({ pid: activeProviderId(), host: activeHost() }),
    start: k => { const s = voiceStart(); if (s) showOk(k.index); else showAlert(k.index); talkDone(); return s; },
    finish: s => { voiceStop(s); talkDone(); },
    cancel: s => { voiceStop(s, { send: false }); talkDone(); },
  },
  startMs: () => Number(loadConfig().voiceHoldStartMs ?? 250),
  log,
});
// Taps still being counted belong to what the controls did until now: they must not act in the app
// or on the page that has just come up. `same(id)`: a control that still does what it did. `acted`: those
// that have acted go too, and the next tap is the first of a new run.
function dropTaps(same, acted) {
  for (const { G, talk } of Object.values(inputs)) {
    talk.reset(same);
    G.reset(same, acted);
  }
}
const inputs = Object.fromEntries(INPUTS.map(name => { const G = gesturesOf(); return [name, { G, talk: talkOf(G) }]; }));
const { hasHold, holdCancelMs } = inputs.pad.G;

// A pressed control, as actions see it: its id, its flash index (grid keys only flash), and on a
// slot key its 0-based slot.
// `stride`: the page offset of the layout the press began under.
function pressed(c, b = bind(c.id), stride = slotsPerPage()) {
  const index = c.kind === 'round' ? -1 - c.index : c.kind === 'knob' ? 'knob' : c.index;
  return { id: c.id, index, slot: b.slot ? b.slot - 1 : null, stride, thread: b.thread, option: b.option, on: b.on, q: b.q, ask: askNumber(), target: targetNow() };
}

// What a press is for, beside its binding: the chat on screen or the request it answers, and the session
// on its key. null: an answer, with no telling which request it is for.
function aimOf(k, name) {
  const answers = ANSWERS.includes(name);
  const meant = answers && aimed() ? aimedAsk() : meantFor(answers);
  if (answers && !meant) return null;
  const on = k.slot === null ? null : active().slot(k.slot + page * k.stride);
  return JSON.stringify([targetKey(), page, meant, on && on.key]);
}

const freeze = createFreeze();
// `name`: 'pad' or 'window'. `knobReleases`: this pad is known to report when its knob is let go.
function wire(d, name, { knobReleases = false } = {}) {
  const { G, talk } = inputs[name];
  const downAt = new Map(); // "type:index" -> when it went down
  // control id -> { b, k }: its binding when the press began, and the control as pressed then
  const downBinding = new Map();
  const snapshot = c => { const b = bind(c.id); return { b, k: pressed(c, b) }; };
  // A press held across a layout change does nothing: the face no longer shows what it would do.
  const outdated = (id, b) => JSON.stringify(b) !== JSON.stringify(bind(id));
  const dropped = new Set(); // presses that did nothing going down, so nothing either coming up
  // The face still to come stands for something else than the one you saw when you pressed, or none
  // came yet. A round button and the knob have theirs on the strip.
  const faceOf = c => { const s = C.STRIPS.find(x => x.below === c.id); return c.kind === 'key' ? c.index : s && s.index < protocol.stripCount ? `strip:${s.index}` : null; };
  const unseen = (c, what = `press on ${c.id}`) => {
    const at = name === 'pad' ? faceOf(c) : null;
    if (at === null || (painter.standsFor(at) || {}).is === purpose(bind(c.id))) return false;
    log(`${what} dropped: its new face was not on the pad yet`);
    return true;
  };
  // `b`: what is set for the control pressed.
  const elsewhere = (what, b) => {
    if (name !== 'pad' || !Object.values(b).some(a => ON_TARGET.includes(a)) || !marksAnother()) return false;
    log(`${what} dropped: the pad still marked another session`);
    return true;
  };
  const waited = (what, since) => freeze.waited(since) && (log(`${what} dropped: the deck stood still while it waited`), true);
  if (d !== virtual) for (const e of ['down', 'knob', 'knobPress']) d.on(e, () => virtual.elsewhere());
  d.on('down', (kind, index) => {
    const c = C.control(kind, index);
    dropped.delete(`${kind}:${index}`);
    if (c && (waited(`press on ${c.id}`) || unseen(c) || elsewhere(`press on ${c.id}`, bind(c.id)))) {
      dropped.add(`${kind}:${index}`);
      showAlert(pressed(c).index); // not in silence: press again
      return;
    }
    downAt.set(`${kind}:${index}`, Date.now());
    if (!c) return;
    const snap = snapshot(c);
    downBinding.set(c.id, snap);
    // The hold mark's light and cancel time do not apply to push-to-talk: its strip says that it listens.
    if (!talk.press(snap.k, snap.b)) holdStart(name, c.id);
  });
  // `cancelled`: let go without meaning it (the virtual pad's window closed under the finger).
  d.on('up', (kind, index, cancelled = false) => {
    const id = `${kind}:${index}`;
    const c = C.control(kind, index);
    if (!c) { downAt.delete(id); log(`press on unmapped key ${id}`); return; }
    if (dropped.delete(id)) return;
    const since = downAt.get(id) || Date.now();
    const held = Date.now() - since;
    downAt.delete(id);
    holdEnd(name, c.id);
    const { b, k } = downBinding.get(c.id) || snapshot(c);
    downBinding.delete(c.id);
    if (cancelled) talk.drop(); // as when the pad goes away: a dictation it started stops, unsent
    // Even across a layout change: dictation must not stay on after the button is let go.
    const stale = cancelled || outdated(c.id, b);
    const late = waited(`press on ${c.id}`, since);
    if (late) showAlert(k.index);
    const moved = !!k.target && k.target !== targetNow();
    if (talk.release(k, b, held, stale || late, moved || late)) { if (moved) showAlert(k.index); return; }
    if (late) return;
    if (stale) { log(`press on ${c.id} dropped: ${cancelled ? 'cancelled' : 'the layout changed while it was held'}`); return; }
    const where = kind === 'round' ? `round ${index + 1}` : `key ${index + 1} (r${c.row + 1}c${c.col + 1})`;
    log(`press ${where} -> ${b.single || b.face || 'nothing'}${k.slot !== null ? ` #${k.slot + 1}` : ''}${held > C.HOLD_MS ? ' HOLD' : ''} ${held}ms [${targetKey()}]`);
    G.release(k, held, { binding: b });
  });
  // A whole press at once: with a modifier on the virtual pad. It does what is set for that press, and
  // nothing when nothing is. `wait`: its modifier is still held, and it runs when gestureEnd comes, if it
  // is still for the same thing then.
  const waits = new Map();
  d.on('gesture', (c, gesture, wait) => {
    const { b, k } = snapshot(c);
    G.forget(c.id);
    if (wait === undefined) G.fire(k, gesture, b);
    else waits.set(wait, { c, gesture, b, k, aim: aimOf(k, b[gesture]) });
  });
  d.on('gestureEnd', (wait, on) => {
    const { c, gesture, b, k, aim: was } = waits.get(wait);
    waits.delete(wait);
    if (on) followChat();
    if (on && was !== null && !outdated(c.id, b) && aimOf(k, b[gesture]) === was) { G.fire(k, gesture, b); return; }
    log(`press on ${c.id} dropped: ${on ? 'what it was for changed while its modifier was held' : 'cancelled'}`);
    if (on) showAlert(k.index);
  });
  // A knob detent runs the knob's left or right binding, once per detent.
  d.on('knob', delta => {
    if (waited('knob turn') || unseen(C.KNOB, 'knob turn') || elsewhere('knob turn', bind('knob'))) { showAlert('knob'); return; }
    const action = bind('knob')[delta < 0 ? 'left' : 'right'];
    if (action && delta) perform(action, pressed(C.KNOB));
  });
  // The knob's press is a control like the others. Some firmware reports its release and some
  // does not: until a release has been seen, every press counts as a tap straight away; once one
  // has, a press is timed from down to up, so the knob gets a long press too.
  let knobDownAt = 0;
  d.on('knobPress', () => {
    knobDownAt = 0;
    if (waited('knob press') || unseen(C.KNOB, 'knob press') || elsewhere('knob press', bind('knob'))) { showAlert('knob'); return; }
    knobDownAt = Date.now();
    const snap = snapshot(C.KNOB);
    downBinding.set('knob', snap);
    if (knobReleases) holdStart(name, 'knob');
    else G.tap(snap.k, snap.b);
  });
  d.on('knobRelease', (cancelled = false) => {
    if (!knobReleases) { knobReleases = true; log('the knob reports releases'); return; }
    if (!knobDownAt) return; // it was dropped when it went down
    const held = Date.now() - knobDownAt;
    holdEnd(name, 'knob');
    const { b, k } = downBinding.get('knob') || snapshot(C.KNOB);
    downBinding.delete('knob');
    if (cancelled) { log('knob press dropped: cancelled'); return; }
    if (waited('knob press', knobDownAt)) { showAlert('knob'); return; }
    if (outdated('knob', b)) { log('knob press dropped: the layout changed while it was held'); return; }
    G.release(k, held, { dropTaps: false, binding: b });
  });
  d.on('disconnected', () => {
    log('pad disconnected; waiting for it to come back');
    talk.drop();
    try { d.close(); } catch {}
    deck = null;
    painter.drop();
    setTimeout(connect, 2000);
  });
}

wire(virtual, 'window', { knobReleases: true });
virtual.on('open', () => draw());

async function connect() {
  if (deck) return;
  if (!protocol) {
    log('src/protocol.js is missing, so the pad cannot be driven yet');
    return;
  }
  if (!isPresent()) { setTimeout(connect, 3000); return; }
  try {
    const d = new Deck(protocol, log);
    wire(d, 'pad');          // before open, so no early event is missed
    await d.open();          // sends MOD software mode, then wakes and clears the pad
    deck = d;
    R.setKeySize(d.keyPx);   // brightness and the first clear happen inside open()
    if (process.platform !== 'darwin') sendLocal({ op: 'fg' });
    repaintAll();
    refreshAndDraw();
    log(`deck ready: ${d.id}, ${d.keyCount} keys at ${d.keyPx}px, slots ${protocol.slotScheme}${protocol.learned ? ', learned input map' : ''}`);
  } catch (e) {
    log(`open failed: ${e.message}`);
    setTimeout(connect, 3000);
  }
}

// ---------- loops ----------
// Front app switches the deck between Claude and Codex; Remote Desktop switches to that PC.
// macOS: a watcher reports each front-app change as it happens. Windows: poll the helper.
let fgWatcher = null;
function watchFrontmost() {
  fgWatcher = spawn('osascript', ['-l', 'JavaScript', path.join(__dirname, 'frontmost-mac.jxa')], { stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = '';
  fgWatcher.stdout.on('data', d => {
    buf += String(d);
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line.startsWith('apps ')) {
        try { setRunningApps(JSON.parse(line.slice(5))); } catch { continue; }
        draw(); // an app that opens or quits can take the keys or lose them
        continue;
      }
      if (!line.startsWith('fg ')) continue;
      try { fgInfo = JSON.parse(line.slice(3)); } catch { continue; }
      log(`front app: ${fgInfo.proc}`);
      // Going to the Claude app hands the keys to the session open there, unless the pad is just
      // taking it to the rc session you tapped, or its own window for an answer was in front.
      if (appReturn.front(fgInfo)) {
        const id = openChat();
        const s = aimed();
        if (s && arrival.asked(s.remoteId)) { /* they stay on it, also when the app does not say what it shows */ }
        else if (!arrival.pending(id)) aimAtScreen(id);
        else aim.clear();
      }
      checkActiveTarget();
    }
  });
  fgWatcher.stderr.on('data', d => log(`front-app watcher: ${String(d).trim()}`));
  fgWatcher.on('exit', c => {
    fgWatcher = null;
    if (shuttingDown) return;
    log(`front-app watcher exit ${c}; restarting`);
    setTimeout(watchFrontmost, 2000);
  });
}
let shuttingDown = false;
if (process.platform === 'darwin') {
  watchFrontmost();
} else {
  setInterval(() => {
    sendLocal({ op: 'fg' });
  }, 700);
}

// Animation (working dots, blinking knob pick) and data refresh.
setInterval(() => {
  tick++;
  if (effortPick && !effortDeferred && Date.now() - effortPickAt > 15000) effortPick = null;
  if (effortDelta && Date.now() - effortPickAt > 15000) effortDelta = 0;
  draw();
}, 600);
setInterval(refreshAndDraw, 1500);
setInterval(freeze.beat, 200);

// ---------- language and region ----------
// Every text is read as it is drawn, so drawing shows a new language, on the keys where it differs.
// Session names are made when the sessions are read, which the refresh after it does.
function localeChanged() {
  log(`language ${L.language()}, region ${L.region()}`);
  draw();
  virtual.showTexts();
  editor.retell();
  tellMenubar();
  refreshAndDraw();
}
// A choice in the menu goes into config.json, and is in force and drawn before the next press.
function setFromMenu(key, value) {
  const profile = key === 'profile' ? Profiles.fromMenu(loadConfig(), value) : undefined;
  const top = key === 'virtualPadOnTop' && ['true', 'false'].includes(value);
  if (profile === undefined && !top && !L.offers(key, value)) { log(`menubar: ${key} ${value} is not on the menu`); return; }
  try { saveSettings(CONFIG_FILE, profile === undefined ? { [key]: top ? value === 'true' : value } : Profiles.choose(loadConfig(), profile)); } catch (e) { log(`${key} not changed: config.json: ${e.message}`); return; }
  layoutWatch.check(`${key} chosen in the menu`);
}
L.readSystem();

// ---------- layout reload ----------
layoutWatch.start();
usePictures({ wait: true }); // nothing is on the pad yet

// ---------- menu bar (macOS) ----------
// A small Swift helper shows the deck's icon in the menu bar, with launch at login, the config
// file, language, region and quit. It is built from src/menubar/DeckMenu.swift on first run (and whenever the
// source changes; see menubar-build.js), and lives as long as the deck: it quits when its stdin closes.
// The helper reads one line per change: "menu <json>" is all it shows, in the language in force,
// with the Language and Region menus; "error <why>" turns the icon red, "ok" puts it back. It writes
// "set <profile|language|region|virtualPadOnTop> <value>" for a choice, "system changed" when the Mac's own changes, and
// "quit". Lines that begin with "pad" go between the deck and the virtual pad's window, both ways
// (virtual-pad/index.js). An older helper skips the lines it does not know.
function tellMenubar() {
  if (!menubar) return;
  const why = layoutError && (layoutError.unreadable
    ? t('error.unreadable', { why: layoutError.unreadable })
    : t('error.notObject', { where: layoutError.text.split(':')[0] })).replace(/\s+/g, ' ');
  const profiles = Profiles.menu(loadConfig());
  menuShown = JSON.stringify([profiles, onTop(loadConfig())]);
  const menu = { texts: L.menuTexts(), onTop: onTop(loadConfig()), menus: [...(profiles ? [profiles] : []), ...L.menus()], error: why ? t('menu.layoutError', { why }) : '' };
  try { menubar.stdin.write(`menu ${JSON.stringify(menu)}\n${why ? `error ${why}` : 'ok'}\n`); } catch (e) { log(`menubar: ${e.message}`); }
}
// A message from the virtual pad's window, which the helper passes on as "pad <json>".
function fromVirtualPad(json) {
  let m;
  try { m = JSON.parse(json); } catch { log('virtual pad: a message that is no JSON'); return; }
  virtual.receive(m);
}
function startMenubar() {
  if (process.platform !== 'darwin' || loadConfig().menubar === false) return;
  const src = path.join(__dirname, 'menubar', 'DeckMenu.swift');
  const bin = path.join(DECK_DIR, 'menubar', 'DeckMenu');
  // A fresh copy of the sample config next to config.json, for Open Sample Config.
  const example = path.join(DECK_DIR, 'config.example.json');
  try { fs.copyFileSync(path.join(__dirname, '..', 'config.example.json'), example); } catch (e) { log(`sample config: ${e.message}`); }
  // The page the helper shows in the virtual pad's window.
  const pageFile = path.join(DECK_DIR, 'menubar', 'virtual-pad.html');
  let padPage = [];
  try {
    fs.mkdirSync(path.dirname(pageFile), { recursive: true });
    fs.writeFileSync(pageFile, virtualPadPage());
    padPage = ['--pad', pageFile];
  } catch (e) { log(`virtual pad: ${e.message}`); }
  const launch = () => {
    const label = process.env.XPC_SERVICE_NAME === 'com.vibecontroller.deck' ? ['--label', 'com.vibecontroller.deck'] : [];
    menubar = spawn(bin, ['--config', path.join(DECK_DIR, 'config.json'), '--example', example, ...padPage, ...label], { stdio: ['pipe', 'pipe', 'pipe'] });
    menubar.stdout.setEncoding('utf8');
    let buf = '';
    menubar.stdout.on('data', d => {
      const lines = (buf + d).split('\n');
      buf = lines.pop();
      for (const line of lines.map(l => l.trim())) {
        const [, key, value] = /^set (\w+) ([\w%.!~*'()-]+)$/.exec(line) || [];
        if (line === 'quit') quitAll();
        else if (line.startsWith('pad ')) fromVirtualPad(line.slice(4));
        else if (key) setFromMenu(key, value);
        else if (line === 'system changed') L.rereadSystem(changed => { if (changed) localeChanged(); });
      }
    });
    menubar.stderr.on('data', d => log(`menubar err: ${String(d).trim()}`));
    menubar.on('error', e => log(`menubar failed: ${e.message}`));
    menubar.on('exit', c => { if (!shuttingDown) log(`menubar exit ${c}`); menubar = null; virtual.closed(); });
    menubar.stdin.on('error', e => log(`menubar: ${e.message}`));
    menubar.stdin.on('drain', () => virtual.drained());
    tellMenubar();
    log('menubar started');
  };
  readyHelper({ src, bin, execFile: (...a) => execFile(...a), log }, there => { if (there && !shuttingDown) launch(); });
}

// Quit from the menu bar: under launchd, unload the agent so KeepAlive does not bring the deck
// straight back (launchd then sends SIGTERM, and shutdown() puts the pad to sleep); run by hand,
// just shut down. It loads again at the next login, unless launch at login is off.
function quitAll() {
  log('quit from the menu bar');
  if (process.env.XPC_SERVICE_NAME === 'com.vibecontroller.deck' && typeof process.getuid === 'function') {
    execFile('/bin/launchctl', ['bootout', `gui/${process.getuid()}/com.vibecontroller.deck`], err => {
      if (err) { log(`bootout failed: ${err.message}`); shutdown(); }
    });
  } else shutdown();
}

async function shutdown() {
  log('shutting down');
  shuttingDown = true;
  try { if (fgWatcher) fgWatcher.kill(); } catch {}
  link.stop();
  try {
    if (deck) {
      await deck.shutdown();  // back to the pad's idle logo, then sleep the panel
      deck.close();
    }
  } catch {}
  try { if (helper) helper.kill(); } catch {}
  try { if (menubar) menubar.kill(); } catch {}
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

log(`starting, node ${process.version}`);
link.start();
// actions.json and layout.schema.json, for whoever edits the layout section.
writeEditorFiles(DECK_DIR, log);
connect();
// The pad does not wait for it, but the icon does: a simulator window has the same one (only-one.js).
// A simulated deck, which has a home folder of its own, closes nothing.
const mine = process.platform === 'darwin' && os.homedir() === os.userInfo().homedir;
(mine ? closeWindows({ log }) : Promise.resolve()).then(startMenubar);
