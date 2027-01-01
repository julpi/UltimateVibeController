// What a person does with the deck, from beginning to end, on a made-up pad. Keys are found by what
// they show, as a person finds them, and every check reads the result off the pad or from the app.
//
// `kinds`: mock, with made-up sessions; scripted, with the real Claude Code and a made-up model; real,
// with real Claude. A check gets { sim, claude, press, turn, shows, ready, until }. `beside`: made-up sessions
// of the Claude app next to the real one; `open`: the one on screen.
const QUESTION = 'Use the AskUserQuestion tool once, with two choices, Postgres and SQLite. The question: Which database?';
const SESSIONS = [
  { id: 'login', title: 'Fix the login', project: 'web', state: 'input', ago: 2 },
  { id: 'docs', title: 'Tidy the docs', project: 'web', state: 'working', ago: 4 },
  { id: 'export', title: 'Add the export', project: 'api', state: 'done', ago: 9 },
];
const must = (ok, why) => { if (!ok) throw new Error(why); };
const typed = (sim, test) => sim.sent.filter(c => test(JSON.stringify(c)));
// A person reads a request first; the deck takes no answer to one that has only just appeared.
const READ_MS = 1500;
const rest = ms => new Promise(r => setTimeout(r, ms));
// Claude has asked to run the command, the pad shows it, and it is that command and no other.
async function asked(command, { claude, shows }) {
  claude.ask(command);
  await shows('Parcel', /needs you/i, 60000);
  must(claude.asks() === command, `it asks for something else: ${claude.asks()}`);
}
// A request of a claude.ai connector. Real Claude has none here, so the plugin is told of one.
// The turn before must be over for the deck too: a request that is open when a turn ends was answered.
async function connector({ claude, shows }) {
  await shows('Parcel', /done/i);
  await rest(1000);
  const request = claude.hook('permission', {
    hook_event_name: 'PermissionRequest', tool_name: 'mcp__mail__send', tool_input: { title: 'Weekly note' }, mcp_server: { name: 'claude.ai Mail', source: 'claudeai' },
  });
  await shows('Parcel', /needs you/i);
  return request;
}

