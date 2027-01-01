// The deck's side of a `claude rc` session, run by the deck-link plugin's hooks and its module:
//
//   event        (command hook) writes the session's state file, as claude-deck-hook.mjs does
//   permission   (command hook) asks the deck about one permission request and waits for a press
//   bridge       (spawned by register.js) keeps a line open to the deck and prints its commands
//   tell         (run by register.js) passes the deck one message: how a command went, or that the
//                session is busy, waiting or idle; the JSON is on stdin
//
// The line is a Unix socket only this user can open. It must never fail or slow Claude down:
// with no deck listening, or in a session that is not Remote Control's, every mode ends at once
// and says nothing, so the normal permission prompt stands alone.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// Same folder as src/platform.js DECK_DIR; an installed plugin cannot import it.
const DIR = process.env.DECK_LINK_DIR || path.join(os.homedir(), 'Library', 'Application Support', 'ClaudeDeck');
const SOCKET = path.join(DIR, 'link.sock');
const STATE_DIR = path.join(DIR, 'state');
const mode = process.argv[2];

// Remote Control starts its sessions with this kind. Claude Desktop's own sessions are driven
// through the app, and scripted `claude -p` runs do not belong on the deck. DECK_LINK=1 is for tests.
export const linked = env => env.DECK_LINK === '1'
  || (env.CLAUDE_CODE_ENVIRONMENT_KIND === 'bridge' && env.CLAUDE_CODE_ENTRYPOINT !== 'claude-desktop');

// These wait for an answer or a plan review, which one yes or no cannot give: the deck shows them
// as waiting and leaves the answer to the app.
const WAITING_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);

// Tools served through claude.ai: its connectors, and the servers Remote Control hands a session.
// claude.ai can hold such a call for an approval of its own, which a hook's allow does not give: the
// call is refused after a press that looked fine. A hook cannot tell a held call from another one,
// so all of them are left to the app.
const APP_SOURCES = new Set(['claudeai', 'dynamic']);
const appOnly = ev => APP_SOURCES.has(ev.mcp_server && ev.mcp_server.source);

export function stateFor(ev) {
  switch (ev.hook_event_name) {
    case 'SessionStart': return { state: 'idle' };
    case 'UserPromptSubmit':
    case 'PostToolUse':
    case 'PostToolUseFailure':
    case 'PermissionDenied': return { state: 'working' };
    case 'PreToolUse': return WAITING_TOOLS.has(ev.tool_name) ? { state: 'input', detail: ev.tool_name } : null;
    case 'PermissionRequest': return { state: 'input', detail: `Allow ${ev.tool_name || 'tool'}?` };
    case 'Stop': return { state: 'stopped' };
    case 'StopFailure': return { state: 'error', detail: String(ev.error || ev.message || 'API error').slice(0, 120) };
    case 'SessionEnd': return { state: 'ended', detail: ev.reason || '' };
    default: return null;
  }
}

// What a request is about, in one line for a key face.
export function summary(ev) {
  const i = ev.tool_input || {};
  const text = i.command || i.file_path || i.notebook_path || i.url || i.query || i.pattern || i.description || '';
  return String(text || JSON.stringify(i)).replace(/\s+/g, ' ').slice(0, 200);
}

function writeState(ev, next) {
  const key = `rc_${ev.session_id}`;
  const file = path.join(STATE_DIR, `${key}.json`);
  const now = Date.now();
  let prev = {};
  try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  if (prev.at > now) return; // async hooks can finish out of order: keep the newest event
  const prompt = ev.hook_event_name === 'UserPromptSubmit' ? String(ev.prompt || '').slice(0, 200) : '';
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({
    agent: 'claude', key, linked: true, hostSessionId: '', cliSessionId: ev.session_id,
    pid: Number(process.env.CLAUDE_PID) || prev.pid || 0,
    cwd: ev.cwd || prev.cwd || '', entrypoint: process.env.CLAUDE_CODE_ENTRYPOINT || '',
    model: ev.model || prev.model || '',
    effort: (ev.effort && ev.effort.level) || process.env.CLAUDE_EFFORT || prev.effort || '',
    state: next.state, detail: next.detail || '', event: ev.hook_event_name,
    prompt: prompt || prev.prompt || '', firstPrompt: prev.firstPrompt || prompt, at: now,
  }));
  fs.renameSync(tmp, file);
}

const readStdin = () => { try { return fs.readFileSync(0, 'utf8'); } catch { return ''; } };

function lines(sock, onLine) {
  let buf = '';
  sock.setEncoding('utf8');
  sock.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try { onLine(JSON.parse(line)); } catch {}
    }
  });
}

// Waits for the deck's word on one request. No deck, or a deck that goes away: no decision.
function askDeck(ev) {
  const sock = net.connect(SOCKET);
  sock.on('error', () => process.exit(0));
  sock.on('close', () => process.exit(0));
  sock.on('connect', () => sock.write(JSON.stringify({
    type: 'permission', session: ev.session_id, tool: ev.tool_name || 'tool', summary: summary(ev),
  }) + '\n'));
  lines(sock, m => {
    if (m.behavior !== 'allow' && m.behavior !== 'deny') return;
    const decision = m.behavior === 'allow'
      ? { behavior: 'allow' }
      : { behavior: 'deny', message: 'Rejected by the user on their desk controller.' };
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }), () => process.exit(0));
  });
}

// Tells the deck that a request waits on the phone, for as long as it does: Claude Code ends this hook
// when the request is answered, and the deck hangs up when the session works again. It never decides.
function holdOpen(ev) {
  const sock = net.connect(SOCKET);
  sock.on('error', () => process.exit(0));
  sock.on('close', () => process.exit(0));
  sock.on('connect', () => sock.write(JSON.stringify({ type: 'elsewhere', session: ev.session_id, tool: ev.tool_name || 'tool' }) + '\n'));
  sock.resume();
}

// One line to the deck for the session's life, reopened when the deck restarts. Ends with its parent.
function bridge(session) {
  const parent = process.ppid;
  setInterval(() => { if (process.ppid !== parent) process.exit(0); }, 2000);
  const open = () => {
    const sock = net.connect(SOCKET);
    sock.on('error', () => {});
    sock.on('connect', () => sock.write(JSON.stringify({ type: 'session', session }) + '\n'));
    sock.on('close', () => setTimeout(open, 2000));
    lines(sock, m => process.stdout.write(JSON.stringify(m) + '\n'));
  };
  open();
}

function tell(body) {
  const sock = net.connect(SOCKET);
  sock.on('error', () => process.exit(0));
  sock.on('connect', () => sock.end(JSON.stringify(body) + '\n', () => process.exit(0)));
}

function main() {
  if (!linked(process.env)) return;
  if (mode === 'bridge') return bridge(process.argv[3]);
  const input = JSON.parse(readStdin() || '{}');
  if (mode === 'tell') return tell(input);
  if (!input.session_id || input.agent_id && mode === 'event') return;
  const next = stateFor(input);
  if (next) writeState(input, next);
  if (mode !== 'permission') return;
  if (appOnly(input)) return holdOpen(input);
  if (!WAITING_TOOLS.has(input.tool_name)) askDeck(input);
}
// Imported by the tests, run by the hooks.
if (['event', 'permission', 'bridge', 'tell'].includes(mode)) { try { main(); } catch { process.exit(0); } }
