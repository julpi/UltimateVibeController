// The deck's language and region, and nothing else knows about either.
//
// Language: every text the deck shows is in src/lang/<language>.json, one flat file per language, and
// read with t(key, { blanks }). To add a language, add its file: it is on the menu by itself,
// and test/locale.test.js fails until it has every text.
//
// Region: how numbers, dates and times are written, apart from the language. Node knows the formats of
// every country (Intl), so there is no table of them here. Print a number, date or time only through
// number(), date() and time(); a number handed to t() goes through number() by itself.
//
// Both come from config.json ("language", "region") and are "system" when left out: the computer's
// own language, or English when there is no file for it, and the computer's own region.
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { KEYS } = require('./controls');

const SYSTEM = 'system';
const FALLBACK = 'en';
const DIR = path.join(__dirname, 'lang');
const TEXTS = Object.fromEntries(fs.readdirSync(DIR).filter(f => f.endsWith('.json')).sort()
  .map(f => [path.basename(f, '.json'), JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))]));
// The countries on the menu. Any other country, or a full locale ("fr-CA"), works in config.json.
const REGIONS = ['AE', 'AT', 'AU', 'BE', 'BR', 'CA', 'CH', 'CN', 'CZ', 'DE', 'DK', 'ES', 'FI', 'FR', 'GB', 'GR', 'IE', 'IL', 'IN', 'IT', 'JP', 'KR', 'MX', 'NL', 'NO', 'NZ', 'PL', 'PT', 'RU', 'SE', 'TR', 'TW', 'UA', 'US', 'ZA'];

// ---------- what the computer uses ----------
// "it-IT" -> "it", if there is a file for it.
const languageOf = tag => {
  const l = String(tag || '').toLowerCase().split(/[-_]/)[0];
  return Object.hasOwn(TEXTS, l) ? l : null;
};
// The first of the list `defaults` prints for AppleLanguages: ( "it-IT", "en-US" ).
const firstLanguage = out => (/[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]+)*/.exec(String(out || '')) || [''])[0];

// A country with the language spoken most in it: "IT" -> "it-IT". Null for one that does not exist.
function countryLocale(cc) {
  try {
    if (!/^[A-Z]{2}$/.test(cc) || new Intl.DisplayNames('en', { type: 'region', fallback: 'none' }).of(cc) === undefined) return null;
    const { language } = new Intl.Locale(`und-${cc}`).maximize();
    return language && language !== 'und' ? known(`${language}-${cc}`) : null;
  } catch { return null; }
}
// The locale if Node has formats for exactly this language in this country, or null.
function known(tag) {
  try {
    const { language, region } = new Intl.Locale(tag);
    // Norwegian: the country's formats are filed under "no", not "nb".
    const tried = `${language === 'nb' ? 'no' : language}-${region}`;
    return region && new Intl.NumberFormat(tried).resolvedOptions().locale === tried ? tried : null;
  } catch { return null; }
}
// macOS writes "it_IT", "zh-Hans_CN", "en_US@currency=EUR", or "en_US@rg=itzzzz" for a region set apart.
function systemRegion(locale) {
  const [tag, extra = ''] = String(locale || '').split('@');
  const own = /\brg=([a-z]{2})zzzz/i.exec(extra);
  const parts = tag.split(/[-_]/);
  const cc = own ? own[1].toUpperCase() : parts.slice(1).find(p => /^[A-Z]{2}$/.test(p));
  if (!cc) return 'en-US';
  return known(`${parts[0]}-${cc}`) || countryLocale(cc) || 'en-US';
}

