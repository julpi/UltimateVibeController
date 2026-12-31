// Changes one setting in config.json without touching the rest: people edit that file by hand, so
// its spacing and order are theirs. Used by the menu bar's menus.
const fs = require('node:fs');

// Where each top-level setting's value sits in the text: [{ name, from, to }].
function topLevel(text) {
  const found = [];
  let depth = 0;
  let name = null;  // the setting whose value is being read
  let from = 0;
  const end = i => { if (name !== null) found.push({ name, from, to: from + text.slice(from, i).trimEnd().length }); name = null; };
  // Strings whole, then the marks that matter; everything else is skipped.
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\],:]/g)) {
    const s = m[0];
    if (s === '{' || s === '[') depth++;
    else if (s === '}' || s === ']') { if (depth === 1) end(m.index); depth--; }
    else if (depth !== 1) continue;
    else if (s === ',') end(m.index);
    else if (s[0] === '"' && name === null) {
      name = JSON.parse(s);
      from = text.indexOf(':', m.index + s.length) + 1;
      from += text.slice(from).search(/\S/);
    }
  }
  return found;
}

function setInText(text, key, value) {
  const line = `${JSON.stringify(key)}: ${JSON.stringify(value)}`;
  if (!text.trim()) return `{\n  ${line}\n}\n`;
  const was = JSON.parse(text);
  if (!was || typeof was !== 'object' || Array.isArray(was)) throw new Error('not an object');
  // Written twice, the last one counts.
  const at = topLevel(text).findLast(x => x.name === key);
  let out;
  if (at) out = text.slice(0, at.from) + JSON.stringify(value) + text.slice(at.to);
  else if (!Object.keys(was).length) out = `{\n  ${line}\n}\n`;
  else out = text.replace(/\{(\s*)/, (_, gap) => `{${gap}${line},${gap || ' '}`);
  // Never write a file that says something else than meant.
  if (JSON.stringify(sorted(JSON.parse(out))) !== JSON.stringify(sorted({ ...was, [key]: value }))) throw new Error(`could not set ${key}`);
  return out;
}
const sorted = o => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1));

// Throws, leaving the file as it was, when it cannot be read as settings.
function saveSetting(file, key, value) {
  let target = file;
  let text = '';
  try { target = fs.realpathSync(file); text = fs.readFileSync(target, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const out = setInText(text, key, value);
  if (out === text) return;
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, out);
    fs.renameSync(tmp, target);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

module.exports = { setInText, saveSetting };
