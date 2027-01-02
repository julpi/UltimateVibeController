// What a person does with the deck, from beginning to end, on a made-up pad. Keys are found by what
// they show, as a person finds them, and every check reads the result off the pad or from the app.
//
// `kinds`: mock, with made-up sessions; scripted, with the real Claude Code and a made-up model; real,
// with real Claude. A check gets { sim, claude, press, turn, shows, ready, until }. `beside`: made-up sessions
// of the Claude app next to the real one; `open`: the one on screen.
const path = require('node:path');
const { spawn } = require('node:child_process');
const { clean } = require('./claude');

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
// What Claude was told after a question with choices.
const answers = claude => claude.said('user').filter(c => c.type === 'tool_result').map(c => JSON.stringify(c.content));
// Claude has asked to run the command, the pad shows it, and it is that command and no other.
async function asked(command, { claude, shows }) {
  claude.ask(command);
  await shows('Parcel', /needs you/i, 60000);
  must(claude.asks() === command, `it asks for something else: ${claude.asks()}`);
}
// For what this Claude cannot be asked for, such as a connector's request: runs the plugin's hook as Claude
// Code would. { out(), over(), end() }: what it answered, whether it has ended, and ending it, as Claude Code
// does once the request is answered elsewhere. It ends with the deck in any case.
function hook({ sim, claude }, what, event) {
  const [, session] = sim.log.map(l => /link: session (\S+) connected/.exec(l)).findLast(Boolean);
  const h = spawn(process.execPath, [path.join(__dirname, '..', '..', 'plugin', 'hooks', 'link.mjs'), what], {
    cwd: claude.work, stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...clean(process.env), DECK_LINK: '1', DECK_LINK_DIR: path.join(sim.home, 'Library', 'Application Support', 'ClaudeDeck') },
  });
  let out = '';
  let over = false;
  h.stdout.on('data', d => { out += d; });
  h.stdin.on('error', () => {});
  h.on('exit', () => { over = true; });
  h.stdin.end(JSON.stringify({ session_id: session, cwd: claude.work, ...event }));
  return { out: () => out, over: () => over, end: () => h.kill('SIGTERM') };
}
// A request of a claude.ai connector. Real Claude has none here, so the plugin is told of one.
// The turn before must be over for the deck too: a request that is open when a turn ends was answered.
async function connector({ sim, claude, shows }) {
  await shows('Parcel', /done/i);
  await rest(1000);
  const request = hook({ sim, claude }, 'permission', {
    hook_event_name: 'PermissionRequest', tool_name: 'mcp__mail__send', tool_input: { title: 'Weekly note' }, mcp_server: { name: 'claude.ai Mail', source: 'claudeai' },
  });
  await shows('Parcel', /needs you/i);
  return request;
}

