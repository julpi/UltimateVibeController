// Fails when config.example.json no longer matches the code: a setting the deck reads is
// missing from it, it lists one the deck does not read, or a value differs from the code's
// default. Run after adding or changing a setting:  npm run check:config
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const example = JSON.parse(fs.readFileSync(path.join(root, 'config.example.json'), 'utf8'));
const problems = [];

// Every key the deck reads from config.json, found in the source.
const read = new Set();
const walk = dir => {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.js')) {
      const src = fs.readFileSync(p, 'utf8');
      for (const m of src.matchAll(/\b(?:loadConfig\(\)|cfg|CONFIG)\.([a-zA-Z]+)/g)) read.add(m[1]);
    }
  }
};
walk(path.join(root, 'src'));
const { DEFAULT_CONFIG } = require('../src/store');
for (const k of Object.keys(DEFAULT_CONFIG)) read.add(k);
// Read by the code but left out of the sample on purpose: a low-level hardware override, and the
// older per-action "gestures" setting, which the layout section replaces.
const HIDDEN = new Set(['modeByte', 'gestures']);

for (const k of read) if (!HIDDEN.has(k) && !(k in example)) problems.push(`missing from the sample: ${k}`);
for (const k of Object.keys(example)) if (k !== '$comment' && !read.has(k)) problems.push(`not read by the deck: ${k}`);
for (const [k, v] of Object.entries(DEFAULT_CONFIG)) {
  if (JSON.stringify(example[k]) !== JSON.stringify(v)) problems.push(`${k}: sample ${JSON.stringify(example[k])}, code ${JSON.stringify(v)}`);
}

// The layout section is the shipped default layout, in full.
const DEFAULT_LAYOUT = require('../src/default-layout.json');
if (JSON.stringify(example.layout) !== JSON.stringify(DEFAULT_LAYOUT)) problems.push('layout: sample differs from src/default-layout.json');

// Shortcut defaults (macOS), straight from the providers.
for (const [file, key] of [['claude', 'claudeShortcuts'], ['codex', 'codexShortcuts']]) {
  const src = fs.readFileSync(path.join(root, 'src', 'providers', `${file}.js`), 'utf8');
  const m = /const SHORTCUTS = IS_MAC\s*\?\s*(\{[\s\S]*?\})\s*\n\s*:/.exec(src);
  if (!m) { problems.push(`${file}.js: SHORTCUTS not found`); continue; }
  const code = Function(`return (${m[1]})`)();
  const sample = example[key] || {};
  for (const [name, v] of Object.entries(code)) if (sample[name] !== v) problems.push(`${key}.${name}: sample ${JSON.stringify(sample[name])}, code ${JSON.stringify(v)}`);
  for (const name of Object.keys(sample)) if (!(name in code) && sample[name] !== '') problems.push(`${key}.${name}: not a default shortcut`);
}

// Literal defaults written inline in the code.
const inline = {
  brightness: [/CONFIG\.brightness \?\? (\d+)/, 'protocol.js'],
  stripPx: [/CONFIG\.stripPx\) \|\| (\d+)/, 'protocol.js'],
  keyPx: [/DEFAULT_KEY_PX = (\d+)/, 'protocol.js'],
  holdCancelMs: [/holdCancelMs\) \|\| (\d+)/, 'gestures.js'],
  tapWindowMs: [/tapWindowMs \?\? (\d+)/, 'gestures.js'],
  effortApplyMs: [/effortApplyMs \?\? (\d+)/, 'main.js'],
  voiceHoldStartMs: [/voiceHoldStartMs \?\? (\d+)/, 'main.js'],
  voiceSendMs: [/voiceSendMs \?\? (\d+)/, 'main.js'],
};
for (const [k, [re, file]] of Object.entries(inline)) {
  const m = re.exec(fs.readFileSync(path.join(root, 'src', file), 'utf8'));
  if (!m) problems.push(`${k}: default not found in ${file}`);
  else if (Number(m[1]) !== example[k]) problems.push(`${k}: sample ${example[k]}, code ${m[1]}`);
}

if (problems.length) { console.error(problems.map(p => `- ${p}`).join('\n')); process.exit(1); }
console.log(`config.example.json matches the code (${read.size - HIDDEN.size} settings)`);
