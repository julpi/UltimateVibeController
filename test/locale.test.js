// The deck's language and region: what "system" means, the fallbacks, and that every language file
// has every text. A new text goes in every file of src/lang/, or a test here fails.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../src/locale');

const DIR = path.join(__dirname, '..', 'src', 'lang');
const files = Object.fromEntries(fs.readdirSync(DIR).map(f => [path.basename(f, '.json'), JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))]));
const use = (config, system = {}) => { L.setSystem({ language: 'en-US', locale: 'en_US', ...system }); return L.apply(config); };
beforeEach(() => use({}));

test('language: the system one by default, English where the system one is not there', () => {
  for (const [system, want] of [['it-IT', 'it'], ['it', 'it'], ['it_CH', 'it'], ['en-GB', 'en'], ['de-DE', 'en'], ['zh-Hans-CN', 'en'], ['', 'en'], [undefined, 'en']]) {
    use({}, { language: system });
    assert.equal(L.language(), want, String(system));
    use({ language: 'system' }, { language: system });
    assert.equal(L.language(), want, String(system));
  }
});

test('language: a chosen one wins over the system; one that is not there is reported and counts as system', () => {
  use({ language: 'en' }, { language: 'it-IT' });
  assert.equal(L.t('key.approve'), 'Approve');
  assert.deepEqual(use({ language: 'it' }, { language: 'en-US' }).problems, []);
  assert.equal(L.t('key.approve'), files.it['key.approve']);
  for (const language of ['xx', 7, {}, '__proto__']) {
    const r = use({ language }, { language: 'it-IT' });
    assert.equal(L.language(), 'it');
    assert.match(r.problems.join(), /^language: /);
  }
});

test('apply says whether anything changed', () => {
  assert.equal(L.apply({}).changed, false);
  assert.equal(L.apply({ language: 'it' }).changed, true);
  assert.equal(L.apply({ language: 'it' }).changed, false);
  assert.equal(L.apply({ language: 'it', region: 'DE' }).changed, true);
});

test('system language and region are read as macOS writes them', () => {
  assert.equal(L.firstLanguage('(\n    "it-IT",\n    "en-US"\n)\n'), 'it-IT');
  assert.equal(L.firstLanguage('(\n    it,\n    en\n)\n'), 'it');
  assert.equal(L.firstLanguage(''), '');
  const cases = {
    it_IT: ['it-IT', '1.234,56'], en_IT: ['en-IT', '1.234,56'], 'en_US@rg=itzzzz': ['en-IT', '1.234,56'], 'en_US@currency=EUR': ['en-US', '1,234.56'],
    fr_CA: ['fr-CA', '1\u00a0234,56'], it_CH: ['it-CH', "1'234.56"], 'zh-Hans_CN': ['zh-CN', '1,234.56'], en: ['en-US', '1,234.56'], '': ['en-US', '1,234.56'], '!!': ['en-US', '1,234.56'],
  };
  for (const [locale, [want, number]] of Object.entries(cases)) {
    use({}, { locale });
    assert.equal(L.region(), want, locale);
    assert.equal(L.number(1234.56), number.replace("'", L.number(1234.56).includes('’') ? '’' : "'"), locale);
  }
});

test('region is its own setting, by country or by full locale', () => {
  use({ language: 'en', region: 'IT' });
  assert.equal(L.language(), 'en');
  assert.equal(L.number(1234567.5), '1.234.567,5');
  assert.equal(L.date(new Date(2026, 11, 31)), '31/12/2026');
  assert.equal(L.time(new Date(2026, 11, 31, 14, 30)), '14:30');
  use({ language: 'it', region: 'US' });
  assert.equal(L.number(1234567.5), '1,234,567.5');
  assert.equal(L.date(new Date(2026, 11, 31)), '12/31/2026');
  assert.match(L.time(new Date(2026, 11, 31, 14, 30)), /^0?2:30\sPM$/);
  assert.deepEqual(use({ region: 'fr-CA' }).problems, []);
  assert.equal(L.region(), 'fr-CA');
  for (const region of ['nowhere', 'ZZ', 'xx-XX', 5, null]) {
    const r = use({ region }, { locale: 'it_IT' });
    assert.equal(L.region(), 'it-IT', String(region));
    assert.equal(r.problems.length, region === null ? 0 : 1, String(region));
  }
});

test('every region on the menu has formats of its own, in digits the pad can draw', () => {
  assert.ok(L.REGIONS.length >= 30);
  for (const cc of L.REGIONS) {
    assert.deepEqual(use({ region: cc }).problems, [], cc);
    assert.ok(L.region().endsWith(`-${cc}`), cc);
    assert.match(L.number(1234567.5), /^1\D?234\D?567\D5$|^12\D34\D567\D5$/, cc);
    assert.match(L.date(new Date(2026, 11, 31)), /2026/, cc);
  }
});

