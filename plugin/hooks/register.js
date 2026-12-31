// The deck-link module: runs inside the session, takes the deck's commands from the bridge
// (link.mjs) and carries them out through Claude Code's own calls, so nothing is typed anywhere.
let turn = null; // the main loop's running turn, which Stop ends
let linked = false; // whether the bridge is up, so the deck wants to hear from this session
let count = 0; // numbers the state reports, which can arrive out of order

const bridgeFile = $ => `${$.plugin.root}/hooks/link.mjs`;

const tell = ($, message) => $.process.run(['node', bridgeFile($), 'tell'], { stdin: JSON.stringify(message) });

async function carryOut($, cmd) {
  if (cmd.op === 'command') {
    const r = await $.command.run({ command: cmd.name, args: cmd.args || '' });
    return (r && r.text) || '';
  }
  if (cmd.op === 'prompt') { await $.prompt.submit({ text: cmd.text, asUser: true }); return ''; }
  if (cmd.op === 'stop') {
    if (!turn) throw new Error('nothing is running');
    await $.turn.abort({ turnId: turn });
    return '';
  }
  throw new Error(`unknown command ${cmd.op}`);
}

async function handle($, line) {
  const cmd = JSON.parse(line);
  const result = { id: cmd.id, ok: true };
  try { result.text = String(await carryOut($, cmd)).slice(0, 200); }
  catch (e) { result.ok = false; result.error = String((e && e.message) || e).slice(0, 200); }
  // The model in use now, which a phone or the deck may have changed.
  await tell($, { type: 'ack', session: await $.session.id(), model: await $.session.model(), ...result });
}

async function listen($) {
  const session = await $.session.id();
  let buf = '';
  // In a session that is not Remote Control's the bridge ends at once, and so does this.
  for await (const piece of $.process.spawn({ argv: ['node', bridgeFile($), 'bridge', session] })) {
    if (piece.stream !== 'stdout') continue;
    buf += piece.text;
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line === '{"op":"hello"}') {
        linked = true;
        void $.session.model().then(model => tell($, { type: 'ack', session, model })).catch(() => {});
        continue;
      }
      if (line.trim()) void handle($, line).catch(() => {});
    }
  }
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    const started = await next(e);
    void listen($).catch(() => {});
    return started;
  });
  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) turn = e.turnId;
    return next(e);
  });
  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) turn = null;
    return next(e);
  });
  // Says when a permission request is over because it was answered elsewhere, on the phone say.
  on('session.state', async ($, e, next) => {
    const n = ++count;
    if (linked) {
      const [session, model] = [await $.session.id(), await $.session.model()];
      void tell($, { type: 'state', session, n, model, status: e.status }).catch(() => {});
    }
    return next(e);
  });
}
