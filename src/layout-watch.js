// Keeps the layout in force and picks up changes to config.json as they are saved.
//
// The folder is watched, not the file: editors save by writing a new file and renaming it over
// the old one, which a watch on the file itself would miss. A change is read, checked and drawn
// at once, and each problem in it is logged by name. Nothing polls: between changes,
// loadConfig() answers from its cache. While config.json cannot be read (a half-saved edit, a
// stray comma), the last layout that could be stays in force.
const fs = require('node:fs');
const path = require('node:path');

function createLayoutWatch({ file, loadConfig, configError, resolve, log = () => {}, repaint = () => {}, debounceMs = 150, retryMs = 10000 }) {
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
    const prev = last;
    last = r;
    const json = JSON.stringify(r.controls);
    const problems = JSON.stringify(r.problems);
    // The first check after a start on an unreadable config repaints too when the layout it
    // brings differs from the default that was drawn meanwhile.
    const drawn = shown === null && prev ? JSON.stringify(prev.controls) : shown;
    const first = drawn === null;
    const changed = json !== drawn;
    if (!changed && problems === reported) return false;
    shown = json;
    reported = problems;
    const parts = [first ? 'layout loaded' : changed ? 'layout reloaded' : 'layout unchanged'];
    if (why) parts.push(`(${why})`);
    log(`${parts.join(' ')}${cfg.layout ? '' : ', default'}${r.problems.length ? `, ${r.problems.length} problem(s)` : ''}`);
    for (const p of r.problems) log(`layout: ${p}`);
    if (changed && !first) repaint();
    return changed && !first;
  }

  // A watch that fails to start or breaks later is tried again after retryMs, and the config is
  // read once it is back, so a save made in between is not lost.
  let retry = null;
  let stopped = false;
  function watch() {
    const dir = path.dirname(file);
    const name = path.basename(file);
    const again = e => {
      log(`config watch: ${e.message}; trying again in ${Math.round(retryMs / 1000)} s`);
      if (watcher) { try { watcher.close(); } catch {} watcher = null; }
      clearTimeout(retry);
      if (!stopped) retry = setTimeout(() => { if (watch()) { log('config watch back'); check('watch back'); } }, retryMs);
    };
    try {
      watcher = fs.watch(dir, (event, changed) => {
        if (changed && changed !== name) return;
        clearTimeout(timer);
        timer = setTimeout(() => check(`${name} changed`), debounceMs);
      });
      watcher.on('error', again);
      return true;
    } catch (e) { again(e); return false; }
  }

  function start() {
    stopped = false;
    check();
    watch();
  }

  function stop() {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(retry);
    if (watcher) watcher.close();
    watcher = null;
  }

  return { current, check, start, stop };
}

module.exports = { createLayoutWatch };
