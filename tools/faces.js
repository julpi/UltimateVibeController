// Draws the whole deck to an HTML page, using your real sessions (or --demo).
// Lets you see and tune the key faces without the pad being driven.
//
//   node tools/faces.js                              Claude, real sessions
//   node tools/faces.js --demo                       Claude, made-up sessions
//   node tools/faces.js --provider codex             Codex, real sessions
//   node tools/faces.js --demo --provider antigravity
//   node tools/faces.js --demo --language it         in another language than config.json's
const fs = require('node:fs');
const path = require('node:path');
const R = require('../src/render');
const C = require('../src/controls');
const { resolve, forApp, assistantControls, reachWith, LIVE_FACES } = require('../src/layout');
const { createPictures } = require('../src/pictures');
const { loadConfig, DECK_DIR } = require('../src/store');
const ALL = resolve(loadConfig());
const L = require('../src/locale');
const langIdx = process.argv.indexOf('--language');
L.readSystem();
L.apply({ ...loadConfig(), ...(langIdx !== -1 ? { language: process.argv[langIdx + 1] } : {}) });
const { createAssistantPage, offered, sampleThreads } = require('../src/assistant-page');
for (const p of ALL.problems) console.log(`layout: ${p}`);
const { Store, snapshot } = require('../src/store');
const { getProvider } = require('../src/providers');

const demo = process.argv.includes('--demo');
const provIdx = process.argv.indexOf('--provider');
const providerId = provIdx !== -1 && process.argv[provIdx + 1]
  ? process.argv[provIdx + 1].toLowerCase()
  : (process.argv.includes('--codex') ? 'codex'
    : (process.argv.includes('--antigravity') || process.argv.includes('--agy') ? 'antigravity' : 'claude'));
const prov = getProvider(providerId);
const OWN = forApp(ALL, prov.id);
const assistant = offered(prov.assistant, loadConfig());
// The first page, where the assistant has its key.
const LAYOUT = { ...OWN, reach: reachWith(OWN, !!assistant), controls: assistant ? assistantControls(OWN) : OWN.controls };
const pictures = createPictures({ dir: DECK_DIR, log: m => console.log(m) });
pictures.use(LAYOUT.controls);
pictures.stop();
// --assistant: the page of the assistant's subthreads, open (made-up ones with --demo).
const assistantPage = createAssistantPage();
assistantPage.update(demo && assistant ? { ...assistant, threads: () => sampleThreads() } : assistant, loadConfig(), LAYOUT.controls);
if (process.argv.includes('--assistant') && assistantPage.canOpen()) assistantPage.perform({ log: console.log, alert() {}, repaintAll() {} }, 'assistant.open', {});

const KEY_PX = 112;
R.setKeySize(KEY_PX);

// Invented, so the preview can be shared without leaking real project names.
const DEMO_SLOTS = [
  { state: 'working', title: 'Port the deck to raw HID', project: 'deck', since: Date.now() - 95e3 },
  { state: 'input', title: 'Approve the push to main', project: 'api-server', since: Date.now() - 7 * 60e3 },
  { state: 'done', title: 'Fix the login redirect', project: 'web-client', since: Date.now() - 22 * 60e3 },
  { state: 'error', title: 'Rebuild the asset bundle', project: 'game-engine', since: Date.now() - 41 * 60e3 },
  { state: 'seen', title: 'Tidy the changelog', project: 'docs-site', since: Date.now() - 3 * 3600e3 },
  null,
];

function build() {
  if (demo) {
    return {
      slot: i => (DEMO_SLOTS[i] ? { ...DEMO_SLOTS[i], index: i } : null),
      slots: DEMO_SLOTS.map((s, i) => (s ? `k${i}` : null)),
      overflow: 2,
      online: true,
      projects: [{ name: 'deck' }, { name: 'api-server' }, { name: 'web-client' }],
      projectName: () => 'deck',
      needsMe: (inProject = true) => (inProject ? [DEMO_SLOTS[1], DEMO_SLOTS[3]] : [DEMO_SLOTS[2]]),
      focused: {
        model: prov.id === 'codex' ? 'gpt-5.3-codex' : (prov.id === 'antigravity' ? 'gemini-3.1-pro' : 'claude-opus-5'),
        effort: prov.id === 'codex' ? 'xhigh' : 'high',
      },
    };
  }
  const st = new Store(() => {}, 'local', null, prov.id);
  st.reach = () => LAYOUT.reach;
  st.apply(snapshot(undefined, prov.id));
  return st;
}

const st = build();
const tick = 1;
const model = (st.focused && st.focused.model) || (prov.id === 'codex' ? 'gpt-5.3-codex' : (prov.id === 'antigravity' ? 'gemini-3.1-pro' : 'claude-opus-5'));
const effort = (st.focused && st.focused.effort) || prov.defaultEffort || 'high';
const efforts = prov.effortsFor(model);

function faceFor(b) {
  const over = R.assistantPageFace(b, assistantPage, tick);
  if (over) return over;
  const image = pictures.get('image', b.image);
  if (LIVE_FACES.includes(b.face)) return image ? R.behindFace(liveFace(b), image) : liveFace(b);
  const label = b.label ?? R.faceName(b.face);
  if (image) return R.pictureFace(image, label, { name: b.face });
  const symbol = pictures.get('icon', b.icon);
  return b.face === 'blank' && !symbol && !label ? R.frame('') : R.commandFace(b.face, label, { symbol });
}

