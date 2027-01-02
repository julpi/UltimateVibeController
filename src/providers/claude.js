// Claude Code desktop provider: session records, hook states, deep links, models, keystrokes.
const fs = require('fs');
const os = require('node:os');
const path = require('path');
const { LOCAL, ROAMING: APPDATA, CLAUDE_HOME, CLAUDE_LOGS, IS_MAC } = require('../platform');
const { STATE_DIR, DAY, loadConfig, readJson, projectRoot } = require('../store');
const { projectOf } = require('../claude-project');

const { createOpenChat } = require('../open-chat');

const PROJECTS_DIR = path.join(CLAUDE_HOME, 'projects');

// Claude's shortcuts, as SendKeys strings (^ Ctrl, + Shift, % Alt/Option, # Cmd on macOS).
// On macOS, Claude ignores Ctrl+Enter and Esc on tool cards and swallows the first Cmd+Enter
// after a card appears, so approve sends Cmd+Enter twice, 450 ms apart.
const SHORTCUTS = IS_MAC
  ? { approve: '#{ENTER}{WAIT 450}#{ENTER}', reject: '#.', stop: '{ESC}', clear: '#a{BACKSPACE}', dictate: '#d' }
  : { approve: '^{ENTER}', reject: '{ESC}', stop: '{ESC}', clear: '^a{BACKSPACE}', dictate: '^d' };

// Optional per-machine overrides in config.json, e.g. { "claudeShortcuts": { "dictate": "%#d" } },
// for when the app's shortcuts were changed in its settings. Read on every press, so no restart is needed.
const key = name => ((loadConfig().claudeShortcuts || {})[name]) || SHORTCUTS[name];

const MODELS = ['opus', 'sonnet', 'haiku', 'fable'];
const MODEL_TINT = { opus: '#a78bfa', sonnet: '#38bdf8', haiku: '#34d399', fable: '#fb923c' };
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

// The session record stores a full id like "claude-opus-5" or "claude-sonnet-5-5".
const modelFamily = id => MODELS.find(m => String(id || '').toLowerCase().includes(m)) || '';

// "claude-opus-5" -> "opus 5", "claude-sonnet-5-5" -> "sonnet 5.5".
function modelLabel(id) {
  const s = String(id || '').toLowerCase();
  const fam = modelFamily(s);
  if (!fam) return s ? s.replace(/^claude-/, '').slice(0, 12) : '?';
  const ver = (s.split(fam)[1] || '').replace(/^[-_]/, '').replace(/[-_]/g, '.');
  return ver ? `${fam} ${ver}` : fam;
}

// The Store (MSIX) build of Claude redirects its AppData writes, and those of the hooks it runs,
// into %LOCALAPPDATA%\Packages\<Claude package>\LocalCache. Look in both places.
function claudePackages() {
  if (IS_MAC) return [];
  try {
    return fs.readdirSync(path.join(LOCAL, 'Packages')).filter(d => /claude/i.test(d)).map(d => path.join(LOCAL, 'Packages', d, 'LocalCache'));
  } catch { return []; }
}
function desktopRoots() {
  return [path.join(APPDATA, 'Claude', 'claude-code-sessions'), ...claudePackages().map(p => path.join(p, 'Roaming', 'Claude', 'claude-code-sessions'))];
}
function stateDirs() {
  return [STATE_DIR, ...claudePackages().map(p => path.join(p, 'Local', 'ClaudeDeck', 'state'))];
}

// Claude Code appends to the session transcript all through a turn, so a fresh mtime means "working".
// It is kept under the folder the session began in, which is not always the one it is in now.
const mtime = file => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
const movedCache = new Map(); // session id -> { file, at }, for transcripts not under the session's folder
function transcript(cwd, cliSessionId) {
  if (!cwd || !cliSessionId) return { file: '', tm: 0 };
  const name = `${cliSessionId}.jsonl`;
  const file = path.join(PROJECTS_DIR, String(cwd).replace(/[^A-Za-z0-9]/g, '-'), name);
  const tm = mtime(file);
  if (tm) return { file, tm };
  let hit = movedCache.get(cliSessionId);
  if (!hit || (hit.file ? !mtime(hit.file) : Date.now() - hit.at > 60e3)) {
    let dirs = [];
    try { dirs = fs.readdirSync(PROJECTS_DIR); } catch {}
    hit = { file: dirs.map(d => path.join(PROJECTS_DIR, d, name)).find(mtime) || '', at: Date.now() };
    movedCache.set(cliSessionId, hit);
  }
  return { file: hit.file, tm: hit.file ? mtime(hit.file) : 0 };
}

