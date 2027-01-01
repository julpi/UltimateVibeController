// Every word on the pad comes from src/lang/, and every language's words fit their screens.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Resvg } = require('@resvg/resvg-js');
const L = require('../src/locale');
const R = require('../src/render');
const { FONT_FILES, FONT_FAMILY } = require('../src/platform');

const SRC = path.join(__dirname, '..', 'src');
after(() => L.apply({}));

// Every face with words of the deck's own, in every state that changes them. The data is digits and
// '#', so any letter left on a face is a text of the deck.
function faces() {
  const out = {};
  const now = Date.now();
  const slot = o => R.slotFace({ title: '#', project: '#', since: now, ...o }, 0);
  for (const state of ['working', 'done', 'input', 'error', 'idle', 'seen']) out[`slot ${state}`] = slot({ state });
  for (const [k, ms] of [['m', 59 * 60e3], ['h', 47 * 3600e3], ['d', 99 * 86400e3]]) out[`ago ${k}`] = slot({ state: 'idle', since: now - ms });
  for (const f of ['new', 'approve', 'reject', 'ship', 'plan', 'voice', 'stop']) out[f] = R.commandFace(f, R.faceName(f));
  for (const n of [0, 3]) out[`next ${n}`] = R.nextFace(n, false);
  for (const p of [true, false]) out[`effort ${p}`] = R.effortFace('#', p, 1);
  for (const p of ['next', 'saved', true, false]) out[`model ${p}`] = R.modelFace('#', p, null);
  out['model picker'] = R.modelFace('#', false, { modelPickerOnly: true, models: [] });
  for (const providerLabel of [undefined, '#']) for (const pages of [1, 10]) out[`page ${pages} ${providerLabel}`] = R.pageFace(pages - 1, pages, 12, { providerLabel, online: true });
  out['project all'] = R.projectFace('', 0, 5, 0, 0);
  out.project = R.projectFace('#', 4, 5, 1, 12);
  out['project assistant'] = R.projectFace('#', 0, 0, 0, 0, L.t('project.assistant'));
  out.offline = R.offlineFace('#');
  const s = { name: '', ready: true, known: true, waiting: 0, failed: 0, working: 0 };
  for (const [k, o] of Object.entries({ off: { ready: false }, waiting: { waiting: 1 }, failed: { failed: 1 }, working: { working: 12 }, chat: { known: false }, quiet: {}, sample: { sample: true } })) out[`assistant ${k}`] = R.assistantFace({ ...s, ...o });
  const view = { page: () => 9, pages: () => 10, summary: () => ({ waiting: 1, failed: 0 }) };
  for (const f of ['back', 'next', 'chat', 'waiting']) out[`assistant.${f}`] = R.assistantPageFace({ face: `assistant.${f}` }, view, 0);
  const data = { level: '#', efforts: ['#'], providerLabel: '#', overflow: 3, page: 9, pages: 10 };
  const states = { voice: [{}, { listening: true }, { opening: true }], stop: [{}, { working: 12 }], effort: [{}], model: [{ model: '#' }], next: [{}, { waiting: 2 }], project: [{}, { project: '#' }], page: [{}], sessions: [{}] };
  for (const [face, list] of Object.entries(states)) for (const [i, o] of list.entries()) for (const span of [1, 2, 3]) R.stripWidget(face, { ...data, ...o }, span).forEach((svg, n) => { out[`strip ${face} ${i} ${span}/${n}`] = svg; });
  for (const state of ['working', 'done', 'input', 'error', 'idle']) out[`group ${state}`] = R.slotFace({ group: '#', title: '#', count: 12, waiting: 0, failed: 0, state }, 0);
  return out;
}
const textsOf = svg => [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)];