let system = { language: '', locale: '' };
// Neither can be told from Node on macOS: the login item runs without LANG, so they are asked for.
const ASK = ['AppleLanguages', 'AppleLocale'].map(key => ['/usr/bin/defaults', ['read', '-g', key]]);
const fromMac = ([languages, locale]) => ({ language: firstLanguage(languages), locale: String(locale).trim() });
const fromNode = () => { const l = Intl.DateTimeFormat().resolvedOptions().locale; return { language: l, locale: l }; };
// At the start: waits for the answers, so that the first faces are right.
function readSystem() {
  if (process.platform !== 'darwin') return setSystem(fromNode());
  return setSystem(fromMac(ASK.map(([cmd, args]) => {
    try { return childProcess.execFileSync(cmd, args, { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; }
  })));
}
// Later: never holds the pad up. `done(changed)`.
function rereadSystem(done) {
  if (process.platform !== 'darwin') return done(setSystem(fromNode()));
  Promise.all(ASK.map(([cmd, args]) => new Promise(ok => childProcess.execFile(cmd, args, { encoding: 'utf8', timeout: 2000 }, (e, out) => ok(e ? null : out)))))
    // One that could not be read keeps what is known.
    .then(out => done(out.includes(null) ? false : setSystem(fromMac(out))));
}
function setSystem(s) { system = s; return apply(config).changed; }

// ---------- what is in force ----------
let config = {};
let now = null; // { language, region, chosen: { language, region }, formats }
let pretended = null;

function apply(cfg) {
  config = { language: cfg.language, region: cfg.region };
  const problems = [];
  const pick = (key, find, otherwise) => {
    const v = config[key];
    if (v === undefined || v === null || v === SYSTEM) return [SYSTEM, otherwise];
    const found = typeof v === 'string' ? find(v) : null;
    if (found) return [v, found];
    problems.push(`${key}: ${JSON.stringify(v)} is not one the deck knows; the system's is used`);
    return [SYSTEM, otherwise];
  };
  const [chosenLanguage, language] = pick('language', v => (Object.hasOwn(TEXTS, v) ? v : null), languageOf(system.language) || FALLBACK);
  const [chosenRegion, region] = pick('region', v => countryLocale(v) || known(v), systemRegion(system.locale));
  const chosen = { language: chosenLanguage, region: chosenRegion };
  const changed = !now || JSON.stringify([now.language, now.region, now.chosen]) !== JSON.stringify([language, region, chosen]);
  if (changed) now = { language, region, chosen, formats: formatsOf(region) };
  return { changed, problems };
}

function formatsOf(region) {
  // Western digits and calendar everywhere: the pad's font has no others.
  const tag = `${region}-u-ca-gregory-nu-latn`;
  return {
    number: new Intl.NumberFormat(tag, { maximumFractionDigits: 2, useGrouping: 'always' }),
    date: new Intl.DateTimeFormat(tag, { year: 'numeric', month: '2-digit', day: '2-digit' }),
    time: new Intl.DateTimeFormat(tag, { hour: 'numeric', minute: '2-digit' }),
  };
}
const number = n => now.formats.number.format(n);
const date = d => now.formats.date.format(d);
const time = d => now.formats.time.format(d);

// A text in the language in force. `blanks` fills its {names}. One missing there is shown in English,
// and one missing in English too as its key: a gap in a file never stops the deck.
const textIn = (language, key) => {
  const v = Object.hasOwn(TEXTS[language], key) ? TEXTS[language][key] : '';
  return typeof v === 'string' && v.trim() ? v : null;
};
function t(key, blanks = {}) {
  if (pretended) return pretended(key, blanks);
  const text = textIn(now.language, key) ?? textIn(FALLBACK, key);
  if (text === null) return key;
  return text.replace(/\{(\w+)\}/g, (_, name) => (typeof blanks[name] === 'number' ? number(blanks[name]) : String(blanks[name])));
}

// ---------- the menu bar's menus ----------
const nameOf = language => textIn(language, 'name') ?? language;
const SAMPLE = new Date(2026, 11, 31, 14, 30);
const examples = new Map();
function example(region) {
  if (!examples.has(region)) {
    const f = formatsOf(region);
    examples.set(region, `${f.date.format(SAMPLE)}   ${f.time.format(SAMPLE)}   ${f.number.format(1234.56)}`);
  }
  return examples.get(region);
}
// [{ key, title, items: [{ value, title, example, on }] }]: `key` and `value` are what config.json gets.
function menus() {
  const names = new Intl.DisplayNames(now.language, { type: 'region' });
  const country = region => names.of(region.split('-')[1]);
  const menu = (key, title, systems, items) => ({
    key, title, items: [{ value: SYSTEM, ...systems }, ...items].map(i => ({ ...i, on: i.value === now.chosen[key] })),
  });
  const language = languageOf(system.language) || FALLBACK;
  const region = systemRegion(system.locale);
  const listed = REGIONS.includes(now.chosen.region) || now.chosen.region === SYSTEM ? REGIONS : [...REGIONS, now.chosen.region];
  const regions = listed.map(value => {
    const locale = countryLocale(value) || known(value);
    return { value, title: value.includes('-') ? `${country(locale)} (${value})` : country(locale), example: example(locale) };
  }).sort((a, b) => a.title.localeCompare(b.title, now.language));
  return [
    menu('language', t('menu.language'), { title: t('menu.system', { name: nameOf(language) }) }, Object.keys(TEXTS).map(value => ({ value, title: nameOf(value) }))),
    menu('region', t('menu.region'), { title: t('menu.system', { name: country(region) }), example: example(region) }, regions),
  ];
}
// Whether the menus offer this value: nothing else is written into config.json for them.
const offers = (key, value) => menus().some(m => m.key === key && m.items.some(i => i.value === value));
// The menu's fixed texts, under the names DeckMenu.swift knows them by.
const menuTexts = () => ({
  running: t('menu.running'), pad: t('menu.pad'), login: t('menu.login'), config: t('menu.config'), sample: t('menu.sample'), quit: t('menu.quit'),
});

// The words of the virtual pad's window: its title, its button for the keyboard, and what a screen
// reader calls each control.
const EDIT = ['save', 'cancel', 'buttons', 'widgets', 'profile', 'newProfile', 'rename', 'delete', 'back', 'remove', 'pages', 'choose', 'standard', 'swap', 'replace', 'off', 'config', 'copyFrom', 'loadFile', 'saveFile', 'undoCopy'];
const padTexts = () => ({
  title: t('pad.title'), keyboardOn: t('pad.keyboardOn'), keyboardOff: t('pad.keyboardOff'), close: t('pad.close'),
  // The edit mode's own (page/edit.js), under the last part of their names.
  edit: Object.fromEntries(EDIT.map(k => [k, t(`edit.${k}`, { a: '{a}', b: '{b}' })])), editButton: t('pad.edit'),
  // Of the "?" (page/help.js), which puts the signs of the keys in.
  help: { title: t('help.title'), how: t('help.how', { long: '{long}', double: '{double}', triple: '{triple}' }), nothing: t('edit.nothing') },
  controls: {
    ...Object.fromEntries(KEYS.map(k => [k.id, t('pad.key', { n: k.index + 1 })])),
    round1: t('pad.round1'), round2: t('pad.round2'), knob: t('pad.knob'), left: t('pad.left'), right: t('pad.right'),
  },
});

apply({});

module.exports = {
  TEXTS,
  t, number, date, time, apply, menus, menuTexts, padTexts, offers, REGIONS, firstLanguage, setSystem, readSystem, rereadSystem,
  language: () => now.language, region: () => now.region,
  // For the tests: every text from this function instead, until null.
  pretend: fn => { pretended = fn; },
};
