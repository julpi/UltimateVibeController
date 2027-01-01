// Which Claude project a session belongs to, read from what the Claude app leaves on disk.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-claude-project-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.LOCALAPPDATA = path.join(home, 'Local');
process.env.APPDATA = path.join(home, 'Roaming');
delete process.env.CLAUDE_CONFIG_DIR;
const { ROAMING, CLAUDE_HOME } = require('../src/platform');
const { readProject } = require('../src/claude-project');
const claude = require('../src/providers/claude');
const { DEFAULT_CONFIG } = require('../src/store');
after(() => fs.rmSync(home, { recursive: true, force: true }));

const line = o => `${JSON.stringify(o)}\n`;
const wake = id => line({ type: 'queue-operation', content: `<wake reason="mention">\n  <project id="${id}" type="project">` });
const prompt = (id, name) => line({ type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: ['intro', `## Where you are\n\nProject: "${name}" (id: \`${id}\`)\nVisibility: private.`] } });
const filler = n => line({ type: 'user', content: 'x'.repeat(n) });
let n = 0;
const file = text => { const f = path.join(home, `t${n++}.jsonl`); fs.writeFileSync(f, text); return f; };

test('the id and the name, from the prompt the app recorded', () => {
  assert.deepEqual(readProject(file(filler(700e3) + prompt('chan_A1', 'Garden "plan"'))), { id: 'chan_A1', name: 'Garden "plan"' });
});

test('the wake gives the id when no name is recorded', () => {
  assert.deepEqual(readProject(file(wake('chan_A1') + filler(10))), { id: 'chan_A1', name: '' });
});

test('a name counts only with the same id as the wake', () => {
  assert.deepEqual(readProject(file(wake('chan_A1') + prompt('chan_B2', 'Other'))), { id: 'chan_A1', name: '' });
});

test('nothing recorded, no file, a cut line or a mention in a message: no project', () => {
  assert.equal(readProject(file(filler(10))), null);
  assert.equal(readProject(path.join(home, 'missing.jsonl')), null);
  assert.equal(readProject(file(prompt('chan_A1', 'Garden').slice(0, 90))), null);
  assert.equal(readProject(file(line({ type: 'user', content: 'Project: "Fake" (id: `chan_F`)' }))), null);
});

test('only the start of a long transcript is read', () => {
  assert.equal(readProject(file(filler(500) + prompt('chan_A1', 'Garden')), 400), null);
});

// Through the provider: a session record and its transcript, as the app lays them out.
const dir = path.join(ROAMING, 'Claude', 'claude-code-sessions', 'acct', 'org');
function session(id, spawn, text) {
  fs.mkdirSync(dir, { recursive: true });
  const at = Date.now();
  fs.writeFileSync(path.join(dir, `local_${id}.json`), JSON.stringify({ sessionId: `local_${id}`, cliSessionId: `cli-${id}`, cwd: '/w/app', title: id, lastActivityAt: at, createdAt: at, remoteControlSpawn: spawn }));
  const t = path.join(CLAUDE_HOME, 'projects', '-w-app');
  fs.mkdirSync(t, { recursive: true });
  if (text !== null) fs.writeFileSync(path.join(t, `cli-${id}.jsonl`), text);
}
const recordOf = id => claude.snapshot(DEFAULT_CONFIG).records.find(r => r.id === `local_${id}`);

test('a thread of a project with a coordinator chat carries its project', () => {
  session('thread', { projectThreadChild: true }, wake('chan_A1') + prompt('chan_A1', 'Garden'));
  assert.deepEqual(recordOf('thread').claudeProject, { id: 'chan_A1', name: 'Garden' });
});

test('any other session carries none, whatever its transcript says', () => {
  session('plain', undefined, prompt('chan_A1', 'Garden'));
  session('rc', { rcChild: false }, prompt('chan_A1', 'Garden'));
  assert.equal(recordOf('plain').claudeProject, null);
  assert.equal(recordOf('rc').claudeProject, null);
});

test('a project not readable yet is looked up again; one found stays', () => {
  session('late', { projectThreadChild: true }, null);
  assert.equal(recordOf('late').claudeProject, null);
  session('late', { projectThreadChild: true }, wake('chan_A1'));
  assert.deepEqual(recordOf('late').claudeProject, { id: 'chan_A1', name: '' });
  session('late', { projectThreadChild: true }, wake('chan_A1') + prompt('chan_A1', 'Garden'));
  assert.deepEqual(recordOf('late').claudeProject, { id: 'chan_A1', name: 'Garden' });
  session('late', { projectThreadChild: true }, null);
  fs.rmSync(path.join(CLAUDE_HOME, 'projects', '-w-app', 'cli-late.jsonl'));
  assert.deepEqual(recordOf('late').claudeProject, { id: 'chan_A1', name: 'Garden' });
});
