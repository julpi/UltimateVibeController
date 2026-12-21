// Vibe Controller: a Claude Code & Codex Desktop control deck on the VSD N1, straight over USB HID.
// No VSD Craft, no plugin host. Run with `npm start`.
//
// The pieces:
//   device.js       opens the pad, writes key images, turns input reports into events
//   protocol.js     the byte layouts (the only file that cares about the wire format)
//   keymap.js       which physical key does what
//   platform.js     OS paths and fonts (Windows and macOS)
//   providers/      session readers, deep links, models, keystroke maps per app
//   store.js        builds the session list from a provider's snapshot (sticky slots, projects)
//   render.js       draws each key face and rasterises it
//   sendkeys.ps1    detects front app, focuses the target app, and sends keystrokes (sendkeys-mac.js on macOS)
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFile } = require('node:child_process');

const R = require('./render');
const { Fireworks } = require('./fireworks');
const KM = require('./keymap');
const { Deck, isPresent } = require('./device');
const { Store, loadConfig, DECK_DIR, STATE_DIR, readJson } = require('./store');
const { getProvider, listProviders, matchProvider } = require('./providers');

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

// Only one deck at a time. Windows let two processes open the pad at once, and they then
// fight over it: doubled key presses and interleaved image writes.
const LOCK_FILE = path.join(DECK_DIR, 'deck.pid');
function claimLock() {
  try {
    const prev = Number(fs.readFileSync(LOCK_FILE, 'utf8'));
    if (prev && prev !== process.pid) {
      try { process.kill(prev, 0); } catch { fs.writeFileSync(LOCK_FILE, String(process.pid)); return true; }
      log(`another deck is already running as pid ${prev}; exiting`);
      return false;
    }
  } catch {}
  fs.writeFileSync(LOCK_FILE, String(process.pid));
  return true;
}
if (!claimLock()) process.exit(0);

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
        if (cb) cb(result === 'ok');
        continue;
      }
      if (line.startsWith('fg ')) {
        try { fgInfo = JSON.parse(line.slice(3)); } catch {}
        checkActiveTarget();
      } else if (line && !line.startsWith('ok ')) {
        log(`helper: ${line}`);
      }
    }
  });
  helper.stderr.on('data', d => log(`helper err: ${String(d).trim()}`));
  helper.on('exit', c => {
    log(`helper exit ${c}`);
    for (const cb of doneCallbacks.values()) cb(false);
    doneCallbacks.clear();
  });
  return helper;
}
// Commands that carry an id get a "done <id> ok|err" line from the macOS helper once they ran.
const doneCallbacks = new Map();
let doneSeq = 0;
function onDone(cb, timeoutMs = 60000) {
  const id = `d${++doneSeq}`;
  let fired = false;
  const once = ok => { if (!fired) { fired = true; doneCallbacks.delete(id); cb(ok); } };
  doneCallbacks.set(id, once);
  setTimeout(() => once(false), timeoutMs);
  return id;
}
function sendLocal(cmd) {
  try { sender().stdin.write(JSON.stringify(cmd) + '\n'); } catch (e) { log(`send failed: ${e.message}`); }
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
    st = new Store(log, 'local', null, pid);
  } else {
    const urlPath = pid === 'claude' ? '/snapshot' : `/snapshot?provider=${encodeURIComponent(pid)}`;
    st = new Store(log, host, () => {
      const r = remotes[host];
      return r ? request(r, 'GET', urlPath) : Promise.reject(new Error('remote removed'));
    }, pid);
  }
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
const cycleRunningOnly = () => String(loadConfig().pageCycle || 'all').toLowerCase() === 'running';
const cycleProviderIds = () => providerIds().filter(id => !cycleRunningOnly() || !runningApps || !(id in APP_NAMES) || runningApps.has(id));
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
const targetKey = () => `${activeProviderId()}:${activeHost()}`;

