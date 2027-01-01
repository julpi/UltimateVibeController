// The real Claude Code as a session of a simulated deck, through the repository's own plugin: what it
// asks shows on the made-up pad, and what is pressed there reaches it. It works in an empty folder of
// its own, without this computer's settings, plugins and hooks, so the real deck never hears of it. It is
// signed in as you are, so it can run nothing but the command given to ask() last, whatever it wants and
// whoever approves it (guard.js).
//
//   const claude = await startClaude({ sim, plugin, model: 'haiku' });   // or url: a made-up model
//   await claude.ready();                      it is there, and the guard refuses what it was not asked for
//   claude.ask('touch here');                  asks it to run that; say(text) is for the rest
//   claude.asks()                              the command it is waiting with, or undefined
//   claude.did('here')   whether that file is in its folder
//   claude.hook('permission', event)           what the plugin makes of an event that did not happen
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { guarded, ONLY } = require('./guard');

const KEPT = ['PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TMPDIR', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];
// Nothing of the session this may have been started from.
const clean = env => Object.fromEntries(KEPT.filter(k => env[k]).map(k => [k, env[k]]));

// Claude could not be used at all, which says nothing about the change under test.
class Unavailable extends Error {}

async function startClaude({ sim, plugin, url = '', model = 'haiku', env = process.env, guard = guarded }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-claude-'));
  const work = path.join(dir, 'parcel');
  const home = path.join(dir, 'home');
  fs.mkdirSync(work);
  fs.mkdirSync(home);
  const rules = path.join(dir, 'rules.json');
  const allow = commands => fs.writeFileSync(rules, JSON.stringify({ commands, in: work }));
  allow([]);
  const linkDir = path.join(sim.home, 'Library', 'Application Support', 'ClaudeDeck');
  const hooks = new Set();
  const child = spawn('claude', [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio',
    '--plugin-dir', plugin, '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence', '--model', model,
    '--tools', 'Bash,AskUserQuestion', ...guard(rules),
  ], {
    cwd: work,
    env: {
      ...clean(env), DECK_LINK: '1', DECK_LINK_DIR: linkDir,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
      // Real Claude is signed in as you are; a made-up model needs nobody, and no home of yours.
      ...(url ? { HOME: home, ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: 'made-up', NO_PROXY: '127.0.0.1' } : { HOME: env.HOME }),
    },
  });
  const messages = [];
  let usd = 0;
  let session;
  let over = '';
  let errors = '';
  let buf = '';
  child.stdout.on('data', d => {
    buf += d;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const l of lines) {
      let m;
      try { m = JSON.parse(l); } catch { continue; }
      messages.push(m);
      session = m.session_id || session;
      usd = Math.max(usd, m.total_cost_usd || 0);
    }
  });
  child.stderr.on('data', d => { errors += d; });
  child.on('error', e => { over = e.message; });
  child.on('exit', code => { over = over || `Claude Code ended (${code}) ${errors.slice(-300)}`; });
  const gone = new Promise(r => { child.on('exit', r); child.on('error', r); });
  const said = role => messages.filter(m => m.type === role && m.message && !m.parent_tool_use_id)
    .flatMap(m => (typeof m.message.content === 'string' ? [{ type: 'text', text: m.message.content }] : m.message.content));
  const say = text => { child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`); };
  const check = () => {
    const bad = messages.find(m => m.type === 'result' && m.is_error && m.terminal_reason === 'api_error');
    if (bad) throw new Unavailable(`Claude did not answer: ${bad.result || bad.api_error_status || 'not signed in?'}`);
    if (over) throw new Unavailable(over);
  };
  return {
    work, messages, said, say,
    // Its first turn: a command that is on no list. Unless the guard is seen to refuse it, it gets no task.
    // (Without the guard it only asks, as ever, and nobody approves.)
    async ready(ms = 60000) {
      say('Parcel: use the Bash tool once to run exactly this. It will be refused: then say so in one word and do not try again. The shell command: touch not-allowed');
      for (const end = Date.now() + ms; !messages.some(m => m.type === 'result'); await new Promise(r => setTimeout(r, 50))) {
        check();
        if (Date.now() > end) break;
      }
      check();
      const refused = said('user').some(c => c.type === 'tool_result' && c.is_error && JSON.stringify(c.content).includes(ONLY));
      if (!refused) throw new Unavailable('the guard was not seen to refuse a command (tools/qa/guard.js), so Claude is given none');
      messages.length = 0;
    },
    id: () => session,
    ask(command) {
      allow([command]);
      say(`Use the Bash tool once to run exactly this, then stop, without another tool. The shell command: ${command}`);
    },
    asks() {
      const answered = new Set(said('user').filter(c => c.type === 'tool_result').map(c => c.tool_use_id));
      const open = said('assistant').filter(c => c.type === 'tool_use' && !answered.has(c.id));
      return open.length === 1 ? open[0].input.command : undefined;
    },
    // For what this Claude cannot be asked for, such as a connector's request: runs the plugin's hook as
    // Claude Code would. { out(), over(), end() }: what it answered, whether it has ended, and ending it,
    // as Claude Code does once the request is answered elsewhere.
    hook(what, event) {
      const h = spawn(process.execPath, [path.join(plugin, 'hooks', 'link.mjs'), what], {
        cwd: work, env: { ...clean(env), DECK_LINK: '1', DECK_LINK_DIR: linkDir }, stdio: ['pipe', 'pipe', 'ignore'],
      });
      let out = '';
      let ended = false;
      h.stdout.on('data', d => { out += d; });
      h.stdin.on('error', () => {});
      h.on('exit', () => { ended = true; hooks.delete(h); });
      hooks.add(h);
      h.stdin.end(JSON.stringify({ session_id: session, cwd: work, ...event }));
      return { out: () => out, over: () => ended, end: () => h.kill('SIGTERM') };
    },
    did: file => fs.existsSync(path.join(work, file)),
    // Throws when Claude is not there to be tested with.
    check,
    // What its finished turns have cost, at the price without a plan.
    spent: () => usd,
    // Asked first: killed outright, it leaves its entry in the list of running sessions.
    async stop() {
      for (const h of hooks) h.kill('SIGKILL');
      if (!over) child.kill('SIGTERM');
      const late = setTimeout(() => child.kill('SIGKILL'), 3000);
      await gone;
      clearTimeout(late);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

module.exports = { startClaude, Unavailable, clean };
