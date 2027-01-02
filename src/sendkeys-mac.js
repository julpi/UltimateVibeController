// macOS counterpart of sendkeys.ps1. Same protocol: one JSON command per line on stdin,
// one reply line on stdout. Ops: open (url), focus, keys (SendKeys string), type (text + optional Enter), seq (steps), call
// (the voice call button), fg.
// Keystrokes go through System Events, so the process running this needs Accessibility permission.
const { execFile } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

const APP_NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
// Codex's desktop app now ships as ChatGPT.app under Codex's bundle id, an older Codex.app may
// still be installed beside it, and the regular ChatGPT app has the same process name. So Codex is
// found by bundle id, both to check whether it is in front and to bring it there.
const BUNDLE_IDS = { codex: 'com.openai.codex' };

// Is the target app open, and if not, may this command open it? Commands that start something
// (New, dictation) carry launch: true: they launch the app if it is installed, wait for its
// process, then give it LAUNCH_SETTLE_S to finish loading before keys go in. Other key commands
// do nothing when the app is closed, rather than open it only to lose the keystroke. Links
// (op "open") skip this: opening the link launches the app, as before.
const LAUNCH_BUNDLE_IDS = { claude: 'com.anthropic.claudefordesktop', codex: 'com.openai.codex' };
const LAUNCH_SETTLE_S = 4;
const appRef = id => (LAUNCH_BUNDLE_IDS[id] ? `application id "${LAUNCH_BUNDLE_IDS[id]}"` : `application "${APP_NAMES[id] || 'Claude'}"`);
// Looks the app up without launching it or asking where it is.
function isInstalled(id) {
  const ws = '$.NSWorkspace.sharedWorkspace';
  const look = LAUNCH_BUNDLE_IDS[id]
    ? `const u = ${ws}.URLForApplicationWithBundleIdentifier(${JSON.stringify(LAUNCH_BUNDLE_IDS[id])}); const p = u.isNil() ? "" : u.path.js;`
    : `const f = ${ws}.fullPathForApplication(${JSON.stringify(APP_NAMES[id] || 'Claude')}); const p = f.isNil() ? "" : f.js;`;
  const script = `ObjC.import("AppKit"); ${look} p && $.NSFileManager.defaultManager.fileExistsAtPath(p) ? "yes" : "no"`;
  return new Promise(resolve => {
    execFile('osascript', ['-l', 'JavaScript', '-e', script], { timeout: 5000 }, (err, out) => resolve(!err && String(out).trim() === 'yes'));
  });
}
async function ensureRunning(target, launch) {
  const id = String(target || 'claude').toLowerCase();
  const ref = appRef(id);
  if ((await osascript([`return ${ref} is running`])) === 'true') return true;
  if (!launch || !(await isInstalled(id))) return false;
  // Up to 15 s for the process to appear and 20 s more for its first window, then the settle
  // time; the script gets its own timeout so a slow cold start is not cut short. Only a script
  // that ran to the end counts as launched.
  const proc = LAUNCH_BUNDLE_IDS[id]
    ? `first process whose bundle identifier is "${LAUNCH_BUNDLE_IDS[id]}"`
    : `first process whose name is "${APP_NAMES[id] || 'Claude'}"`;
  const out = await osascript([
    `tell ${ref} to activate`,
    'set t to 0',
    `repeat until (${ref} is running) or t > 60`,
    '  delay 0.25',
    '  set t to t + 1',
    'end repeat',
    `if not (${ref} is running) then return "timeout"`,
    'set t to 0',
    'set n to 0',
    'repeat until n > 0 or t > 80',
    '  delay 0.25',
    '  set t to t + 1',
    `  try`,
    `    tell application "System Events" to set n to count of windows of (${proc})`,
    '  end try',
    'end repeat',
    'if n = 0 then return "timeout"',
    `delay ${LAUNCH_SETTLE_S}`,
    'return "ready"',
  ], (15 + 20 + LAUNCH_SETTLE_S + 6) * 1000);
  return out === 'ready';
}

// SendKeys named keys -> macOS virtual key codes.
const KEY_CODES = {
  ENTER: 36, RETURN: 36, ESC: 53, ESCAPE: 53, BACKSPACE: 51, BS: 51, DEL: 117, DELETE: 117,
  TAB: 48, UP: 126, DOWN: 125, LEFT: 123, RIGHT: 124, HOME: 115, END: 119, SPACE: 49,
  PGUP: 116, PAGEUP: 116, PGDN: 121, PAGEDOWN: 121,
};
// SendKeys modifier prefixes. ^ stays Control here; Mac-specific remaps belong in src/providers/.
const MODIFIERS = { '^': 'control down', '+': 'shift down', '%': 'option down', '#': 'command down' };

const esc = s => String(s).replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"');