// Steps of edit mode in the window: each waits until `test` holds for what the window is told.
function editing(sim, until) {
  let told = null;
  sim.onWindow = m => { if (m.op === 'edit' && 'on' in m) told = m; };
  return async (m, test, what) => { told = null; await sim.window({ op: 'edit', ...m }); await until(() => told && test(told), what); };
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
    name: 'an rc session: its key shows it in the Claude app, and the keys act on it', kinds: ['mock'],
    async run({ sim, press, shows, until }) {
      await sim.set('nightly', { rc: true, inApp: true, title: 'Nightly build', state: 'done' });
      await until(() => sim.session('nightly').connected, 'it connects to the deck');
      await shows('Nightly build', /done/i);
      await press('Nightly build');
      await until(() => sim.app().open === 'nightly', 'the app shows it');
      await sim.set('nightly', { state: 'input' });
      await shows('Nightly build', /needs you/i);
      await rest(READ_MS);
      await press('APPROVE');
      await until(() => sim.session('nightly').got.includes('allow'), 'Approve reaches it');
      must(sim.session('login').state === 'input' && !typed(sim, s => s.includes('ENTER')).length, 'the chat that was open before was answered too');
      await press('Tidy the docs');
      await until(() => sim.app().open === 'docs', 'another chat opens');
      await rest(600);
      await press('round2', { does: ({ sent }) => sent.some(c => c.keys === '{ESC}' && c.target === 'claude') });
      await until(() => sim.session('docs').state === 'done', 'and the keys act there');
      must(!sim.session('nightly').got.includes('stop'), 'the rc session was stopped too');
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
    name: 'the window has the keyboard: it lends it to the app for an answer, and gets it again', kinds: ['mock'],
    async run({ sim, press, until }) {
      let given = 0;
      let back = null;
      sim.onWindow = m => { if (m.op === 'takeBack') back = sim.sent.length; if (m.op === 'giveBack') { given = sim.sent.length + 1; sim.window({ op: 'keyboard', on: false }); } };
      await sim.window({ op: 'open' });
      await sim.window({ op: 'keyboard', on: true });
      await rest(READ_MS);
      await press('key8', { by: 'window' });
      await until(() => sim.session('login').state === 'working', 'the session goes on');
      must(given === 1, 'the answer was typed while the window had the keyboard');
      await until(() => back === 1, 'the window gets the keyboard again, after the answer');
    },
  },
  {
    name: 'edit mode: a button dropped on another changes places on the pad with Save, and not before', kinds: ['mock'],
    async run({ sim, press, shows, until }) {
      const step = editing(sim, until);
      const drop = () => step({ do: 'move', from: 'key8', to: 'key10' }, m => m.controls.key10.name === 'Approve', 'the window shows Approve on the new place');
      await sim.window({ op: 'open' });
      await step({ do: 'start' }, m => m.on, 'edit mode');
      await drop();
      await rest(500);
      must(/ship/i.test(sim.texts('key10').join(' ')), 'the pad changed before Save');
      await step({ do: 'cancel' }, m => !m.on, 'Cancel ends it');
      await rest(500);
      must(/ship/i.test(sim.texts('key10').join(' ')), 'Cancel changed the pad');
      await step({ do: 'start' }, m => m.on && m.controls.key10.name === 'Ship', 'the old places again');
      await drop();
      await step({ do: 'save' }, m => !m.on, 'Save ends it');
      await shows('key8', /ship/i);
      await rest(READ_MS);
      await press('key10');
      await until(() => sim.session('login').state === 'working', 'Approve acts from its new place');
    },
  },
  {
    name: 'edit mode: a configuration goes to a file and comes back', kinds: ['mock'],
    async run({ sim, shows, until }) {
      const step = editing(sim, until);
      const file = `${sim.home}/mine.json`;
      await sim.window({ op: 'open' });
      await step({ do: 'start' }, m => m.on, 'edit mode');
      await step({ do: 'set', id: 'key10', field: 'label', value: 'Push' }, m => m.on && !m.said, 'the new name is taken');
      await step({ do: 'saveFile', path: file }, m => m.fine, 'it is saved to the file');
      await step({ do: 'cancel' }, m => !m.on, 'Cancel ends it');
      await step({ do: 'start' }, m => m.on && !m.dirty, 'nothing was kept');
      await step({ do: 'loadFile', path: file }, m => m.fine && m.dirty, 'the file is loaded');
      await step({ do: 'save' }, m => !m.on, 'Save ends it');
      await shows('key10', /push/i);
    },
  },
  {
    name: 'the window: "?" says what each press does, and a modifier makes that press', kinds: ['mock'],
    async run({ sim, until }) {
      let help = null;
      sim.onWindow = m => { if (m.op === 'help') help = m; };
      await sim.window({ op: 'open' });
      await sim.window({ op: 'help', on: true });
      await until(() => help, 'what the buttons do');
      const row = help.rows.find(r => r.controls.includes('key9'));
      must(row.name === 'Reject' && row.does.map(d => d.gesture).join() === 'single,long', `Reject is told as ${JSON.stringify(row)}`);
      await rest(READ_MS);
      // Held, Reject empties the message box. It must not answer the request on screen.
      await sim.window({ op: 'press', control: 'key9', as: 'long' });
      await until(() => sim.sent.length > 0, 'the hold acts');
      must(sim.session('login').state === 'input', 'a held Reject answered the request');
      await sim.window({ op: 'press', control: 'key8', as: 'double' });
      await rest(800);
      must(sim.session('login').state === 'input', 'a double press of Approve, which is set to nothing, answered the request');
    },
  },
  {
    name: 'Approve held on a card of the app: its other choices, and a press gives that one', kinds: ['mock'],
    async run({ sim, press, until }) {
      await rest(READ_MS);
      for (const [words, allowed] of [['Always allow', 'always'], ['Allow, then', 'auto'], ['Allow once', 'once']]) {
        await sim.set('login', { state: 'input' });
        await until(() => sim.texts('key8').includes('APPROVE'), 'a request is open');
        await rest(READ_MS);
        await sim.hold('key8');
        await until(() => sim.keyOf('FROM NOW ON'), 'what the card offers');
        must(sim.session('login').state === 'input', 'looking at the card answered it');
        await rest(600);
        await press(words);
        await until(() => sim.session('login').allowed === allowed && sim.session('login').state === 'working', `${allowed} is what the card was told`);
      }
      must(!typed(sim, s => s.includes('ENTER')).length, 'a shortcut was typed as well');
    },
  },
  {
    name: 'Approve held on a card of the app, and another request comes: no choice answers it', kinds: ['mock'],
    async run({ sim, until }) {
      await rest(READ_MS);
      await sim.hold('key8');
      await until(() => sim.keyOf('FROM NOW ON'), 'what the card offers');
      await rest(600);
      const always = sim.keyOf('FROM NOW ON');
      await sim.set('login', { state: 'input', summary: 'npm publish' });
      await sim.tap(always);
      await rest(2000);
      must(sim.session('login').state === 'input' && !sim.session('login').allowed, 'a choice for the request before answered this one');
      must(!sim.keyOf('FROM NOW ON'), 'the choices of the request before are still up');
    },
  },
  {
    name: 'Approve held on a card of the app: Reject there turns that card down, and nothing once you change chat', kinds: ['mock'],
    async run({ sim, press, until }) {
      const page = async () => {
        await rest(READ_MS);
        await sim.hold('key8');
        await until(() => sim.keyOf('FROM NOW ON'), 'what the card offers');
        await rest(600);
      };
      await page();
      await press('REJECT');
      await until(() => sim.session('login').state === 'done', 'the card is turned down');
      for (const id of ['login', 'export']) await sim.set(id, { state: 'input' });
      await page();
      const reject = sim.keyOf('REJECT');
      await sim.down(reject); // the finger is on the key when the chat changes
      await sim.open('export');
      await rest(300);
      await sim.up(reject);
      await rest(2000);
      must(sim.session('login').state === 'input', 'the chat you left was answered');
      must(sim.session('export').state === 'input', 'a press for the chat before answered this one');
    },
  },
  {
    name: 'Reject held on a card of the app opens its note, and denies nothing yet', kinds: ['mock'],
    async run({ sim, until }) {
      await rest(READ_MS);
      await sim.hold('key9');
      await until(() => sim.session('login').note, 'the card has its field open');
      must(sim.session('login').state === 'input', 'it was denied before you wrote anything');
    },
  },
  {
    name: 'a note open on a card of the app: a tap on Approve does not send it, and allows once the note is closed', kinds: ['mock'],
    async run({ sim, until }) {
      await rest(READ_MS);
      await sim.hold('key9');
      await until(() => sim.session('login').note, 'the card has its field open');
      await rest(600);
      for (const key of ['key8', 'key9']) {
        await sim.tap(key);
        await rest(1500);
        must(sim.session('login').state === 'input' && sim.session('login').note, 'a tap sent the note, which denies');
      }
      await sim.closeNote('login');
      await rest(300);
      await sim.tap('key8');
      await until(() => sim.session('login').state === 'working', 'Approve allows it');
      must(!typed(sim, s => s.includes('ENTER')).length, 'a shortcut was typed');
      // The next request is none of that: Approve is a shortcut again.
      await sim.set('login', { state: 'input', summary: 'npm publish' });
      await rest(READ_MS);
      await sim.tap('key8');
      await until(() => typed(sim, s => s.includes('ENTER')).length && sim.session('login').state === 'working', 'the next request is allowed');
    },
  },
  {
    name: 'notes open on the cards of two chats: a tap on Approve sends neither', kinds: ['mock'],
    async run({ sim, until }) {
      const noteIn = async id => {
        await sim.open(id);
        await rest(READ_MS);
        await sim.hold('key9');
        await until(() => sim.session(id).note, 'the card has its field open');
        await rest(600);
      };
      await sim.set('export', { state: 'input' });
      await noteIn('login');
      await noteIn('export');
      for (const id of ['login', 'export']) {
        await sim.open(id);
        await rest(READ_MS);
        await sim.tap('key8');
        await rest(1500);
        must(sim.session(id).state === 'input' && sim.session(id).note, `a tap sent the note of ${id}, which denies`);
      }
    },
  },
  {
    name: 'Approve held: Allow once from the choices runs the command', kinds: ['scripted', 'real'],
    async run({ sim, claude, press, shows, until, ready }) {
      await ready();
      await asked('touch made-by-claude', { claude, shows });
      await press('Parcel');
      await rest(READ_MS);
      await sim.hold('key8');
      await until(() => sim.keyOf('Allow once'), 'the choices');
      must(!claude.did('made-by-claude'), 'holding Approve ran it');
      await rest(600);
      await press('Allow once');
      await until(() => claude.did('made-by-claude'), 'the command runs', 20000);
    },
  },
  {
    name: 'Approve held: after Always allow, Claude does not ask for the like again', kinds: ['scripted', 'real'],
    async run({ sim, claude, press, shows, until, ready }) {
      await ready();
      await asked('touch first', { claude, shows });
      await press('Parcel');
      await rest(READ_MS);
      await sim.hold('key8');
      await until(() => sim.keyOf('Always allow'), 'the choices');
      await rest(600);
      await press('Always allow');
      await until(() => claude.did('first'), 'the command runs', 20000);
      await shows('Parcel', /done/i, 60000);
      claude.ask('touch second');
      await until(() => claude.did('second'), 'the next one runs without a question', 60000);
    },
  },
  {
    name: 'Reject held: your words reach Claude with the rejection', kinds: ['scripted', 'real'],
    async run({ sim, claude, press, shows, until, ready }) {
      await ready();
      await asked('touch made-by-claude', { claude, shows });
      await press('Parcel');
      await rest(READ_MS);
      await sim.hold('key9');
      await until(() => sim.asking(), 'the window for your words');
      await sim.typeIn('Use another name');
      await until(() => answers(claude).some(a => a.includes('Use another name')), 'Claude hears them', 20000);
      must(!claude.did('made-by-claude'), 'the command ran all the same');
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
    name: 'a question: choose on the pad, and nothing goes out before Send', kinds: ['scripted', 'real'],
    async run({ claude, press, shows, ready, until }) {
      await ready();
      claude.say(QUESTION);
      await shows('Parcel', /question/i, 60000);
      await press('Parcel');
      await rest(READ_MS);
      await press('Answer');
      await press('SQLite');
      await rest(1000);
      must(!answers(claude).length, 'an answer went out before Send');
      await press('SEND');
      await until(() => answers(claude).some(a => /"=\\*"SQLite/.test(a)), 'Claude is told SQLite', 10000);
    },
  },
  {
    name: 'a question: Skip, held, tells Claude it was skipped', kinds: ['scripted', 'real'],
    async run({ sim, claude, press, shows, ready, until }) {
      await ready();
      claude.say(QUESTION);
      await shows('Parcel', /question/i, 60000);
      await press('Parcel');
      await rest(READ_MS);
      await sim.hold(sim.keyOf('SKIP'));
      await until(() => answers(claude).length, 'Claude goes on', 10000);
      must(!answers(claude).some(a => /=\\*"(SQLite|Postgres)/.test(a)), 'Skip gave an answer');
    },
  },
  {
    name: 'a question: Send pressed just as another chat is opened sends nothing', kinds: ['scripted', 'real'], open: 'docs', beside: true,
    async run({ sim, claude, press, shows, ready }) {
      await ready();
      claude.say(QUESTION);
      await shows('Parcel', /question/i, 60000);
      await press('Parcel');
      await rest(READ_MS);
      await press('Answer');
      await press('SQLite');
      const send = sim.keyOf('SEND');
      await sim.open('export');
      await sim.tap(send);
      await rest(2000);
      must(!answers(claude).length && !sim.sent.length, 'the press was acted on');
      await shows('Parcel', /question/i);
    },
  },
  {
    name: 'a connector request: the session needs you, and Approve and Reject leave it to the phone', kinds: ['scripted', 'real'],
    async run({ sim, claude, press, shows, ready, until }) {
      await ready();
      const request = await connector({ sim, claude, shows });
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
    async run({ sim, claude, press, shows, ready, until }) {
      await ready();
      const request = await connector({ sim, claude, shows });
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
    name: 'a connector request in a hidden session: it comes back when something new happens', kinds: ['scripted', 'real'],
    async run({ sim, claude, shows, ready, until }) {
      await ready();
      await connector({ sim, claude, shows });
      await rest(READ_MS);
      await sim.hold(sim.keyOf('Parcel'));
      await until(() => !sim.keyOf('Parcel'), 'the session is hidden');
      await rest(2000);
      must(!sim.keyOf('Parcel'), 'it came back by itself');
      hook({ sim, claude }, 'event', { hook_event_name: 'PostToolUse', tool_name: 'Bash' });
      await shows('Parcel', /needs you/i);
    },
  },
];

module.exports = { CHECKS, SESSIONS, QUESTION };