function liveFace(b) {
  switch (b.face) {
    case 'slot': return R.slotFace(st.slot(b.slot - 1), tick);
    case 'assistant': return R.assistantFace(assistantPage.summary());
    case 'model': return R.modelFace(model, false, prov);
    case 'effort': return R.effortFace(effort, false, tick, efforts, LAYOUT.effortColors);
    case 'next': {
      const list = st.needsMe();
      return R.nextFace(list.length, list.some(s => s && s.state === 'error'));
    }
    case 'page': {
      const total = st.slots.filter(Boolean).length;
      const open = assistantPage.isOpen();
      return R.pageFace(0, open ? assistantPage.pages() : total > LAYOUT.slotsPerPage ? 2 : 1, open ? 0 : st.overflow, {
        label: L.t('page.thisPc'), remote: false, forced: false, online: true,
        providerLabel: prov.label, providerAccent: prov.accent, providerForced: false,
      }, open ? assistantPage.perPage() : LAYOUT.slotsPerPage);
    }
    case 'project': {
      const name = st.projectName();
      const i = name ? st.projects.findIndex(p => p.name.toLowerCase() === name.toLowerCase()) : -1;
      if (assistantPage.isOpen()) {
        const s = assistantPage.summary();
        return R.projectFace(s.name, 0, 0, s.waiting + s.failed, st.needsMe(true).length + st.needsMe(false).length, L.t('project.assistant'));
      }
      return R.projectFace(name, Math.max(0, i), st.projects.length, st.needsMe(true).length, st.needsMe(false).length);
    }
    default: return R.frame('');
  }
}

const img = svg => `<img src="${R.toDataUrl(svg)}" width="${KEY_PX}" height="${KEY_PX}" alt="">`;

const rows = Array.from({ length: C.ROWS }, (_, r) =>
  `<div class="row">${C.KEYS.filter(k => k.row === r).map(k => {
    const b = assistantPage.bind(k.id, LAYOUT.controls[k.id] || {});
    return `<div class="key">${img(faceFor(b))}<span>${b.single || b.face || 'blank'}${b.face === 'slot' ? ` ${b.slot}` : ''}</span></div>`;
  }).join('')}</div>`).join('\n');

const waiting = st.needsMe().filter(Boolean);
const stripData = {
  tick, efforts, effortColors: LAYOUT.effortColors, level: effort, providerAccent: prov.accent, providerLabel: prov.label,
  model: (prov.modelLabel || R.modelLabel)(model), project: st.projectName(),
  waiting: waiting.length, waitingError: waiting.some(s => s.state === 'error'), waitingTitle: waiting.length ? waiting[0].title : '',
  page: 0, pages: Math.max(1, Math.ceil(st.slots.filter(Boolean).length / (LAYOUT.slotsPerPage || 1))), overflow: st.overflow,
  sessions: st.slots.map((_, i) => (st.slot(i) || {}).state || null),
  working: st.slots.filter((_, i) => (st.slot(i) || {}).state === 'working').length,
};
const strip = `<div class="row strip">` +
  C.STRIPS.map(s => {
    const { face, span, covered } = LAYOUT.controls[s.id];
    return covered ? '' : R.stripWidget(face, stripData, span).map((svg, n) =>
      `<div class="key">${img(svg)}<span>${n ? '' : `${face} (${s.id})`}</span></div>`).join('');
  }).join('') +
  `</div>`;

const html = `<!doctype html><meta charset="utf-8"><title>Vibe Controller deck preview (${prov.label})</title>
<style>
  body { background:#17181c; color:#d6d8de; font:14px "Segoe UI",system-ui,sans-serif; margin:0; padding:32px; }
  h1 { font-size:19px; font-weight:600; margin:0 0 4px; }
  p.sub { color:#8a8e99; margin:0 0 28px; }
  .deck { display:inline-block; background:#0b0c0e; border:1px solid #2a2c31; border-radius:16px; padding:18px; }
  .row { display:flex; gap:10px; margin-bottom:10px; }
  .row:last-child { margin-bottom:0; }
  .strip { margin-bottom:20px; padding-bottom:18px; border-bottom:1px dashed #2a2c31; }
  .key { display:flex; flex-direction:column; align-items:center; gap:6px; }
  .key img { border-radius:9px; display:block; }
  .key span { font-size:11px; color:#6f7380; letter-spacing:.4px; }
</style>
<h1>Vibe Controller &mdash; VSD N1 deck (${prov.label})</h1>
<p class="sub">${demo ? 'Made-up sessions' : `Your real ${prov.label} sessions`} &middot; keys drawn at ${KEY_PX}px &middot; ${L.date(new Date())} ${L.time(new Date())}</p>
<div class="deck">
${strip}
${rows}
</div>`;

const outName = prov.id === 'claude' ? 'deck-preview.html' : `deck-preview-${prov.id}.html`;
const out = path.join(__dirname, '..', outName);
fs.writeFileSync(out, html);
console.log(`Wrote ${out}`);
if (!demo) {
  const live = st.slots.filter(Boolean).length;
  console.log(`Using your real ${prov.label} data: ${live} session(s) in slots, ${st.needsMe(true).length} waiting on you.`);
  if (!live) console.log(`No sessions in the window yet. Try \`node tools/faces.js --demo --provider ${prov.id}\` to see every state.`);
}
