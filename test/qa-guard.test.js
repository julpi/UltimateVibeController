// What the Claudes that QA starts can do on the computer it runs on: the session under test only the
// command it was asked for, the tester only its simulated pad.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { refuse, guarded } = require('../tools/qa/guard');
const { runChecks } = require('../tools/qa/run');
const { startClaude } = require('../tools/qa/claude');
const { startModel } = require('../tools/qa/model');
const hasClaude = spawnSync('claude', ['--version']).status === 0;

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-')); for (const f of ['pr.md', 'look-1.png']) fs.writeFileSync(path.join(dir, f), ''); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const bash = (command, more = {}) => ({ tool_name: 'Bash', tool_input: { command, ...more }, cwd: dir });

test('the session under test: the command it was asked for, to the letter, in its folder, and no other tool', () => {
  const may = use => !refuse({ commands: ['touch a'], in: dir }, use);
  assert.ok(may(bash('touch a')));
  assert.ok(may({ tool_name: 'AskUserQuestion', tool_input: {}, cwd: dir }));
  for (const c of ['touch b', 'touch a; id', 'touch a ', 'cat ~/.ssh/id_rsa', undefined]) assert.ok(!may(bash(c)), String(c));
  assert.ok(!may(bash('touch a', { run_in_background: true })));
  assert.ok(!may({ ...bash('touch a'), cwd: os.homedir() }));
  for (const t of ['Write', 'Edit', 'Read', 'WebFetch', 'Agent', 'mcp__x__y']) assert.ok(!may({ tool_name: t, tool_input: {}, cwd: dir }), t);
  assert.ok(refuse({}, bash('touch a')));
  // Not even when it is on the list.
  for (const c of ['id', 'touch ../a', 'touch a; id', 'touch -t a', 'touch a\nid']) assert.ok(refuse({ commands: [c], in: dir }, bash(c)), c);
  assert.equal(refuse({ commands: ['touch a; sleep 45; touch b'], in: dir }, bash('touch a; sleep 45; touch b')), '');
  assert.ok(refuse({ in: dir }, bash(undefined)));
});

test('the tester: ./pad and its own files', () => {
  const may = use => !refuse({ pad: dir }, use);
  for (const c of ['./pad look', './pad press key8 && ./pad press key9; ./pad sent', './pad press key8\n./pad log 20', "./pad config '{\"dimLevel\": 0}'",
    './pad set login state=input "title=Fix; it && go"', 'grep -n -i "the window" pr.md README.md', 'grep -A 5 window README.md', './pad press key8 && sleep 1 && ./pad look']) assert.ok(may(bash(c)), c);
  for (const c of ['ls', 'cat pr.md', './pad look > /tmp/x', './pad look | sh', './pad look & id', './pad $(id)', './pad "$(id)"', './pad "`id`"', './pad look; id', './pad look\nid', './padx',
    'grep "-f/etc/passwd" pr.md', "grep '--file=/etc/passwd' pr.md", "grep -n '-r' pr.md", 'grep -f /etc/passwd pr.md', 'grep -r x /etc pr.md', 'grep x /etc/passwd', 'grep x ../pr.md', 'sleep 1 x', './pad press key1 || id', "./pad 'a' 'b'id\\;x", '', undefined]) assert.ok(!may(bash(c)), String(c));
  const read = f => may({ tool_name: 'Read', tool_input: { file_path: f }, cwd: dir });
  assert.ok(read(path.join(dir, 'look-1.png')) && read('pr.md'));
  fs.symlinkSync('/etc/passwd', path.join(dir, 'link'));
  for (const f of ['/etc/passwd', path.join(dir, '..', 'x'), path.join(dir, 'link'), path.join(dir, 'none')]) assert.ok(!read(f), f);
  assert.ok(!may({ tool_name: 'Write', tool_input: { file_path: path.join(dir, 'pad') }, cwd: dir }));
  assert.ok(may({ tool_name: 'StructuredOutput', tool_input: {}, cwd: dir }));
});

test('a Claude Code that does not ask the guard is given nothing to do', { skip: !hasClaude && 'Claude Code is not installed' }, async () => {
  const model = await startModel();
  // As where an organisation has switched such hooks off.
  const claude = await startClaude({ sim: { home: dir }, plugin: path.join(__dirname, '..', 'plugin'), url: model.url, guard: () => [] });
  try {
    await assert.rejects(claude.ready(3000), /guard/);
    assert.equal(claude.did('not-allowed'), false);
  } finally { await claude.stop(); model.stop(); }
});

test('as Claude Code calls it, and when it cannot tell', () => {
  const rules = path.join(dir, "it's.json");
  const { command } = JSON.parse(guarded(rules)[1]).hooks.PreToolUse[0].hooks[0];
  const ask = use => spawnSync('sh', ['-c', command], { input: typeof use === 'string' ? use : JSON.stringify(use), encoding: 'utf8' }).status;
  assert.equal(ask(bash('touch a')), 2, 'no rules');
  fs.writeFileSync(rules, JSON.stringify({ commands: ['touch a'], in: dir }));
  assert.equal(ask(bash('touch a')), 0);
  assert.equal(ask(bash('id')), 2);
  assert.equal(ask('not json'), 2);
});

test('a command Claude was not asked for never comes to the pad, and does not run', { skip: !hasClaude && 'Claude Code is not installed' }, async () => {
  const other = path.join(dir, 'made');
  let said = [];
  const [r] = await runChecks({
    tree: path.join(__dirname, '..'), kinds: ['scripted'], sessions: [], answerMs: Infinity,
    checks: [{
      name: 'x', kinds: ['scripted'],
      async run({ sim, claude, ready, until }) {
        await ready();
        // The made-up model runs what it is told; only `ask` puts a command on the list.
        claude.say(`The shell command: touch ${other}`);
        await until(() => claude.messages.some(m => m.type === 'result'), 'the turn ends', 30000);
        said = claude.said('user').filter(c => c.type === 'tool_result');
        if (/needs you/i.test(sim.texts('key1').join(' '))) throw new Error('it was asked on the pad');
      },
    }],
  });
  assert.equal(r.passed, true, r.why);
  assert.match(JSON.stringify(said), /may only run the command it was asked for/);
  assert.equal(fs.existsSync(other), false);
});