test('no face shows a word that is not in the language file', () => {
  // A language whose every text is '#': what still has a letter was written into the code.
  L.pretend(() => '#');
  try {
    const left = Object.entries(faces()).flatMap(([k, svg]) => textsOf(svg).filter(m => /\p{L}/u.test(m[1].replace(/&\w+;/g, ''))).map(m => `${k}: ${m[1]}`));
    // The "A" of auto mode is a symbol, and the names of effort levels are the app's.
    assert.deepEqual(left.filter(l => !/^page \d+ #: A$/.test(l) && !/^effort .*: #/.test(l)), []);
  } finally { L.pretend(null); }
});

test('no text is written into the drawing code', () => {
  const found = [];
  for (const f of fs.readdirSync(SRC, { recursive: true }).filter(n => n.endsWith('.js'))) {
    fs.readFileSync(path.join(SRC, f), 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/(^|\s)\/\/.*$/, '').replace(/\bt\(\s*'[^']*'/g, 't(').replace(/\b(?:log|new Error)\(.*$/, '');
      const at = m => found.push(`src/${f}:${i + 1}: ${m}`);
      // Letters between <text ...> and </text>, a quoted or templated word given to a face or a
      // caption, and in render.js any quoted text that reads like one: 'Back', 'NOT SET', 'all quiet'.
      const fixed = code.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '');
      // "RC" tags a Remote Control session: a name, the same in every language.
      for (const m of fixed.matchAll(/<text [^>]*>([^<]*)<\/text>/g)) if (/\p{L}{2}/u.test(m[1]) && m[1] !== 'RC') at(m[1]);
      for (const m of code.matchAll(/\b(?:\w+Face|captionText|textAt)\(.*?(?:'([A-Z][^']*)'|`([^`]*)`)/g)) if (/\p{L}{2}/u.test((m[1] ?? m[2].replace(/\$\{[^}]*\}/g, '')))) at(m[1] ?? m[2]);
      if (path.basename(f) === 'render.js') for (const m of code.matchAll(/'((?:[A-Z][\w…]*|[a-z]+)(?: [\w…]+)*)'/g)) if (/^[A-Z]\w|^[a-z]+ [a-z]/.test(m[1])) at(m[1]);
      for (const m of code.matchAll(/\b(?:caption|label|value): '([A-Z][^']+)'/g)) if (!/^(CLAUDE|CODEX|ANTIGRAVITY)$/.test(m[1]) && f !== 'actions.js') at(m[1]);
    });
  }
  assert.deepEqual([...new Set(found)], [], 'put these in every file of src/lang/ and read them with t()');
});

test('every word fits its screen, in every language', () => {
  const font = { fontFiles: FONT_FILES, loadSystemFonts: FONT_FILES.length === 0, defaultFontFamily: FONT_FAMILY };
  const seen = new Map(); // the same text in the same place is measured once
  const bad = [];
  for (const { value: language } of L.menus()[0].items.slice(1)) {
    L.apply({ language });
    for (const [name, svg] of Object.entries(faces())) {
      for (const [el, words] of textsOf(svg)) {
        if (!/\p{L}{2}/u.test(words)) continue;
        if (!seen.has(el)) {
          const box = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="200" viewBox="0 0 900 200" font-family="${FONT_FAMILY}">${el.replace(/fill="[^"]*"/, 'fill="#000"')}</svg>`, { font }).getBBox();
          seen.set(el, box && { from: box.x, to: box.x + box.width });
        }
        const box = seen.get(el);
        if (!box) continue; // no fonts on this computer
        // On a wide widget, the screen the text starts on.
        const cell = name.startsWith('strip') ? Math.floor(Math.max(0, box.from) / 209) * 209 : 0;
        if (box.from < cell + 3 || box.to > cell + 141) bad.push(`${language} ${name}: "${words}" ${Math.round(box.from - cell)}..${Math.round(box.to - cell)}`);
      }
    }
  }
  assert.deepEqual([...new Set(bad)], []);
});

test('a name is not cut short on its key', () => {
  for (const { value: language } of L.menus()[0].items.slice(1)) {
    L.apply({ language });
    for (const [name, svg] of Object.entries(faces())) for (const [, words] of textsOf(svg)) assert.ok(!/\p{L}…$/u.test(words) || words === L.t('model.sending'), `${language} ${name}: ${words}`);
  }
});