// Turn a SendKeys string such as "^a{BACKSPACE}" into AppleScript System Events lines.
function sendKeysToScript(keys) {
  const s = String(keys || '');
  const lines = [];
  let mods = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (MODIFIERS[c]) { mods.push(MODIFIERS[c]); continue; }
    let stroke;
    if (c === '{') {
      const end = s.indexOf('}', i + 1);
      if (end === -1) {
        stroke = 'keystroke "{"';
      } else {
        const name = s.slice(i + 1, end);
        i = end;
        // Mac-only extension: {WAIT 450} pauses, so Claude sees two presses as separate.
        const wait = /^WAIT (\d+)$/i.exec(name);
        if (wait) { lines.push(`delay ${Number(wait[1]) / 1000}`); mods = []; continue; }
        // SendKeys repeat syntax: {PGDN 30} presses Page Down 30 times.
        const rep = /^([A-Z]+) (\d+)$/i.exec(name);
        const code = KEY_CODES[(rep ? rep[1] : name).toUpperCase()];
        if (rep && code !== undefined) {
          // One System Events call with a list of key codes: far faster than one call per press.
          const list = `{${Array(Math.min(Number(rep[2]), 100)).fill(code).join(', ')}}`;
          lines.push(mods.length ? `key code ${list} using {${mods.join(', ')}}` : `key code ${list}`);
          mods = [];
          continue;
        }
        stroke = code !== undefined ? `key code ${code}` : `keystroke "${esc(name)}"`;
      }
    } else {
      stroke = `keystroke "${esc(c)}"`;
    }
    lines.push(mods.length ? `${stroke} using {${mods.join(', ')}}` : stroke);
    mods = [];
  }
  return lines;
}

function osascript(lines, timeout = 5000) {
  return new Promise(resolve => {
    execFile('osascript', lines.flatMap(l => ['-e', l]), { timeout }, (err, stdout, stderr) => {
      resolve(err ? `err ${(stderr || err.message).trim()}` : stdout.trim());
    });
  });
}

// Claude ignores Cmd+Enter / Cmd+. for ~400 ms after its window gains focus, so wait longer
// when we had to bring it forward, and barely at all when it was already in front.
const focusLines = target => {
  const id = String(target || 'claude').toLowerCase();
  const bundle = BUNDLE_IDS[id];
  if (!bundle) {
    const app = APP_NAMES[id] || 'Claude';
    return [
      'tell application "System Events" to set frontApp to name of first process whose frontmost is true',
      `if frontApp is not "${app}" then`,
      `  tell application "${app}" to activate`,
      '  delay 0.5',
      'end if',
    ];
  }
  // The running copy is brought forward through System Events; if none runs, the app registered
  // for the bundle id is launched, as activating by name did before.
  return [
    'tell application "System Events"',
    '  set frontId to bundle identifier of first process whose frontmost is true',
    `  set hits to (processes whose bundle identifier is "${bundle}")`,
    'end tell',
    `if frontId is not "${bundle}" then`,
    '  if (count of hits) > 0 then',
    '    tell application "System Events" to set frontmost of item 1 of hits to true',
    '  else',
    `    tell application id "${bundle}" to activate`,
    '  end if',
    '  delay 0.5',
    'end if',
  ];
};
const systemEvents = body => ['tell application "System Events"', ...body, 'end tell'];

const LATE = 'err it waited too long';
const tooLate = cmd => !!cmd.until && Date.now() > cmd.until;

const OPEN_SETTLE_MS = 400; // before the app is brought forward with what it opened
let opened = null; // { target, until }: the last one that opened, until it has settled