const CHECKS = [
  {
    name: 'every session shows what it is doing', kinds: ['mock'],
    async run({ sim, shows }) {
      await shows('Fix the login', /needs you/i);
      await shows('Tidy the docs', /working/i);
      await shows('Add the export', /done/i);
      await sim.set('docs', { state: 'error' });
      await shows('Tidy the docs', /error/i);
    },
  },
  {
    name: 'Approve lets the open request through', kinds: ['mock'],
    async run({ sim, press, until }) {
      await press('APPROVE');
      await until(() => sim.session('login').state === 'working', 'the session goes on');
    },
  },
  {
    name: 'Reject turns it down', kinds: ['mock'],
    async run({ sim, press, until }) {
      await press('REJECT');
      await until(() => sim.session('login').state === 'done', 'the session ends its turn');
    },
  },
  {
    name: 'a request in another chat waits until you open that chat', kinds: ['mock'], open: 'export',
    async run({ sim, press, until }) {
      await press('APPROVE');
      await rest(500);
      must(sim.session('login').state === 'input' && !typed(sim, s => s.includes('ENTER')).length, 'Approve acted on a chat that is not on screen');
      await press('Fix the login');
      await until(() => sim.app().open === 'login', 'the chat opens');
      await rest(600);
      await press('APPROVE');
      await until(() => sim.session('login').state === 'working', 'and Approve acts there');
    },
  },
  {
    name: 'Stop ends a turn', kinds: ['mock'], open: 'docs',
    async run({ sim, press, until }) {
      await press('round2', { does: ({ sent }) => sent.some(c => c.keys === '{ESC}' && c.target === 'claude') });
      await until(() => sim.session('docs').state === 'done', 'the session stops');
    },
  },
  {
    name: 'New, and then a message', kinds: ['mock'],
    async run({ sim, press, until }) {
      await press('NEW');
      await until(() => /^new-/.test(sim.app().open), 'a new chat opens');
      await rest(900);
      await press('SHIP');
      await until(() => sim.app().sessions[sim.app().open].state === 'working', 'and works on the message');
    },
  },
  {
    name: 'dictation: one press starts it, the next sends it', kinds: ['mock'], open: 'export',
    async run({ sim, press, until }) {
      const dictates = { does: ({ sent }) => sent.some(c => c.keys === '#d' && c.target === 'claude') };
      await press('round1', dictates);
      await until(() => sim.sent.length === 1, 'it starts');
      await rest(900);
      must(sim.sent.length === 1, 'something was sent before the second press');
      await press('round1', dictates);
      await until(() => typed(sim, s => s.includes('ENTER')).length === 1, 'it is sent');
    },
  },
  {
    name: 'the knob sets the effort of the chat on screen', kinds: ['mock'], open: 'export',
    async run({ sim, turn, until }) {
      await turn(1, 'xhigh');
      await until(() => sim.session('export').effort === 'xhigh', 'one step up');
      must(sim.session('login').effort === 'high', 'another session changed too');
    },
  },
  {
    name: 'pulled out and plugged in again, it goes on', kinds: ['mock'],
    async run({ sim, press, shows, until }) {
      await sim.unplug();
      await rest(300);
      await sim.plug();
      await shows('Fix the login', /needs you/i, 15000);
      await press('APPROVE');
      await until(() => sim.session('login').state === 'working', 'and the keys work');
    },
  },
  {
    name: 'many presses in a row are all answered in time', kinds: ['mock'],
    async run({ sim, press }) {
      // Two presses of one key within a third of a second are a double press.
      for (let i = 0; i < 12; i++) { await press(['Tidy the docs', 'Add the export'][i % 2]); await rest(160); }
      must(sim.sent.filter(c => c.op === 'open').length === 12, `12 presses opened ${sim.sent.filter(c => c.op === 'open').length} chats`);
    },
  },
  {
    name: 'the window: a click answers the request on screen, as the pad does', kinds: ['mock'],
    async run({ sim, press, until }) {
      await sim.window({ op: 'open' });
      await rest(READ_MS);
      await press('key8', { by: 'window' });
      await until(() => sim.session('login').state === 'working', 'the session goes on');
      await sim.window({ op: 'close' });
      await sim.open('docs');
      await rest(READ_MS);
      await press('Fix the login');
      await until(() => sim.app().open === 'login', 'the pad goes on without the window');
    },
  },
  {
    name: 'the window has the keyboard: it gives it back before an answer goes out', kinds: ['mock'],
    async run({ sim, press, until }) {
      let given = 0;
      sim.onWindow = m => { if (m.op === 'giveBack') { given = sim.sent.length + 1; sim.window({ op: 'keyboard', on: false }); } };
      await sim.window({ op: 'open' });
      await sim.window({ op: 'keyboard', on: true });
      await rest(READ_MS);
      await press('key8', { by: 'window' });
      await until(() => sim.session('login').state === 'working', 'the session goes on');
      must(given === 1, 'the answer was typed while the window had the keyboard');
    },
  },
  {
    name: 'Approve runs the command Claude asks for', kinds: ['scripted', 'real'],
    async run({ claude, press, shows, until, ready }) {
      await ready();
      await asked('touch made-by-claude', { claude, shows });
      await rest(300);
      must(!claude.did('made-by-claude'), 'it ran before anyone approved it');
      await press('Parcel');
      await rest(READ_MS);
      await press('APPROVE');
      await until(() => claude.did('made-by-claude'), 'the command runs', 20000);
      await shows('Parcel', /done/i, 60000);
    },
  },
  {
    name: 'Reject keeps it from running, and Claude is told', kinds: ['scripted', 'real'],
    async run({ claude, press, shows, until, ready }) {
      await ready();
      await asked('touch made-by-claude', { claude, shows });
      await press('Parcel');
      await rest(READ_MS);
      await press('REJECT');
      await until(() => claude.said('user').some(c => c.type === 'tool_result' && c.is_error), 'Claude hears no', 20000);
      await rest(1000);
      must(!claude.did('made-by-claude'), 'the command ran all the same');
    },
  },
  {
    name: 'Stop ends a command that is running', kinds: ['scripted', 'real'],
    async run({ claude, press, shows, until, ready }) {
      await ready();
      await asked('touch started; sleep 45; touch finished', { claude, shows });
      await press('Parcel');
      await rest(READ_MS);
      await press('APPROVE');
      await until(() => claude.did('started'), 'it starts', 20000);
      const turns = () => claude.messages.filter(m => m.type === 'result').length;
      await rest(600);
      await press('round2', { does: ({ log }) => log.some(l => l.includes(`link: stop on rc_${claude.id()}: done`)) });
      await until(() => turns() > 0, 'the turn ends', 15000);
      must(!claude.did('finished'), 'it went on to the end');
    },
  },
  {
    name: 'a message sent from the pad reaches Claude, which answers', kinds: ['scripted', 'real'],
    async run({ claude, press, until, ready }) {
      await ready();
      claude.say('Say hello in one word, without a tool.');
      await until(() => claude.messages.some(m => m.type === 'result'), 'the first answer', 60000);
      const before = claude.said('assistant').length;
      await press('Parcel');
      await press('SHIP');
      await until(() => claude.said('assistant').length > before, 'an answer to what the key sent', 60000);
    },
  },
  {
    name: 'a question is shown as waiting for you, and Approve does not answer it', kinds: ['scripted', 'real'],
    async run({ claude, press, shows, ready }) {
      await ready();
      claude.say(QUESTION);
      await shows('Parcel', /needs you/i, 60000);
      await press('Parcel');
      await rest(READ_MS);
      await press('APPROVE');
      await rest(1500);
      must(!claude.said('user').some(c => c.type === 'tool_result'), 'Approve answered a question with choices');
    },
  },
  {
    name: 'a connector request: the session needs you, and Approve and Reject leave it to the phone', kinds: ['scripted'],
    async run({ sim, claude, press, shows, ready, until }) {
      await ready();
      const request = await connector({ claude, shows });
      await press('Parcel');
      await rest(READ_MS);
      await press('APPROVE');
      await press('REJECT');
      await rest(500);
      must(!request.out() && !request.over(), `the pad answered it: ${request.out()}`);
      await shows('Parcel', /needs you/i);
      request.end();
      await until(() => request.over(), 'the phone answers it');
      await until(() => !sim.texts(sim.keyOf('Parcel')).join(' ').match(/needs you/i), 'the session no longer needs you');
    },
  },
  {
    name: 'a connector request next to a command: Approve answers the command only', kinds: ['scripted', 'real'],
    async run({ claude, press, shows, ready, until }) {
      await ready();
      const request = await connector({ claude, shows });
      claude.ask('touch made-by-claude');
      await until(() => claude.asks() === 'touch made-by-claude', 'Claude asks for the command', 60000);
      await press('Parcel');
      await rest(READ_MS);
      await press('APPROVE');
      await until(() => claude.did('made-by-claude'), 'the command runs', 20000);
      must(!request.out(), `the connector got an answer too: ${request.out()}`);
      await shows('Parcel', /done/i, 60000);
    },
  },
  {
    name: 'a connector request in a hidden session: it comes back when something new happens', kinds: ['scripted'],
    async run({ sim, claude, shows, ready, until }) {
      await ready();
      await connector({ claude, shows });
      await rest(READ_MS);
      await sim.hold(sim.keyOf('Parcel'));
      await until(() => !sim.keyOf('Parcel'), 'the session is hidden');
      await rest(2000);
      must(!sim.keyOf('Parcel'), 'it came back by itself');
      claude.hook('event', { hook_event_name: 'PostToolUse', tool_name: 'Bash' });
      await shows('Parcel', /needs you/i);
    },
  },
];

module.exports = { CHECKS, SESSIONS, QUESTION };
