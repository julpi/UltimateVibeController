// Keeps the layout in force and picks up changes to config.json as they are saved.
//
// The folder is watched, not the file: editors save by writing a new file and renaming it over
// the old one, which a watch on the file itself would miss. A change is read, checked and drawn
// at once, and each problem in it is logged by name. While config.json cannot be read (a stray
// comma), or its layout is no layout at all, the default layout is in force and onError gets the
// reason, for the menu bar; it gets null once the file is good again.
const fs = require('node:fs');
const path = require('node:path');
const { inForce } = require('./profiles');

function createLayoutWatch({ file, loadConfig, configError, resolve, stamp = null, log = () => {}, repaint = () => {}, onConfig = () => {}, onError = () => {}, debounceMs = 150, retryMs = 10000 }) {
  // The layout in force: input and drawing both read it, and it changes only in check(), right
  // before the repaint, so a key never acts on a binding its face does not show yet.
  let last = null;
  let shown = null;  // JSON of the layouts (common and per app, with their pages and colours) last announced, to repaint only on real changes
  let reported = '[]'; // JSON of the problems last logged, to log each new set once
  let failed = null;  // why the default layout stands in for the file's, while it does
  let seen = null;    // stamp() of the config.json last checked
  let timer = null;
  let watcher = null;

  const picture = r => JSON.stringify([r.controls, r.pages, r.effortColors, r.apps]);

  function current() {
    return last || (last = resolve(loadConfig()));
  }

  // Reads config.json again and, if the layout changed, logs it with its problems and repaints.
  function check(why) {
    if (stamp) seen = stamp();
    const cfg = loadConfig();
    const unreadable = configError();
    const r = resolve(unreadable ? {} : cfg);
    // Before anything is said about the file: the other settings, the language among them. A file
    // that cannot be read leaves them as they are.
    if (!unreadable) onConfig(cfg);
    const err = unreadable ? `config.json cannot be read (${unreadable})` : r.error || null;
    if (err !== failed) {
      log(err ? `${err}; the default layout is used until it is fixed` : `${path.basename(file)} can be used again`);
      failed = err;
      onError(err, unreadable);
    }
    const prev = last;
    last = r;
    const json = picture(r);
    const problems = JSON.stringify(r.problems);
    // The first check after a start on an unreadable config repaints too when the layout it
    // brings differs from the default that was drawn meanwhile.
    const drawn = shown === null && prev ? picture(prev) : shown;
    const first = drawn === null;
    const changed = json !== drawn;
    if (!changed && problems === reported) return false;
    shown = json;
    reported = problems;
    const parts = [first ? 'layout loaded' : changed ? 'layout reloaded' : 'layout unchanged'];
    if (why) parts.push(`(${why})`);
    log(`${parts.join(' ')}${inForce(cfg).layout && !err ? '' : ', default'}${r.problems.length ? `, ${r.problems.length} problem(s)` : ''}`);
    for (const p of r.problems) log(`layout: ${p}`);
    if (changed && !first) repaint();
    return changed && !first;
  }

  // Checks config.json soon if it is not the one last checked. Called for every event in the
  // folder whatever file it names, since macOS can report a rename under the temporary name only,
  // and by the deck's own refresh, in case an event never comes.
  function poke() {
    // A check already on its way is left alone, or frequent pokes would keep putting it off.
    if (timer || !stamp || seen === null || stamp() === seen) return;
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; check(`${path.basename(file)} changed`); }, debounceMs);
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
        if (!changed || changed === name) schedule();
        else poke();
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
    timer = null;
    clearTimeout(retry);
    if (watcher) watcher.close();
    watcher = null;
  }

  return { current, check, poke, error: () => failed, start, stop };
}

module.exports = { createLayoutWatch };
