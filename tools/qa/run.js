// Runs the checks of checks.js against one checkout of the deck: its own simulator, source and plugin.
// Every check gets a deck of its own. Besides what it looks for itself, a check fails when a pressed key
// takes longer than ANSWER_MS to react, or the deck did something wrong on the cable or in its log.
const path = require('node:path');
const { startModel } = require('./model');
const { startClaude, Unavailable } = require('./claude');

const ANSWER_MS = 200;
const KINDS = ['mock', 'scripted', 'real'];
const WRONG = /uncaught|unhandled|(Type|Reference|Range)Error|render key/;
const wait = ms => new Promise(r => setTimeout(r, ms));

// The control a person means: by its name, by a word on it, or by the session it shows. `places`: where
// the words were at first, because Approve and Reject show what they would answer instead.
const IDS = Array.from({ length: 15 }, (_, i) => `key${i + 1}`);
const wordsOn = sim => new Map(IDS.flatMap(id => sim.texts(id).map(t => [t.trim().toLowerCase(), id])));
function find(sim, what, places = new Map()) {
  if (/^(key\d+|round\d|knob)$/.test(what)) return what;
  return wordsOn(sim).get(what.toLowerCase()) || sim.keyOf(what) || places.get(what.toLowerCase());
}

function hands(sim, slow, answerMs = ANSWER_MS) {
  const places = wordsOn(sim);
  const until = async (test, what, ms = 8000) => {
    try { await sim.until(test, ms); } catch (e) { throw new Error(`not seen within ${ms / 1000} s: ${what}\n${e.message.split('\n').slice(1).join('\n')}`); }
  };
  const press = async what => {
    await until(() => find(sim, what, places), `a key that says ${what}`);
    const id = find(sim, what, places);
    const face = sim.svg(id);
    await sim.down(id);
    await wait(30);
    const at = Date.now();
    await sim.up(id);
    if (!id.startsWith('key')) return;
    await until(() => sim.svg(id) !== face, `${what} reacting to the press`);
    const ms = Date.now() - at;
    if (ms > answerMs) slow.push(`${what} reacted after ${ms} ms`);
  };
  const shows = (what, word, ms) => until(() => { const id = find(sim, what, places); return id && word.test(sim.texts(id).join(' ')); }, `${what} showing ${word}`, ms);
  return { until, press, shows };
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
    const hand = hands(sim, slow, answerMs);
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

module.exports = { runChecks, simOf, hands, find, KINDS, ANSWER_MS };