// When you interrupted the turn, or dismissed the card it waited on, if that is the last thing in
// the transcript; else 0. None of the hooks the deck installs runs
// then, so the last hook state would stand.
const INTERRUPTED = '[Request interrupted by user';
const TAIL = 256 * 1024;
const interruptCache = new Map(); // file -> { tm, at }
function interruptedAt({ file, tm }) {
  if (!tm) return 0;
  const hit = interruptCache.get(file);
  if (hit && hit.tm === tm) return hit.at;
  let at = 0;
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, TAIL));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    const tail = buf.toString('utf8');
    for (const l of tail.includes(INTERRUPTED) ? tail.split('\n').reverse() : []) {
      let j;
      try { j = JSON.parse(l); } catch { continue; } // the first line of the tail may be cut
      if (!j || (j.type !== 'user' && j.type !== 'assistant') || j.isSidechain) continue;
      const c = j.message && j.message.content;
      const said = typeof c === 'string' ? c : ((Array.isArray(c) && c.find(b => b.type === 'text')) || {}).text;
      if (j.type === 'user' && String(said || '').startsWith(INTERRUPTED)) at = Date.parse(j.timestamp) || 0;
      break;
    }
  } catch {} finally { if (fd !== undefined) fs.closeSync(fd); }
  interruptCache.set(file, { tm, at });
  return at;
}

// Desktop session records are 50-100 KB each and there can be hundreds. Parse only changed files.
const recordCache = new Map(); // file -> { mtimeMs, rec }
function desktopRecords(sinceMs) {
  const out = [];
  for (const root of desktopRoots()) {
    let accounts = [];
    try { accounts = fs.readdirSync(root); } catch { continue; }
    for (const a of accounts) {
      let orgs = [];
      try { orgs = fs.readdirSync(path.join(root, a)); } catch { continue; }
      for (const o of orgs) {
        const dir = path.join(root, a, o);
        let files = [];
        try { files = fs.readdirSync(dir); } catch { continue; }
        for (const f of files) {
          if (!f.startsWith('local_') || !f.endsWith('.json')) continue;
          const file = path.join(dir, f);
          let st;
          try { st = fs.statSync(file); } catch { continue; }
          if (st.mtimeMs < sinceMs) continue;
          const hit = recordCache.get(file);
          if (hit && hit.mtimeMs === st.mtimeMs) { out.push(hit.rec); continue; }
          const j = readJson(file);
          if (!j || !j.sessionId) continue;
          const rec = {
            id: j.sessionId,
            cliSessionId: j.cliSessionId || '',
            title: j.title || '',
            cwd: j.cwd || '',
            root: projectRoot(j.originCwd || j.cwd, j.gitAnchors),
            archived: !!j.isArchived,
            effort: j.effort || '',
            // Full id, e.g. "claude-opus-5". The deck shortens it for display.
            model: j.model || '',
            createdAt: j.createdAt || 0,
            lastActivityAt: j.lastActivityAt || 0,
            lastFocusedAt: j.lastFocusedAt || 0,
            latestUserFrameAt: j.latestUserFrameAt || 0,
            completedTurns: j.completedTurns || 0,
            // A thread of a Claude project that has a coordinator chat (claude-project.js reads which).
            projectThread: !!(j.remoteControlSpawn && j.remoteControlSpawn.projectThreadChild),
            summary: j.postTurnSummary ? { status_category: j.postTurnSummary.status_category, status_detail: j.postTurnSummary.status_detail, needs_action: j.postTurnSummary.needs_action } : null,
            summaryFresh: !!(j.postTurnSummary && j.postTurnSummaryFor && j.postTurnSummaryFor === j.lastAssistantUuid),
          };
          recordCache.set(file, { mtimeMs: st.mtimeMs, rec });
          out.push(rec);
        }
      }
    }
  }
  return out;
}