function exec(cmd, pid = activeProviderId(), host = activeHost()) {
  const payload = { ...cmd, target: pid };
  if (host === 'local') return sendLocal(payload);
  const r = remotes[host];
  if (!r) return;
  request(r, 'POST', '/cmd', payload).catch(e => log(`remote ${host} cmd failed: ${e.message}`));
}

function runAction(cmds, pid = activeProviderId(), host = activeHost()) {
  for (const c of cmds) exec(c, pid, host);
}

const openUrl = (url, pid = activeProviderId(), host = activeHost()) => exec({ op: 'open', url }, pid, host);

// ---------- deck state ----------
let deck = null;
let page = 0;
let tick = 0;
const lastSent = new Map();  // key index -> hash of the image last written
const downAt = new Map();    // "type:index" -> when it went down
const flash = new Map();     // key index -> { kind: 'ok'|'alert', until }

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
const sessionModel = () => (active().focused && active().focused.model) || '';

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
function currentEffort() {
  const prov = activeProvider();
  if (picksHeld(prov) && (picks[prov.id] || {}).effort) return picks[prov.id].effort;
  const recorded = active().focused && active().focused.effort;
  if (effortSent && effortSent.target === targetKey()) {
    if (recorded === effortSent.level || Date.now() - effortSent.at > 10000) effortSent = null;
    else return effortSent.level;
  }
  return recorded || prov.defaultEffort || 'high';
}

function sourceInfo() {
  const host = activeHost();
  const prov = activeProvider();
  const st = active();
  return {
    label: host === 'local' ? 'THIS PC' : host,
    remote: host !== 'local',
    forced: mode !== 'auto' && !isProviderMode(mode),
    online: st.online,
    providerLabel: prov.label,
    providerAccent: prov.accent,
    providerForced: isProviderMode(mode),
  };
}

// ---------- drawing ----------
function faceFor(k) {
  const st = active();
  const prov = activeProvider();
  const host = activeHost();
  switch (k.action) {
    case 'slot': {
      if (!st.online) return R.offlineFace(host);
      return R.slotFace(st.slot(k.slot + page * KM.slotsPerPage), tick);
    }
    case 'new': return R.commandFace('new', 'New');
    case 'approve': return R.commandFace('approve', 'Approve', { inactive: unavailable('approve') });
    case 'reject': return R.commandFace('reject', 'Reject', { inactive: unavailable('reject') });
    case 'ship': return R.commandFace('ship', 'Ship');
    case 'plan': return R.commandFace('plan', 'Plan');
    case 'voice': return R.commandFace('voice', 'Voice');
    case 'stop': return R.commandFace('stop', 'Stop');
    case 'model': return R.modelFace(shownModel(), picksHeld(prov) ? heldLabel(prov) : !!modelPick, prov);
    case 'effort': return R.effortFace(effortPick || currentEffort(), !!effortPick, tick, prov.effortsFor(picksHeld(prov) ? shownModel() : sessionModel()), prov.accent);
    case 'next': {
      const list = st.needsMe();
      const err = list.some(s => s.state === 'error');
      return R.commandFace('next', list.length ? 'Needs you' : 'All clear',
        list.length ? { accent: err ? R.COLORS.error : R.COLORS.input, badge: String(list.length) } : {});
    }
    case 'page': {
      const total = st.slots.filter(Boolean).length;
      return R.pageFace(page, total > KM.slotsPerPage ? 2 : 1, st.overflow, sourceInfo());
    }
    case 'project': {
      const name = st.projectName();
      const i = name ? st.projects.findIndex(p => p.name.toLowerCase() === name.toLowerCase()) : -1;
      return R.projectFace(name, Math.max(0, i), st.projects.length, st.needsMe(true).length, st.needsMe(false).length);
    }
    case 'blank': return R.frame('');
    default: return null;
  }
}

