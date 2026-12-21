// config.example.json must keep matching the code: the same check as `npm run check:config`.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

test('config.example.json matches the code', () => {
  const script = path.join(__dirname, '..', 'tools', 'check-config-example.js');
  try {
    execFileSync(process.execPath, [script], { stdio: 'pipe' });
  } catch (e) {
    assert.fail(String(e.stderr || e.message));
  }
});