// The chat on screen in the app (open-chat.js).
const openChat = createOpenChat([CLAUDE_LOGS, ...claudePackages().map(p => path.join(p, 'Roaming', 'Claude', 'logs'))]);

function hookStates() {
  const byKey = new Map();
  for (const dir of stateDirs()) {
    let files = [];
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const j = readJson(path.join(dir, f));
      // Ignore state files written by other providers (e.g. Codex).
      if (!j || !j.key || (j.agent && j.agent !== 'claude')) continue;
      if (!(byKey.get(j.key) && byKey.get(j.key).at >= j.at)) byKey.set(j.key, j);
    }
  }
  return [...byKey.values()];
}

// `claude rc` sessions. Claude Code keeps a small file per running process, with the session's name
// and what it is doing. That file says which rc sessions run; the state files of the deck-link
// plugin add detail. So a session that started before the plugin was installed, or in a folder
// without it, is on the deck too, though its keys cannot drive it.
const SESSIONS_DIR = path.join(CLAUDE_HOME, 'sessions');
const LIVE_STATES = { busy: 'working', waiting: 'input' };
// "[m4-max] Fix the login page": the host says nothing on a deck that shows only this Mac.
const liveTitle = live => String(live.name || '').replace(/^\[[^\]]*\]\s*/, '');
// Remote Control's own sessions: not Claude Desktop's (they have a host session), not a terminal
// session with remote control on (`cli`), not a script's `claude -p` (no bridge).
const isRc = j => !!(j && j.pid && j.sessionId && j.bridgeSessionId && !j.hostSessionId && j.entrypoint === 'sdk-cli');
function running(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}
function liveRc() {
  let files = [];
  try { files = fs.readdirSync(SESSIONS_DIR); } catch { return new Map(); }
  const list = files.filter(f => /^\d+\.json$/.test(f)).map(f => readJson(path.join(SESSIONS_DIR, f)));
  return new Map(list.filter(j => isRc(j) && running(j.pid)).map(j => [j.sessionId, j]));
}
function withLive(hooks, live) {
  const out = [];
  const known = new Set();
  for (const h of hooks) {
    if (!h.linked) { out.push(h); continue; }
    const l = live.get(h.cliSessionId);
    if (!l) { out.push(h.pid && !running(h.pid) ? { ...h, state: 'ended' } : h); continue; }
    if (h.at < l.startedAt) continue; // from an earlier run of this session
    known.add(h.cliSessionId);
    out.push({ ...h, remoteId: l.bridgeSessionId, title: liveTitle(l), busy: l.status === 'busy', live: true });
  }
  for (const [id, l] of live) {
    if (known.has(id)) continue;
    out.push({
      agent: 'claude', key: `rc_${id}`, linked: true, live: true, hostSessionId: '', cliSessionId: id, remoteId: l.bridgeSessionId, pid: l.pid,
      cwd: l.cwd || '', title: liveTitle(l), state: LIVE_STATES[l.status] || 'idle', busy: l.status === 'busy',
      at: l.statusUpdatedAt || l.startedAt || 0,
    });
  }
  return out;
}

const claudeProject = (r, file) => (r.projectThread ? projectOf(r.id, file) : null);

function snapshot(cfg = loadConfig()) {
  const now = Date.now();
  const since = now - Math.max(cfg.windowHours * 3600 * 1000, cfg.projectDays * DAY);
  const records = desktopRecords(since).map(r => {
    if (now - r.lastActivityAt >= cfg.windowHours * 3600 * 1000 + DAY) return r;
    const t = transcript(r.cwd, r.cliSessionId);
    return { ...r, tm: t.tm, interruptedAt: interruptedAt(t), claudeProject: claudeProject(r, t.file) };
  });
  return { now, host: process.env.COMPUTERNAME || os.hostname(), provider: 'claude', records, hooks: withLive(hookStates(), liveRc()), openChat: openChat.read() };
}

