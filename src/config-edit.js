// Changes settings in config.json without touching the rest: people edit that file by hand, so
// its spacing and order are theirs. Used by the menu bar's menus and
// the edit mode.
const fs = require('node:fs');

// Where each top-level setting sits in the text: [{ name, start, from, to, next }]: its name, its value,
// and the comma or bracket after it.
function topLevel(text) {
  const found = [];
  let depth = 0;
  let name = null;  // the setting whose value is being read
  let from = 0;
  let start = 0;
  const end = i => { if (name !== null) found.push({ name, start, from, to: from + text.slice(from, i).trimEnd().length, next: i }); name = null; };
  // Strings whole, then the marks that matter; everything else is skipped.
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\],:]/g)) {
    const s = m[0];
    if (s === '{' || s === '[') depth++;
    else if (s === '}' || s === ']') { if (depth === 1) end(m.index); depth--; }
    else if (depth !== 1) continue;
    else if (s === ',') end(m.index);
    else if (s[0] === '"' && name === null) {
      name = JSON.parse(s);
      start = m.index;
      from = text.indexOf(':', m.index + s.length) + 1;
      from += text.slice(from).search(/\S/);
    }
  }
  return found;
}

// A value as a person would write it: what has nothing inside on one line, the rest a line each.
function pretty(value, indent = '  ') {
  const nested = value && typeof value === 'object' && !Array.isArray(value);
  if (!nested) return JSON.stringify(value);
  const all = Object.entries(value).filter(([, v]) => v !== undefined);
  if (!all.length) return '{}';
  const flat = indent !== '  ' && all.every(([, v]) => !v || typeof v !== 'object');
  const parts = all.map(([k, v]) => `${JSON.stringify(k)}: ${pretty(v, `${indent}  `)}`);
  return flat ? `{ ${parts.join(', ')} }` : `{\n${parts.map(p => `${indent}  ${p}`).join(',\n')}\n${indent}}`;
}

// Without a setting, every time it is written.
function dropFromText(text, key) {
  if (!text.trim()) return text;
  const { [key]: _, ...rest } = JSON.parse(text);
  let out = text;
  for (let at; (at = topLevel(out).findLast(x => x.name === key));) {
    const all = topLevel(out);
    const after = all.find(x => x.start > at.start);
    const before = all.findLast(x => x.start < at.start);
    if (after) out = out.slice(0, at.start) + out.slice(after.start);
    else out = out.slice(0, before ? before.to : at.start) + out.slice(at.to);
  }
  if (JSON.stringify(sorted(JSON.parse(out))) !== JSON.stringify(sorted(rest))) throw new Error(`could not take out ${key}`);
  return out;
}

// `value` undefined: takes the setting out.
function setInText(text, key, value) {
  if (value === undefined) return dropFromText(text, key);
  const line = `${JSON.stringify(key)}: ${pretty(value)}`;
  if (!text.trim()) return `{\n  ${line}\n}\n`;
  const was = JSON.parse(text);
  if (!was || typeof was !== 'object' || Array.isArray(was)) throw new Error('not an object');
  // Written twice, the last one counts.
  const at = topLevel(text).findLast(x => x.name === key);
  let out;
  if (at) out = text.slice(0, at.from) + pretty(value) + text.slice(at.to);
  else if (!Object.keys(was).length) out = `{\n  ${line}\n}\n`;
  else out = text.replace(/\{(\s*)/, (_, gap) => `{${gap}${line},${gap || ' '}`);
  // Never write a file that says something else than meant.
  if (JSON.stringify(sorted(JSON.parse(out))) !== JSON.stringify(sorted({ ...was, [key]: value }))) throw new Error(`could not set ${key}`);
  return out;
}
const sorted = o => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1));

const setAllInText = (text, changes) => Object.entries(changes).reduce((out, [key, value]) => setInText(out, key, value), text);

// The file's text, and where it really is when it is a link. '' when there is none yet.
function read(file) {
  try {
    const target = fs.realpathSync(file);
    return { target, text: fs.readFileSync(target, 'utf8') };
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return { target: file, text: '' };
  }
}
// What the file says now, fresh from the disk. Throws when it cannot be read as settings.
function readSettings(file) {
  const { text } = read(file);
  return text.trim() ? JSON.parse(text) : {};
}

// Several settings in one go: all of them or none. Throws, leaving the file as it was, when it cannot
// be read as settings.
function saveSettings(file, changes) {
  const { target, text } = read(file);
  const out = setAllInText(text, changes);
  if (out === text) return;
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, out);
    fs.renameSync(tmp, target);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
const saveSetting = (file, key, value) => saveSettings(file, { [key]: value });

module.exports = { setInText, setAllInText, readSettings, saveSetting, saveSettings };
