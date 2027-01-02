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

// The Claude app's own sessions: only their questions with choices come to the deck. The rest of them
// is driven through the app, and their state is kept by hooks/claude-deck-hook.mjs.
export const inApp = env => env.CLAUDE_CODE_ENTRYPOINT === 'claude-desktop';
const ASK = 'AskUserQuestion';
// Whether an event means that a question of its session is over, wherever it was answered.
const settles = ev => !ev.agent_id && (ev.tool_name ? ev.tool_name === ASK && ev.hook_event_name !== 'PreToolUse'
  : ['Stop', 'StopFailure', 'UserPromptSubmit', 'SessionEnd'].includes(ev.hook_event_name));

// These wait for more than a yes or no. A question's choices go to the deck (questionsOf); a plan
// to review only shows as waiting there, and its answer is left to the app.
const WAITING_TOOLS = new Set([ASK, 'ExitPlanMode']);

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

// The questions of an AskUserQuestion request as the deck shows them, or null when it could not show
// them whole: then the app's own card stands alone.
export function questionsOf(ev) {
  const list = ev.tool_input && ev.tool_input.questions;
  if (!Array.isArray(list) || !list.length) return null;
  const out = [];
  for (const q of list) {
    if (!q || !q.question || !Array.isArray(q.options) || !q.options.length || !q.options.every(o => o && o.label)) return null;
    out.push({
      question: String(q.question), header: String(q.header || ''), multiSelect: !!q.multiSelect,
      options: q.options.map(o => ({ label: String(o.label), description: String(o.description || '') })),
    });
  }
  // An answer goes back under its question's words, so two with the same words would share one.
  if (new Set(out.map(q => q.question)).size < out.length) return null;
  // The deck drops a line longer than 65536 (src/link.js).
  return JSON.stringify(out).length > 60000 ? null : out;
}

// What a request can be allowed with besides "once", each with the permission updates it stands for:
//   always  what Claude Code suggests for it. When that switches the session to Accept edits, the
//           rule it would also save is left out, since the key only speaks of the mode.
//   auto    allow, and switch the session to Auto
// `scope` and `detail` say on the key how far it reaches. A suggestion of any other kind could loosen
// more than the key says, so then Always allow is not offered.
const SCOPES = ['userSettings', 'projectSettings', 'localSettings', 'session'];
const ruleText = r => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : String(r.toolName));
function understood(s) {
  if (!s || !SCOPES.includes(s.destination)) return false;
  if (s.type === 'setMode') return s.mode === 'acceptEdits' && s.destination === 'session';
  if (s.type === 'addRules') return s.behavior === 'allow' && Array.isArray(s.rules) && s.rules.length > 0 && s.rules.every(r => r && r.toolName);
  return s.type === 'addDirectories' && Array.isArray(s.directories) && s.directories.length > 0;
}
export function choicesOf(ev) {
  const out = [];
  const all = Array.isArray(ev.permission_suggestions) ? ev.permission_suggestions : [];
  if (all.length && all.every(understood)) {
    const edits = all.some(s => s.type === 'setMode');
    const updates = edits ? all.filter(s => s.type !== 'addRules' && s.destination === 'session') : all;
    const detail = updates.flatMap(s => (s.rules || []).map(ruleText).concat(s.directories || [])).join(', ');
    // All of it is shown, on the key or by the knob, and where it is saved, or it is not offered.
    const places = new Set(updates.map(s => s.destination));
    if (detail.length <= 300 && places.size === 1) out.push({ id: 'always', scope: edits ? 'acceptEdits' : [...places][0], detail, updates });
  }
  if (!['auto', 'plan', 'bypassPermissions'].includes(ev.permission_mode)) {
    out.push({ id: 'auto', scope: 'session', detail: '', updates: [{ type: 'setMode', mode: 'auto', destination: 'session' }] });
  }
  return out;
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
// `chat`: the app's id of the chat, for a session of the Claude app.
function askDeck(ev, questions, chat) {
  const choices = questions ? [] : choicesOf(ev);
  const sock = net.connect(SOCKET);
  sock.on('error', () => process.exit(0));
  sock.on('close', () => process.exit(0));
  sock.on('connect', () => sock.write(JSON.stringify({
    type: 'permission', session: ev.session_id, tool: ev.tool_name || 'tool', summary: questions ? questions[0].question : summary(ev),
    ...(questions ? { questions } : { choices: choices.map(({ updates, ...c }) => c) }), ...(chat !== undefined && { chat }),
  }) + '\n'));
  lines(sock, m => {
    if (m.behavior !== 'allow' && m.behavior !== 'deny') return;
    // Allowed without an answer, a question would come back empty.
    if (questions && m.behavior === 'allow' && !m.answers) process.exit(0);
    // A choice this request did not offer is no answer at all.
    const choice = m.choice && choices.find(c => c.id === m.choice);
    if (m.choice && !choice) process.exit(0);
    const decision = m.behavior === 'allow'
      ? { behavior: 'allow', ...(questions && { updatedInput: { ...ev.tool_input, answers: m.answers } }), ...(choice && { updatedPermissions: choice.updates }) }
      : { behavior: 'deny', message: questions ? 'The user skipped this question on their desk controller, without answering.' : `Rejected by the user on their desk controller${m.note ? `, with this note: ${m.note}` : '.'}` };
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

function app(ev) {
  if (!ev.session_id) return;
  if (mode === 'event' && settles(ev)) return tell({ type: 'settled', session: ev.session_id });
  const questions = mode === 'permission' && ev.tool_name === ASK ? questionsOf(ev) : null;
  if (questions) askDeck(ev, questions, process.env.CLAUDE_CODE_HOST_SESSION_ID || '');
}

function main() {
  if (!linked(process.env)) {
    if (inApp(process.env) && (mode === 'event' || mode === 'permission')) app(JSON.parse(readStdin() || '{}'));
    return;
  }
  if (mode === 'bridge') return bridge(process.argv[3]);
  const input = JSON.parse(readStdin() || '{}');
  if (mode === 'tell') return tell(input);
  if (!input.session_id || input.agent_id && mode === 'event') return;
  const next = stateFor(input);
  if (next) writeState(input, next);
  if (mode !== 'permission') return;
  if (appOnly(input)) return holdOpen(input);
  const questions = input.tool_name === ASK ? questionsOf(input) : null;
  if (questions || !WAITING_TOOLS.has(input.tool_name)) askDeck(input, questions);
}
// Imported by the tests, run by the hooks.
if (['event', 'permission', 'bridge', 'tell'].includes(mode)) { try { main(); } catch { process.exit(0); } }