// Where this PC keeps things, for troubleshooting a remote PC without file access. Paths and counts only.
function diagnose() {
  const count = dir => { try { return fs.readdirSync(dir).length; } catch { return -1; } };
  const settings = path.join(CLAUDE_HOME, 'settings.json');
  let hooked = false;
  try { hooked = fs.readFileSync(settings, 'utf8').includes('claude-deck-hook'); } catch {}
  return {
    host: process.env.COMPUTERNAME || os.hostname(), node: process.version, appdata: APPDATA, localappdata: LOCAL,
    claudePackages: claudePackages(),
    desktopRoots: desktopRoots().map(d => ({ dir: d, entries: count(d) })),
    stateDirs: stateDirs().map(d => ({ dir: d, entries: count(d) })),
    projectsDir: { dir: PROJECTS_DIR, entries: count(PROJECTS_DIR) },
    settingsHasDeckHooks: hooked,
    hookFileExists: fs.existsSync(path.join(CLAUDE_HOME, 'hooks', 'claude-deck-hook.mjs')),
  };
}

function matchesWindow(fg) {
  if (!fg || !fg.proc) return false;
  if (!/^claude$/i.test(fg.proc)) return false;
  // Windows reports the install folder (AnthropicClaude), macOS the app bundle.
  return !fg.path || /AnthropicClaude|\/Claude\.app$/i.test(fg.path);
}

module.exports = {
  id: 'claude',
  label: 'CLAUDE',
  accent: '#d97757',
  efforts: EFFORTS,
  defaultEffort: 'high',
  models: MODELS,
  defaultModel: 'opus',
  modelTint: MODEL_TINT,
  modelFamily,
  modelLabel,
  modelsList: () => MODELS,
  effortsFor: () => EFFORTS,
  matchesWindow,
  snapshot,
  openChat: () => openChat.read(),
  openChatsPassed: () => openChat.passed(),
  openChatSure: () => openChat.sure(),
  openChatWhere: () => openChat.where(),
  openChatCertain: () => openChat.certain(),
  diagnose,
  // An rc session is on claude.ai, where the app can show it. This link is the one the app's own Dock
  // menu uses; it is not documented, and the app ignores one it does not know.
  jumpUrl: s => (s && s.hostId ? `claude://code/continue?session=${encodeURIComponent(s.hostId)}`
    : s && /^(session|cse)_\w+$/.test(s.remoteId || '') ? `claude://code/${s.remoteId}` : null),
  // The chat of a project that has one, with its coordinator.
  projectUrl: id => `claude://claude.ai/code/project/${encodeURIComponent(id)}`,
  // /model and /effort are plain commands in a new session, so New and Voice on a closed app can
  // apply the stored picks (see startWithPicks in main.js).
  picksOnNewSession: true,
  newUrl: folder => (folder ? `claude://code/new?folder=${encodeURIComponent(folder)}` : 'claude://code/new'),
  actions: {
    jump: s => (s && s.hostId ? [{ op: 'open', url: `claude://code/continue?session=${encodeURIComponent(s.hostId)}` }] : null),
    newSession: folder => [{ op: 'open', url: folder ? `claude://code/new?folder=${encodeURIComponent(folder)}` : 'claude://code/new' }],
    approve: () => [{ op: 'keys', keys: key('approve') }],
    reject: long => [{ op: 'keys', keys: long ? key('clear') : key('reject') }],
    stop: () => [{ op: 'keys', keys: key('stop') }],
    voiceToggle: () => [{ op: 'keys', keys: key('dictate') }],
    voiceSend: () => [{ op: 'keys', keys: '{ENTER}' }],
    // The spoken conversation. The app has no shortcut or link for it, so the macOS helper presses
    // its button (call-button-mac.jxa).
    voiceCall: IS_MAC ? () => [{ op: 'call' }] : undefined,
    // Needs you: scroll the chat to its latest message. Off unless claudeShortcuts.bottom is set,
    // since no reliable key is known (End does nothing while the message box has focus).
    scrollBottom: () => (key('bottom') ? [{ op: 'keys', keys: key('bottom') }] : null),
    ship: () => [{ op: 'type', text: 'push', enter: true }],
    plan: long => [{ op: 'type', text: long ? '/code-review' : '/plan', enter: true }],
    applyModel: next => [{ op: 'type', text: `/model ${next}`, enter: true }],
    applyEffort: level => [{ op: 'type', text: `/effort ${level}`, enter: true }],
  },
};