test('numbers put into a text follow the region', () => {
  use({ language: 'en', region: 'IT' });
  assert.equal(L.t('widget.more', { n: 12345 }), '12.345 more');
  use({ language: 'en', region: 'US' });
  assert.equal(L.t('widget.more', { n: 12345 }), '12,345 more');
});

test('every language has the same texts, with the same blanks to fill', () => {
  const blanks = s => (s.match(/\{\w+\}/g) || []).sort();
  assert.deepEqual(Object.keys(files).sort(), ['en', 'it']);
  for (const [lang, texts] of Object.entries(files)) {
    assert.deepEqual(Object.keys(texts).sort(), Object.keys(files.en).sort(), `${lang}.json`);
    for (const [k, v] of Object.entries(texts)) {
      assert.ok(typeof v === 'string' && v.trim(), `${lang} ${k}`);
      assert.deepEqual(blanks(v), blanks(files.en[k]), `${lang} ${k}`);
    }
  }
});

test('every text the code asks for is there, and every text there is asked for', () => {
  const src = path.join(__dirname, '..', 'src');
  const code = fs.readdirSync(src, { recursive: true }).filter(f => /\.(js|swift)$/.test(f)).map(f => fs.readFileSync(path.join(src, f), 'utf8')).join('\n');
  const asked = new Set([...code.matchAll(/\bt\(\s*'([\w.]+)'/g)].map(m => m[1]));
  for (const k of asked) assert.ok(k in files.en, `src/lang/en.json lacks ${k}`);
  // Names put together in the code: t(`state.${...}`).
  const built = [...code.matchAll(/`([a-z]+\.)\$\{/g)].map(m => m[1]);
  for (const k of Object.keys(files.en)) assert.ok(k === 'name' || code.includes(`'${k}'`) || built.some(p => k.startsWith(p)), `nothing uses ${k}`);
});

test('a text missing in the language is shown in English, and one missing there too as its key', t => {
  const own = { it: { ...L.TEXTS.it }, en: { ...L.TEXTS.en } };
  t.after(() => { for (const l of ['it', 'en']) Object.assign(L.TEXTS[l], own[l]); });
  use({ language: 'it', region: 'IT' });
  for (const none of [undefined, '', '  ', null, 7]) {
    L.TEXTS.it['widget.more'] = none;
    assert.equal(L.t('widget.more', { n: 1234 }), '1.234 more', String(none)); // still with the region's numbers
  }
  delete L.TEXTS.it['widget.more'];
  assert.equal(L.t('widget.more', { n: 2 }), '2 more');
  delete L.TEXTS.en['widget.more'];
  assert.equal(L.t('widget.more', { n: 2 }), 'widget.more');
  assert.equal(L.t('no.such.text'), 'no.such.text');
  assert.equal(L.t('toString'), 'toString');
  use({ language: 'en' });
  assert.equal(L.t('widget.more', { n: 2 }), 'widget.more');
  // A language file without its own name is listed by its code.
  delete L.TEXTS.it.name;
  assert.ok(L.menus()[0].items.some(i => i.value === 'it' && i.title === 'it'));
});

test('the menus: system first, the choice ticked, an example beside each region', () => {
  use({}, { language: 'it-IT', locale: 'it_IT' });
  const [language, region] = L.menus();
  assert.deepEqual([language.key, region.key], ['language', 'region']);
  assert.equal(language.title, files.it['menu.language']);
  assert.deepEqual(language.items.map(i => [i.value, i.on]), [['system', true], ['en', false], ['it', false]]);
  assert.deepEqual(language.items.slice(1).map(i => i.title), ['English', 'Italiano']);
  assert.deepEqual(region.items.map(i => i.value).slice(0, 1), ['system']);
  assert.deepEqual(region.items.map(i => i.value).slice(1).sort(), [...L.REGIONS].sort());
  const de = region.items.find(i => i.value === 'DE');
  assert.equal(de.title, 'Germania');
  assert.match(de.example, /31\.12\.2026.*14:30.*1\.234,56/);
  assert.match(region.items[0].example, /31\/12\/2026/);
  use({ language: 'en', region: 'DE' });
  assert.deepEqual(L.menus().map(m => m.items.filter(i => i.on).map(i => i.value)), [['en'], ['DE']]);
  assert.equal(L.menus()[1].items.find(i => i.value === 'DE').title, 'Germany');
  // One written by hand that is not on the list is shown, so the menu never has nothing ticked.
  use({ region: 'fr-CA' });
  assert.deepEqual(L.menus()[1].items.filter(i => i.on).map(i => i.value), ['fr-CA']);
});