// Optional: keys that can do nothing right now are drawn under a black veil, so you can see at a
// glance what will act. config.json "dimUnavailable" sets the veil's opacity (0.6 is a good
// start); 0 or unset turns it off. Presses still go through: state can lag a moment, and hold
// actions (Reject held clears the message box) work regardless. Decided on every redraw from the
// session state the deck already keeps, so this adds no polling of its own.
function dimLevel() {
  const v = Number(loadConfig().dimUnavailable);
  return Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : 0;
}
function unavailable(action) {
  const st = active();
  if (!st.online) return false;
  const states = [...st.all.values()].map(s => s.state);
  switch (action) {
    case 'approve':
    case 'reject': return !states.includes('input');
    case 'stop': return !states.includes('working');
    case 'next': return st.needsMe().length === 0;
    case 'project': return st.projects.length === 0;
    default: return false;
  }
}
function dimIfUnavailable(svg, action) {
  const level = dimLevel();
  if (!level || !unavailable(action)) return svg;
  return svg.replace(/<\/svg>$/, `<rect width="100%" height="100%" fill="#000" opacity="${level}"/></svg>`);
}

// A pressed key gets a brief tint so you can see the deck registered it.
function flashOverlay(svg, kind) {
  const c = kind === 'alert' ? R.COLORS.error : R.COLORS.done;
  return svg.replace(/<\/svg>$/, `<rect width="100%" height="100%" fill="${c}" opacity="0.28"/></svg>`);
}

function stripFaceFor(action) {
  const prov = activeProvider();
  if (action === 'effort') {
    return R.stripFace('effort', {
      level: effortPick || currentEffort(),
      pending: !!effortPick || picksHeld(prov),
      efforts: prov.effortsFor(picksHeld(prov) ? shownModel() : sessionModel()),
      providerAccent: prov.accent,
    });
  }
  if (action === 'voice') {
    return R.stripFace('voice', { listening: isListening(), opening: opening.has(prov.id), tick, providerAccent: prov.accent });
  }
  return R.stripFace(action, { providerAccent: prov.accent });
}

// The three small screens above the grid: the two round buttons and the knob.
// ---------- hold mark ----------
// Keys with a hold carry a faint bar on the right; it lights while a press has become a hold,
// and fades again once the press passes the cancel time, where releasing does nothing.
const holdLit = new Set();        // "key:i" / "round:i" ids whose press is currently a hold
const holdTimers = new Map();     // id -> [lightTimer, cancelTimer]
const holdCancelMs = () => Math.max(KM.HOLD_MS + 500, Number(loadConfig().holdCancelMs) || 5000);
function holdColor(action, slot) {
  if (action === 'slot') return slot ? R.COLORS[slot.state] || R.HOLD_GREY : null;
  return R.KEY_BORDERS[action] || R.HOLD_GREY;
}
function withHoldMark(svg, action, id, slot, bright = false) {
  if (!hasHold(action)) return svg;
  const color = holdColor(action, slot);
  if (!color) return svg;
  const armed = holdLit.has(id);
  // Armed: the whole key goes amber until release (then the usual green flash) or cancel.
  if (armed) svg = svg.replace(/<\/svg>$/, `<rect width="100%" height="100%" fill="${R.COLORS.input}" opacity="0.32"/></svg>`);
  // A greyed-out key whose hold works shows its mark above the veil at the session slots' level.
  const rest = slot || bright ? R.HOLD_REST.slot : R.HOLD_REST.key;
  return R.holdMark(svg, color, armed, rest);
}
// Keys whose hold still does something while the key is greyed out (Reject held clears the
// message box even with nothing waiting): the key dims, but its hold mark is drawn on top, bright.
const HOLD_WORKS_GREYED = new Set(['reject']);
function holdStart(id, action) {
  if (!hasHold(action)) return;
  holdEnd(id);
  holdTimers.set(id, [
    setTimeout(() => { holdLit.add(id); draw(); }, KM.HOLD_MS),
    setTimeout(() => { holdLit.delete(id); draw(); }, holdCancelMs()),
  ]);
}
function holdEnd(id) {
  for (const t of holdTimers.get(id) || []) clearTimeout(t);
  holdTimers.delete(id);
  if (holdLit.delete(id)) draw();
}

