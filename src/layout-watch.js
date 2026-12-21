// Keeps the layout in force and picks up changes to config.json as they are saved.
//
// The folder is watched, not the file: editors save by writing a new file and renaming it over
// the old one, which a watch on the file itself would miss. A change is read, checked and drawn
// at once, and each problem in it is logged by name. Nothing polls: between changes,
// loadConfig() answers from its cache. While config.json cannot be read (a half-saved edit, a
// stray comma), the last layout that could be stays in force.
const fs = require('node:fs');
const path = require('node:path');

function createLayoutWatch({ file, loadConfig, configError, resolve, log = () => {}, repaint = () => {}, debounceMs = 150 }) {
  // The layout in force: input and drawing both read it, and it changes only in check(), right
  // before the repaint, so a key never acts on a binding its face does not show yet.
  let last = null;
  let shown = null;  // JSON of the controls last announced, to repaint only on real changes
  let reported = '[]'; // JSON of the problems last logged, to log each new set once
  let timer = null;
  let watcher = null;

  function current() {
    return last || (last = resolve(loadConfig()));
  }

  // Reads config.json again and, if the layout changed, logs it with its problems and repaints.
  function check(why) {
    const cfg = loadConfig();
    const err = configError();
    if (err) { log(`config.json cannot be read (${err}); the last good layout stays`); return false; }
    const r = resolve(cfg);
    last = r;
    const json = JSON.stringify(r.controls);
    const problems = JSON.stringify(r.problems);
    const first = shown === null;
    const changed = json !== shown;
    if (!changed && problems === reported) return false;
    shown = json;
    reported = problems;
    const parts = [first ? 'layout loaded' : changed ? 'layout reloaded' : 'layout unchanged'];
    if (why) parts.push(`(${why})`);
    log(`${parts.join(' ')}${cfg.layout ? '' : ', default'}${r.problems.length ? `, ${r.problems.length} problem(s)` : ''}`);
    for (const p of r.problems) log(`layout: ${p}`);
    if (changed && !first) repaint();
    return changed;
  }

  function start() {
    const dir = path.dirname(file);
    const name = path.basename(file);
    check();
    try {
      watcher = fs.watch(dir, (event, changed) => {
        if (changed && changed !== name) return;
        clearTimeout(timer);
        timer = setTimeout(() => check(`${name} changed`), debounceMs);
      });
      watcher.on('error', e => log(`config watch: ${e.message}`));
    } catch (e) { log(`config watch failed: ${e.message}`); }
  }

  function stop() {
    clearTimeout(timer);
    if (watcher) watcher.close();
    watcher = null;
  }

  return { current, check, start, stop };
}

module.exports = { createLayoutWatch };
