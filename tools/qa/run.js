// Runs the checks of checks.js against one checkout of the deck: its own simulator, source and plugin.
// Every check gets a deck of its own. Besides what it looks for itself, a check fails when the deck takes
// longer than ANSWER_MS to react to a control, or did something wrong on the cable or in its log.
const path = require('node:path');
const { startModel } = require('./model');
const { startClaude, Unavailable } = require('./claude');

const ANSWER_MS = 200;
const KINDS = ['mock', 'scripted', 'real'];
const WRONG = /uncaught|unhandled|(Type|Reference|Range)Error|render key/;
const now = () => performance.now();
// The tint a pressed key gets: 'ok', 'refused', or '' without one.
const flashOf = svg => { const [, colour] = /fill="(#\w+)" opacity="0\.28"\/><\/svg>$/.exec(svg) || []; return !colour ? '' : colour === '#ef4444' ? 'refused' : 'ok'; };
const wait = ms => new Promise(r => setTimeout(r, ms));

// The control a person means: by its name, by a word on it, or by the session it shows. `places`: where
// the words were at first, because Approve and Reject show what they would answer instead.
const IDS = Array.from({ length: 15 }, (_, i) => `key${i + 1}`);
const wordsOn = sim => new Map(IDS.flatMap(id => sim.texts(id).map(t => [t.trim().toLowerCase(), id])));
function find(sim, what, places = new Map()) {
  if (/^(key\d+|round\d|knob)$/.test(what)) return what;
  return wordsOn(sim).get(what.toLowerCase()) || sim.keyOf(what) || places.get(what.toLowerCase());
}

// `linked`: the keys act on a real Claude session.
function hands(sim, slow, answerMs = ANSWER_MS, linked = false) {
  const places = wordsOn(sim);
  const until = async (test, what, ms = 8000) => {
    try { await sim.until(test, ms); } catch (e) { throw new Error(`not seen within ${ms / 1000} s: ${what}\n${e.message.split('\n').slice(1).join('\n')}`); }
  };
  // From the moment the finger comes down, before the deck is told, to the first thing that answers this very
  // control: everything else on the pad may be redrawn at any time.
  const timed = async (what, act, answered) => {
    let first = 0;
    const unwatch = sim.watch(() => { if (!first && answered()) first = now(); });
    const from = now();
    try {
      await act();
      await until(() => first, `${what} reacting`);
    } finally { unwatch(); }
    const ms = Math.round(first - from);
    if (ms > answerMs) slow.push(`${what} reacted after ${ms} ms`);
  };
  // `by`: 'window' presses in the pad's window.
  const press = async (what, { by = 'cable' } = {}) => {
    await until(() => find(sim, what, places), `a key that says ${what}`);
    const id = find(sim, what, places);
    const touch = op => (by === 'window' ? sim.window({ op, control: id }) : sim[op](id));
    const key = id.startsWith('key');
    if (key) await until(() => !flashOf(sim.svg(id)), `${what} done with the press before`);
    const [sent, said] = [sim.sent.length, sim.log.length];
    await timed(what, async () => {
      const down = touch('down');
      down.catch(() => {});
      await wait(30); // the finger does not wait for the deck either
      await Promise.all([down, touch('up')]);
    // The round buttons and the knob have no screen: what counts is what the deck does, and with a session
    // that is told directly, which may take its time, that the deck took the press.
    }, () => (key ? flashOf(sim.svg(id)) : sim.sent.length > sent || (linked && sim.log.slice(said).some(l => / press |gesture /.test(l)))));
  };
  // The level on the strip moves with every step.
  const words = () => ['strip1', 'strip2', 'strip3'].map(id => sim.texts(id).join(' ')).join('|');
  const turn = by => { const before = words(); return timed('the knob', () => sim.turn(by), () => words() !== before); };
  const shows = (what, word, ms) => until(() => { const id = find(sim, what, places); return id && word.test(sim.texts(id).join(' ')); }, `${what} showing ${word}`, ms);
  return { until, press, turn, shows };
}

// The simulator of the change under test. An older one would quietly use its made-up pad.
function simOf(tree, pad) {
  const { startSim, deckRuns } = require(path.join(tree, 'tools', 'sim'));
  if (pad === 'real' && !deckRuns) throw new Error('this change does not have the simulator that can use the real pad yet');
  return startSim;
}

async function one(check, kind, { tree, sessions, model, realModel, answerMs, pad }) {
  const startSim = simOf(tree, pad);
  const mock = kind === 'mock';
  const slow = [];
  const at = Date.now();
  let claude = null;
  const usd = () => (kind === 'real' && claude ? { usd: claude.spent() } : {});
  const sim = await startSim({ pad, ...(mock || check.beside ? { sessions, open: check.open || 'login' } : {}) });
  try {
    const hand = hands(sim, slow, answerMs, !mock);
    if (!mock) claude = await startClaude({ sim, plugin: path.join(tree, 'plugin'), ...(kind === 'scripted' ? { url: model.url } : { model: realModel }) });
    // The plugin has its line to the deck.
    const ready = async () => { claude.say('Parcel: say hello in one word, without a tool.'); await hand.until(() => { claude.check(); return claude.messages.some(m => m.type === 'result'); }, 'Claude starting', 60000); claude.messages.length = 0; };
    await check.run({ sim, claude, ready, ...hand });
    const faults = [...await sim.faults(), ...sim.log.filter(l => WRONG.test(l)), ...slow];
    if (faults.length) throw new Error(faults.slice(0, 5).join('\n'));
    return { name: check.name, kind, passed: true, ms: Date.now() - at, ...usd() };
  } catch (e) {
    if (claude) claude.check();
    if (e instanceof Unavailable || /Unavailable|did not answer/.test(e.message)) throw e;
    return { name: check.name, kind, passed: false, ms: Date.now() - at, ...usd(), why: e.message };
  } finally {
    if (claude) await claude.stop();
    await sim.stop();
  }
}

// told(result): after each check. A failed check is not tried again: a fault that comes and goes is one.
async function runChecks({ tree, checks, sessions, kinds = KINDS, realModel = 'haiku', answerMs = ANSWER_MS, pad = 'made-up', told = () => {} }) {
  const results = [];
  const model = await startModel();
  try {
    for (const kind of kinds) {
      for (const check of checks.filter(c => c.kinds.includes(kind))) {
        const r = await one(check, kind, { tree, sessions, model, realModel, answerMs, pad });
        results.push(r);
        told(r);
      }
    }
  } finally { model.stop(); }
  return results;
}

module.exports = { runChecks, simOf, hands, find, flashOf, KINDS, ANSWER_MS };