function drawStrip() {
  if (!deck || !protocol.stripCount) return;
  for (let i = 0; i < Math.min(KM.strip.length, protocol.stripCount); i++) {
    const action = KM.strip[i];
    const round = KM.round.indexOf(action);
    let svg = stripFaceFor(action);
    if (round >= 0) svg = withHoldMark(svg, action, `round:${round}`);
    svg = dimIfUnavailable(svg, action);
    if (fireworks) svg = fireworks.applyStrip(svg, i);
    const key = `strip:${i}`;
    if (lastSent.get(key) === svg) continue;
    lastSent.set(key, svg);
    try {
      deck.setStripImage(i, protocol.encodeImage(svg, protocol.stripPx));
    } catch (e) { log(`strip ${i}: ${e.message}`); }
  }
}

function draw() {
  if (!deck) return;
  drawStrip();
  const now = Date.now();
  const st = active();
  for (const k of KM.keys) {
    let svg = faceFor(k);
    if (!svg) continue;
    const slot = k.action === 'slot' ? st.slot(k.slot + page * KM.slotsPerPage) : null;
    if (HOLD_WORKS_GREYED.has(k.action) && dimLevel() && unavailable(k.action)) {
      svg = withHoldMark(dimIfUnavailable(svg, k.action), k.action, `key:${k.index}`, slot, true);
    } else {
      svg = withHoldMark(svg, k.action, `key:${k.index}`, slot);
      svg = dimIfUnavailable(svg, k.action);
    }
    const f = flash.get(k.index);
    if (f) {
      if (f.until > now) svg = flashOverlay(svg, f.kind);
      else flash.delete(k.index);
    }
    if (fireworks) svg = fireworks.apply(svg, k.row, k.col);
    // Cheap change test: the SVG string is the face's identity.
    if (lastSent.get(k.index) === svg) continue;
    lastSent.set(k.index, svg);
    let image;
    try { image = protocol.encodeImage(svg); } catch (e) { log(`render key ${k.index}: ${e.message}`); continue; }
    deck.setKeyImage(k.index, image);
  }
}

function repaintAll() {
  lastSent.clear();
  draw();
}

let refreshing = false;
async function refreshAndDraw() {
  if (refreshing) return;
  refreshing = true;
  try {
    syncRemotes();
    await active().refresh();
    rememberLastUsed();
  } catch (e) { log(`refresh: ${e.stack || e}`); }
  refreshing = false;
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
  const prov = activeProvider();
  const cmds = prov.actions.jump
    ? prov.actions.jump(s)
    : (prov.jumpUrl(s) ? [{ op: 'open', url: prov.jumpUrl(s) }] : null);
  if (!cmds) { if (s) log(`no desktop id for ${s.key}`); return showAlert(i); }
  runAction(cmds);
  showOk(i);
}