// `newerOpen()`: whether the next command waiting opens something else.
async function handle(cmd, { newerOpen = () => false } = {}) {
  if (cmd.op === 'after') return 'ok after'; // all before it is done, which its id tells the deck
  if (cmd.op !== 'fg' && cmd.op !== 'open' && !(await ensureRunning(cmd.target, !!cmd.launch))) {
    return `err ${cmd.target || 'claude'} is not running`;
  }
  switch (cmd.op) {
    case 'open': {
      const failed = await new Promise(r => execFile('open', [String(cmd.url)], { timeout: 15000 }, err => r(!!err)));
      if (!failed) opened = { target: cmd.target, until: Date.now() + OPEN_SETTLE_MS };
      // When this one did not open, the one before it may still be on its way.
      while (opened && Date.now() < opened.until) {
        // Pressing one session key after another: the next open settles for this one too.
        if (newerOpen()) break;
        await new Promise(r => setTimeout(r, 20));
      }
      if (opened && !newerOpen()) { await osascript(focusLines(opened.target)); opened = null; }
      if (failed) return `err could not open ${cmd.url}`;
      return 'ok open';
    }
    case 'focus': {
      const focused = !(await osascript(focusLines(cmd.target))).startsWith('err');
      // A launch that is waited on must end with the app in front.
      if (cmd.launch && cmd.id && !focused) return `err could not bring ${cmd.target || 'claude'} to the front`;
      return `ok focus ${focused}`;
    }
    case 'fg':
      // Only used on Windows, to follow front apps and Remote Desktop windows.
      return 'fg {"proc":"","title":"","path":""}';
    case 'keys': {
      const out = await osascript([...focusLines(cmd.target), ...systemEvents(sendKeysToScript(cmd.keys))]);
      return out.startsWith('err') ? out : 'ok keys true';
    }
    case 'call': {
      const focused = await osascript(focusLines(cmd.target));
      if (focused.startsWith('err')) return focused;
      const out = await new Promise(resolve => {
        execFile('osascript', ['-l', 'JavaScript', path.join(__dirname, 'call-button-mac.jxa'), 'press'], { timeout: 15000 },
          (err, stdout, stderr) => resolve(err ? `err ${(stderr || err.message).trim()}` : stdout.trim()));
      });
      // "ok call start ..." or "ok call end ...", which the deck logs.
      return out.startsWith('ok ') ? `ok call ${out.slice(3)}` : out || 'err the call button script said nothing';
    }
    case 'card': {
      // The app's permission card (app-card.js). A reading is a "card" line with the command's id.
      // It brings no app forward: that could catch a key meant for another one (take()).
      if (tooLate(cmd)) return LATE;
      const { do: what, choice, name, label, chat, log, request, until } = cmd;
      const arg = JSON.stringify({ do: what, choice, name, label, chat, log, request, until, lib: path.join(__dirname, 'app-card.js') });
      const out = await new Promise(resolve => {
        execFile('osascript', ['-l', 'JavaScript', path.join(__dirname, 'app-card-mac.jxa'), arg], { timeout: 15000 },
          (err, stdout, stderr) => resolve(err ? `err ${(stderr || err.message).trim().split('\n')[0]}` : stdout.trim()));
      });
      return out.startsWith('{') ? `card ${cmd.id} ${out}` : out || 'err the card script said nothing';
    }
    case 'type': {
      const body = [`keystroke "${esc(cmd.text)}"`];
      if (cmd.enter) body.push('delay 0.12', `key code ${KEY_CODES.ENTER}`);
      const out = await osascript([...focusLines(cmd.target), ...systemEvents(body)]);
      return out.startsWith('err') ? out : 'ok type true';
    }
    case 'seq': {
      const body = [];
      for (const step of (Array.isArray(cmd.steps) ? cmd.steps : [])) {
        if (step.wait) body.push(`delay ${Math.max(0, Number(step.wait) || 0) / 1000}`);
        else if (step.keys) body.push(...sendKeysToScript(step.keys));
        else if (step.type !== undefined || step.text !== undefined) {
          body.push(`keystroke "${esc(step.type !== undefined ? step.type : step.text)}"`);
          if (step.enter) body.push('delay 0.12', `key code ${KEY_CODES.ENTER}`);
        }
      }
      const out = await osascript([...focusLines(cmd.target), ...systemEvents(body)]);
      return out.startsWith('err') ? out : 'ok seq true';
    }
    default:
      return `unknown ${cmd.op}`;
  }
}

// Commands run one at a time, in order, like the PowerShell helper. Those about the app's card look at
// the screen for a second or two, so they have a line of their own and no key waits behind them. A note
// is for you to type, so the app then comes forward: in the line of the keys, which are typed into
// whatever is in front, and without the wait that a key would need after it.
const chains = { keys: Promise.resolve(), card: Promise.resolve() };
const bringForward = cmd => osascript(focusLines(cmd.target).filter(l => !/^\s*delay /.test(l)));
const waiting = []; // the commands in the line of the keys that are not started yet
// The one that only asks when all before it is done does not count.
const newerOpen = () => (waiting.find(c => !c || c.op !== 'after') || {}).op === 'open';
function take(line, say) {
  let cmd = null;
  let bad = null;
  try { cmd = JSON.parse(line); } catch (e) { bad = e; }
  const of = cmd && cmd.op === 'card' ? 'card' : 'keys';
  if (of === 'keys') waiting.push(cmd);
  chains[of] = chains[of].then(async () => {
    if (of === 'keys') waiting.shift();
    let reply;
    const t0 = Date.now();
    try {
      if (bad) throw bad;
      reply = await handle(cmd, { newerOpen });
      if (of === 'card' && cmd.do === 'note' && !reply.startsWith('err')) await (chains.keys = chains.keys.then(() => bringForward(cmd)));
    } catch (e) { reply = `err ${e.message}`; }
    const ms = Date.now() - t0;
    say(reply);
    // Slow commands are reported, so lag shows up in the deck's log with the step that caused it.
    if (ms > (cmd && cmd.op === 'open' ? OPEN_SETTLE_MS : 0) + 400) say(`slow ${cmd ? cmd.op : '?'} ${ms}ms`);
    // A command with an id is confirmed on its own line, so the deck can wait for it.
    if (cmd && cmd.id) say(`done ${cmd.id} ${String(reply).startsWith('err') ? 'err' : 'ok'}`);
  });
}

if (require.main === module) {
  readline.createInterface({ input: process.stdin }).on('line', line => {
    if (line.trim()) take(line, l => process.stdout.write(l + '\n'));
  });
}

// How macOS tells an app in front from another: its bundle id, or its name.
const appOf = id => LAUNCH_BUNDLE_IDS[id] || APP_NAMES[id] || null;

module.exports = { sendKeysToScript, handle, take, appOf };
