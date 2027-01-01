// Claude Deck hook. Claude Code runs this on session events and pipes the event JSON on stdin.
// It writes one small state file per session for the VSD Craft plugin to read.
// It must never fail or slow Claude down, so every error is swallowed.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Same folder as src/platform.js DECK_DIR. This file is copied to ~/.claude/hooks, so it cannot import it.
const LOCAL = process.platform === 'darwin'
  ? path.join(os.homedir(), 'Library', 'Application Support')
  : process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '.', 'AppData', 'Local');
const STATE_DIR = path.join(LOCAL, 'ClaudeDeck', 'state');

// Tools that stop and wait for the user in the desktop app.
const WAITING_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);

// Cards still open in the session. Other calls, a subagent's too, go on and end beside an open card,
// so an event that says "working" only counts once no card is left.
const SAME_BATCH_MS = 2000;
const CLOSES_ALL = new Set(['SessionStart', 'UserPromptSubmit', 'Stop', 'StopFailure', 'SessionEnd']);
function openAsks(prev, ev, next, now) {
  const name = ev.hook_event_name;
  if (CLOSES_ALL.has(name)) return [];
  const tool = ev.tool_name || '';
  const agent = ev.agent_id || '';
  const waits = WAITING_TOOLS.has(tool);
  // A permission request has no call id, so the call is known by its input. Your answer changes the
  // input of a question or a plan, but an agent has only one of those open.
  const call = waits ? '' : createHash('sha1').update(JSON.stringify(ev.tool_input ?? null)).digest('hex').slice(0, 12);
  const same = a => a.tool === tool && a.agent === agent && a.call === call;
  const asks = Array.isArray(prev.asks) ? prev.asks : [];
  if (name === 'PermissionRequest' || (name === 'PreToolUse' && waits)) {
    return [...asks.filter(a => !(waits && same(a))), { tool, agent, call, detail: next.detail, at: now }];
  }
  // Rejecting with words tells no hook. The agent's next call does: later than those that began with it.
  if (name === 'PreToolUse') return asks.filter(a => a.agent !== agent || now - a.at < SAME_BATCH_MS);
  if (next && next.state === 'working') {
    const i = asks.findIndex(same);
    return i === -1 ? asks : asks.filter((_, n) => n !== i);
  }
  return asks;
}

// Hooks of one session can run at the same moment, and each reads the file before it writes it.
// A folder is the lock: only one can make it. One left by a killed hook is taken over; a hook that
// waits too long goes on without it.
const LOCK_STALE_MS = 3000;
function locked(file, fn) {
  const lock = `${file}.lock`;
  const until = Date.now() + 2000;
  let mine = false;
  while (!mine && Date.now() < until) {
    try { fs.mkdirSync(lock); mine = true; } catch (e) {
      if (e.code !== 'EEXIST') break;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) { fs.rmdirSync(lock); continue; } } catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try { fn(); } finally { if (mine) try { fs.rmdirSync(lock); } catch {} }
}

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

function stateFor(ev) {
  switch (ev.hook_event_name) {
    case 'SessionStart': return { state: 'idle' };
    case 'UserPromptSubmit': return { state: 'working' };
    case 'PreToolUse': return WAITING_TOOLS.has(ev.tool_name) ? { state: 'input', detail: ev.tool_name } : null;
    case 'PostToolUse':
    case 'PostToolUseFailure':
    case 'PermissionDenied': return { state: 'working' };
    case 'PermissionRequest': return { state: 'input', detail: `Allow ${ev.tool_name || 'tool'}?` };
    case 'Notification': {
      const t = ev.notification_type || '';
      const msg = String(ev.message || '');
      if (t === 'permission_prompt' || t === 'elicitation_dialog' || (!t && /permission/i.test(msg))) {
        return { state: 'input', detail: msg.slice(0, 120) };
      }
      return null; // idle_prompt and others: the turn already ended
    }
    case 'Stop': return { state: 'stopped' };
    case 'StopFailure': return { state: 'error', detail: String(ev.error || ev.message || 'API error').slice(0, 120) };
    case 'SessionEnd': return { state: 'ended', detail: ev.reason || '' };
    default: return null;
  }
}

try {
  const raw = readStdin();
  const ev = raw ? JSON.parse(raw) : {};
  const entry = process.env.CLAUDE_CODE_ENTRYPOINT || '';
  // Skip headless SDK and -p runs started by scripts: only desktop and interactive CLI sessions belong on the deck.
  const tracked = entry === 'claude-desktop' || entry === 'cli' || entry === '';
  let next = tracked && ev.session_id ? stateFor(ev) : null;
  if (next || (tracked && ev.session_id && ev.hook_event_name === 'PreToolUse')) {
    const hostId = process.env.CLAUDE_CODE_HOST_SESSION_ID || '';
    const key = /^local_[A-Za-z0-9-]+$/.test(hostId) ? hostId : `cli_${ev.session_id}`;
    const file = path.join(STATE_DIR, `${key}.json`);
    fs.mkdirSync(STATE_DIR, { recursive: true });
    locked(file, () => {
      const now = Date.now();
      let prev = {};
      try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
      const asks = openAsks(prev, ev, next, now);
      if (!next && asks.length < (prev.asks || []).length) next = { state: 'working' };
      if (next && next.state === 'working' && asks.length) next = { state: 'input', detail: asks[0].detail };
      // Async hooks can finish out of order. Keep the newest event.
      if (next && !(prev.at > now)) {
        const out = {
          agent: 'claude',
          key,
          hostSessionId: key.startsWith('local_') ? key : '',
          cliSessionId: ev.session_id,
          cwd: ev.cwd || prev.cwd || '',
          entrypoint: entry,
          state: next.state,
          detail: next.detail || '',
          event: ev.hook_event_name,
          prompt: ev.hook_event_name === 'UserPromptSubmit' ? String(ev.prompt || '').slice(0, 200) : (prev.prompt || ''),
          firstPrompt: prev.firstPrompt || (ev.hook_event_name === 'UserPromptSubmit' ? String(ev.prompt || '').slice(0, 200) : ''),
          at: now,
          ...(asks.length ? { asks } : {}),
        };
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(out));
        fs.renameSync(tmp, file);
      }
    });
  }
} catch {}
process.exit(0);