function applyEffort(i) {
  clearTimeout(effortTimer);
  const prov = activeProvider();
  if (dictating(prov.id) && !picksHeld(prov) && effortPick) {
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
  runAction(prov.actions.applyEffort(level));
  effortSent = { target: targetKey(), level, at: Date.now() };
  log(`effort -> ${level} on ${targetKey()}`);
  if (i !== undefined) showOk(i);
  setTimeout(refreshAndDraw, 1500);
}

function applyModel(next, i) {
  const prov = activeProvider();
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
  return !prov.modelPickerOnly && appClosed(prov.id);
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

function onPress(k, heldMs) {
  const long = heldMs > KM.HOLD_MS;
  const st = active();
  const prov = activeProvider();
  const pid = prov.id;
  const host = activeHost();
  const i = k.index;
  switch (k.action) {
    case 'slot': {
      if (launching.has(pid)) { log(`slot: ${pid} is still opening`); showAlert(i); break; }
      const s = st.slot(k.slot + page * KM.slotsPerPage);
      if (long && s) { st.hide(s.key); log(`hide ${s.key}`); showOk(i); break; }
      jump(s, i);
      break;
    }
    case 'new': {
      if (appClosed(pid, host)) { startWithPicks(prov, st, false); showOk(i); break; }
      const cmds = prov.actions.newSession
        ? prov.actions.newSession(st.projectFolder(), st.projectName())
        : [{ op: 'open', url: prov.newUrl(st.projectFolder()) }];
      // Starting something may launch the app if it is closed.
      runAction(cmds.map(c => ({ ...c, launch: true })));
      showOk(i);
      break;
    }
    case 'approve': if (busyOpening(pid, i, host)) break; runAction(prov.actions.approve()); showOk(i); break;
    case 'reject': if (busyOpening(pid, i, host)) break; runAction(prov.actions.reject(long)); showOk(i); break;
    case 'stop': if (busyOpening(pid, i, host)) break; runAction(prov.actions.stop()); showOk(i); break;
    // Press once to start talking. Press again to send, or hold to send with extra time
    // for a long prompt's text to finish landing.
    case 'voice': {
      if (opening.has(pid)) { log(`voice: ${pid} is still opening`); showOk(i); break; }
      if (appClosed(pid, host)) {
        // Closed (it may have quit mid-dictation): one press opens it on a new session with the
        // stored model and effort, and starts dictation once it is ready.
        listeningByProvider[pid] = false;
        startWithPicks(prov, st, true);
        showOk(i);
        draw();
        break;
      }
      if (!listeningByProvider[pid]) {
        // Starting dictation may launch the app if it is closed.
        runAction(prov.actions.voiceToggle().map(c => ({ ...c, launch: true })), pid, host);
        listeningByProvider[pid] = true;
        log(`voice listening (${pid})`);
      } else {
        runAction(prov.actions.voiceToggle(), pid, host);
        listeningByProvider[pid] = false;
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
            runAction(cmds, pid, host);
          }, wait);
        } else {
          sendingUntil[sendKey] = Date.now() + wait + 500;
          setTimeout(() => runAction(prov.actions.voiceSend(), pid, host), wait);
        }
        log(`voice sent (${pid}), Enter in ${wait}ms${long ? ' (held)' : ''}`);
      }
      showOk(i);
      draw();
      break;
    }
    case 'ship': if (busyOpening(pid, i, host)) break; runAction(prov.actions.ship()); showOk(i); break;
    case 'plan': if (busyOpening(pid, i, host)) break; runAction(prov.actions.plan(long)); showOk(i); break;
    case 'model': {
      if (prov.modelPickerOnly && prov.actions.openModelSelector) {
        runAction(prov.actions.openModelSelector());
        log(`open model selector on ${targetKey()}`);
        showOk(i);
        break;
      }
      const models = prov.modelsList(loadConfig());
      if (!models.length) { showAlert(i); break; }
      const curModel = shownModel();
      let cur = models.findIndex(m => String(m).toLowerCase() === String(curModel).toLowerCase());
      if (cur === -1) cur = models.findIndex(m => prov.modelFamily(m) === prov.modelFamily(curModel));
      const def = typeof prov.defaultModel === 'function' ? prov.defaultModel() : prov.defaultModel;
      const next = long ? (def || models[0]) : models[(cur + 1) % models.length];
      applyModel(next, i);
      break;
    }
    case 'next': {
      if (launching.has(pid)) { log(`next: ${pid} is still opening`); showAlert(i); break; }
      const list = st.needsMe();
      // Jump to whoever waited longest, if anyone, then scroll the chat on screen to the bottom
      // (where the waiting message is), after the jump has had time to land.
      if (list.length) jump(list[0], i); else showOk(i);
      const cmds = prov.actions.scrollBottom && prov.actions.scrollBottom();
      if (cmds) setTimeout(() => runAction(cmds, pid, host), list.length ? 600 : 0);
      break;
    }
    case 'page':
      if (long) cycleMode(); else page = page ? 0 : 1;
      repaintAll();
      showOk(i);
      break;
    case 'project':
      if (long) st.clearProject(); else st.cycleProject();
      page = 0;
      log(`project -> ${st.projectName() || 'all'} on ${targetKey()}`);
      repaintAll();
      showOk(i);
      break;
    case 'effort':
      if (prov.modelPickerOnly && prov.actions.openModelSelector) {
        runAction(prov.actions.openModelSelector());
        showOk(i);
      } else if (effortPick) {
        applyEffort(i);
      } else {
        showOk(i);
      }
      break;
    default: break;
  }
  setTimeout(refreshAndDraw, 50);
}

