// Your own words for a question ("Other"): the pad has no keyboard, so a small window opens on the
// Mac to type or dictate in. A plain system dialog, which needs no permission of its own.
const path = require('node:path');
const { t } = require('./locale');

const SCRIPT = path.join(__dirname, 'ask-text-mac.jxa');

function createAskText({ spawn, log }) {
  // Opens it. done(text), or done(null) when it was cancelled or could not open. Returns what
  // closes it, after which done is not called; its `pid` is the window's process.
  return function ask({ title, question, ticked = [], text = '', button }, done) {
    const p = spawn('osascript', ['-l', 'JavaScript', SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let over = false;
    const end = value => { if (!over) { over = true; done(value); } };
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.stdin.on('error', () => {}); // it can be gone before it has read the question
    p.on('error', e => { log(`other: ${e.message}`); end(null); });
    p.on('close', code => {
      let r = null;
      try { r = JSON.parse(out); } catch {}
      if (!r && !over) log(`other: the window failed (${code}) ${err.trim()}`);
      end(r && typeof r.text === 'string' ? r.text : null);
    });
    p.stdin.end(JSON.stringify({
      title: t('window.asks', { name: title || 'Claude' }),
      message: question + (ticked.length ? `\n\n${t('window.ticked', { list: ticked.join(', ') })}` : ''),
      text, button: button || t('window.answer'), cancel: t('window.cancel'),
    }));
    return Object.assign(() => { over = true; p.kill(); }, { pid: p.pid });
  };
}

const RETURN_MS = 1500; // how long after the window closes the system brings the app from before back

// Tells you going to the Claude app from the system bringing it back when the window closes.
// isApp(info): whether that is the Claude app. Told of every app that comes to the front.
function createReturn({ isApp, now = Date.now }) {
  let last = null;    // the app in front
  let own = null;     // the window's process
  let up = false;     // whether the window in front is ours
  let before = false; // whether it came up over the Claude app
  let until = 0;
  return {
    opened(pid) { own = pid || null; },
    closed() {
      own = null;
      until = up && before ? now() + RETURN_MS : 0;
    },
    // Whether you went to the Claude app.
    front(info) {
      const system = now() < until;
      until = 0;
      const ours = own !== null && info.pid === own;
      // One window can follow another before the app under them is back.
      if (ours && !up) before = !!last && isApp(last);
      up = ours;
      last = info;
      return isApp(info) && !system;
    },
  };
}

module.exports = { createAskText, createReturn };