function onKnob(delta) {
  const prov = activeProvider();
  if (prov.modelPickerOnly) return;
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

// ---------- foreground-driven switching ----------
let lastTarget = targetKey();
function checkActiveTarget() {
  const matched = matchProvider(fgInfo);
  if (matched) lastProvider = matched;
  const now = targetKey();
  if (now !== lastTarget) {
    log(`deck target -> ${now} (${fgInfo.proc}: ${fgInfo.title})`);
    lastTarget = now;
    page = 0;
    effortPick = null;
    effortDeferred = null;
    clearTimeout(effortTimer);
    modelPick = null;
    repaintAll();
    refreshAndDraw();
  }
}

// ---------- connect, and reconnect when the pad comes back ----------
// ---------- easter egg: fireworks ----------
// Fireworks across the keys and the strip for 15 s, drawn in front of the faces so their state
// stays readable. Set off by a gesture binding (by default: the knob pressed three times).
let fireworks = null;
let fireworksTimer = null;
let fireworksBusy = false;
function startFireworks() {
  if (!deck) return;
  fireworks = new Fireworks(KM.cols, KM.rows, 15000, Math.min(KM.strip.length, protocol.stripCount || 0));
  clearInterval(fireworksTimer);
  log('fireworks!');
  fireworksTimer = setInterval(() => {
    if (!fireworks || !deck) return;
    if (!fireworks.active) {
      clearInterval(fireworksTimer);
      fireworks = null;
      repaintAll();
      return;
    }
    // One frame at a time: the next waits until the pad has taken the last one.
    if (fireworksBusy) return;
    fireworks.step();
    fireworksBusy = true;
    draw();
    Promise.resolve(deck.queue).then(() => { fireworksBusy = false; }, () => { fireworksBusy = false; });
  }, 120);
}

// ---------- gestures ----------
// Every control (grid keys, round buttons, knob press) can tell four gestures apart: a single
// press, a double press, a triple press, and a long press (held past the hold time, let go before
// the hold is cancelled). A single and a long press do what they always did; config.json
// "gestures" binds any of the four, per action, to another action or to "fireworks", e.g.
// { "gestures": { "knob": { "triple": "fireworks" }, "plan": { "double": "ship" } } }.
// Only a control with a double or triple binding waits to count taps, so all the others still
// act the instant they are released.
const DEFAULT_GESTURES = { knob: { triple: 'fireworks' } };
const TAP_NAMES = { 1: 'single', 2: 'double', 3: 'triple' };
const tapWindow = () => Number(loadConfig().tapWindowMs ?? 350);
function gestureBindings(action) {
  const own = (loadConfig().gestures || {})[action] || {};
  return { ...(DEFAULT_GESTURES[action] || {}), ...own };
}
// Whether a control has a long press: its own hold action, or one bound in config.
const hasHold = action => KM.HOLD_ACTIONS.has(action) || !!gestureBindings(action).long;
function runBinding(name, k) {
  if (name === 'fireworks') return startFireworks();
  if (name === 'none') return undefined;
  return onPress({ ...k, action: name }, 0);
}
function fire(k, gesture, held = 0) {
  const b = gestureBindings(k.action);
  log(`gesture ${gesture} on ${k.action}${b[gesture] ? ` -> ${b[gesture]}` : ''} [${targetKey()}]`);
  if (b[gesture]) return runBinding(b[gesture], k);
  return onPress(k, held);
}
// A tap count a control has no binding for falls back to the nearest one below it that it has:
// a triple on a key with only single and double is a double; a double on a single-only key is
// one single press.
function tapGesture(b, count) {
  for (let c = Math.min(count, 3); c > 1; c--) if (b[TAP_NAMES[c]]) return TAP_NAMES[c];
  return 'single';
}
// Taps count while they come within tapWindowMs of each other. A control acts as soon as it
// reaches its highest bound count (at once for a single-only key), and further taps in the same
// run are absorbed; below that, it acts when the run ends.
const taps = new Map(); // control -> { count, timer, fired }
function tap(id, k) {
  const b = gestureBindings(k.action);
  const most = b.triple ? 3 : b.double ? 2 : 1;
  const t = taps.get(id) || { count: 0, timer: null, fired: false };
  clearTimeout(t.timer);
  t.count++;
  if (!t.fired && t.count >= most) {
    t.fired = true;
    fire(k, tapGesture(b, t.count));
  } else if (t.fired) {
    log(`extra tap on ${k.action} absorbed`);
  }
  t.timer = setTimeout(() => {
    taps.delete(id);
    if (!t.fired) fire(k, tapGesture(b, t.count));
  }, tapWindow());
  taps.set(id, t);
}

function wire(d) {
  const actionOf = (kind, index) => (kind === 'round' ? KM.round[index] : KM.keys[index] && KM.keys[index].action);
  d.on('down', (kind, index) => {
    downAt.set(`${kind}:${index}`, Date.now());
    holdStart(`${kind}:${index}`, actionOf(kind, index));
  });
  d.on('up', (kind, index) => {
    const id = `${kind}:${index}`;
    const held = Date.now() - (downAt.get(id) || Date.now());
    downAt.delete(id);
    holdEnd(id);
    const k = kind === 'round'
      ? { index: -1 - index, action: KM.round[index] || 'blank', slot: null }
      : KM.keys[index];
    if (!k) { log(`press on unmapped key ${id}`); return; }
    const where = kind === 'round' ? `round ${index + 1}` : `key ${index + 1} (r${k.row + 1}c${k.col + 1})`;
    log(`press ${where} -> ${k.action}${k.slot !== null ? ` #${k.slot + 1}` : ''}${held > KM.HOLD_MS ? ' HOLD' : ''} ${held}ms [${targetKey()}]`);
    if (hasHold(k.action) && held > holdCancelMs()) {
      log(`hold cancelled on ${k.action} (${held}ms)`);
      return;
    }
    if (held > KM.HOLD_MS) {
      // A long press never turns into a tap: it runs the hold, or does nothing.
      clearTimeout((taps.get(id) || {}).timer);
      taps.delete(id);
      if (hasHold(k.action)) fire(k, 'long', held);
      else log(`no long press on ${k.action}`);
      return;
    }
    tap(id, k);
  });
  d.on('knob', onKnob);
  // The knob's press is a control like the others. Some firmware reports its release and some
  // does not: until a release has been seen, every press counts as a tap straight away; once one
  // has, a press is timed from down to up, so the knob gets a long press too.
  const knobK = { index: 'knob', action: 'knob', slot: null };
  let knobDownAt = 0;
  let knobReleases = false;
  d.on('knobPress', () => {
    knobDownAt = Date.now();
    if (knobReleases) holdStart('knob', 'knob');
    else tap('knob', knobK);
  });
  d.on('knobRelease', () => {
    if (!knobReleases) { knobReleases = true; log('the knob reports releases'); return; }
    const held = Date.now() - knobDownAt;
    holdEnd('knob');
    if (hasHold('knob') && held > holdCancelMs()) { log(`hold cancelled on knob (${held}ms)`); return; }
    if (held > KM.HOLD_MS) {
      if (hasHold('knob')) fire(knobK, 'long', held);
      else log('no long press on knob');
    } else tap('knob', knobK);
  });
  d.on('disconnected', () => {
    log('pad disconnected; waiting for it to come back');
    try { d.close(); } catch {}
    deck = null;
    lastSent.clear();
    setTimeout(connect, 2000);
  });
}

async function connect() {
  if (deck) return;
  if (!protocol) {
    log('src/protocol.js is missing, so the pad cannot be driven yet');
    return;
  }
  if (!isPresent()) { setTimeout(connect, 3000); return; }
  try {
    const d = new Deck(protocol, log);
    wire(d);                 // before open, so no early event is missed
    await d.open();          // sends MOD software mode, then wakes and clears the pad
    deck = d;
    R.setKeySize(d.keyPx);   // brightness and the first clear happen inside open()
    if (process.platform !== 'darwin') sendLocal({ op: 'fg' });
    repaintAll();
    refreshAndDraw();
    log(`deck ready: ${d.keyCount} keys at ${d.keyPx}px, slots ${protocol.slotScheme}${protocol.learned ? ', learned input map' : ''}`);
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
        try { setRunningApps(JSON.parse(line.slice(5))); } catch {}
        continue;
      }
      if (!line.startsWith('fg ')) continue;
      try { fgInfo = JSON.parse(line.slice(3)); } catch { continue; }
      log(`front app: ${fgInfo.proc}`);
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
  draw();
}, 600);
setInterval(refreshAndDraw, 1500);

// ---------- menu bar (macOS) ----------
// A small Swift helper shows the deck's icon in the menu bar, with launch at login, the config
// file and quit. It is built from src/menubar/DeckMenu.swift on first run (and whenever the
// source is newer), and lives as long as the deck: it quits when its stdin closes.
let menubar = null;
function startMenubar() {
  if (process.platform !== 'darwin' || loadConfig().menubar === false) return;
  const src = path.join(__dirname, 'menubar', 'DeckMenu.swift');
  const bin = path.join(DECK_DIR, 'menubar', 'DeckMenu');
  const stale = () => {
    try { return fs.statSync(bin).mtimeMs < fs.statSync(src).mtimeMs; } catch { return true; }
  };
  // A fresh copy of the sample config next to config.json, for Open Sample Config.
  const example = path.join(DECK_DIR, 'config.example.json');
  try { fs.copyFileSync(path.join(__dirname, '..', 'config.example.json'), example); } catch (e) { log(`sample config: ${e.message}`); }
  const launch = () => {
    const label = process.env.XPC_SERVICE_NAME === 'com.vibecontroller.deck' ? ['--label', 'com.vibecontroller.deck'] : [];
    menubar = spawn(bin, ['--config', path.join(DECK_DIR, 'config.json'), '--example', example, ...label], { stdio: ['pipe', 'pipe', 'pipe'] });
    menubar.stdout.on('data', d => {
      for (const line of String(d).split('\n')) if (line.trim() === 'quit') quitAll();
    });
    menubar.stderr.on('data', d => log(`menubar err: ${String(d).trim()}`));
    menubar.on('error', e => log(`menubar failed: ${e.message}`));
    menubar.on('exit', c => { if (!shuttingDown) log(`menubar exit ${c}`); menubar = null; });
    log('menubar started');
  };
  if (!stale()) return launch();
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  log('menubar: building');
  execFile('/usr/bin/swiftc', ['-O', '-o', bin, src], { timeout: 180000 }, err => {
    if (err) { log(`menubar build failed: ${String(err.message).split('\n')[0]}`); return; }
    launch();
  });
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
connect();
startMenubar();
