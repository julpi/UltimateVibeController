// Your own words for a question ("Other"): the pad has no keyboard, so a small window opens on the
// Mac to type or dictate in. A plain system dialog, which needs no permission of its own.
const path = require('node:path');
const { t } = require('./locale');

const SCRIPT = path.join(__dirname, 'ask-text-mac.jxa');

function createAskText({ spawn, log }) {
  // Opens it. done(text), or done(null) when it was cancelled or could not open. Returns what
  // closes it, after which done is not called.
  return function ask({ title, question, ticked = [], text = '' }, done) {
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
      text, button: t('window.answer'), cancel: t('window.cancel'),
    }));
    return () => { over = true; p.kill(); };
  };
}

const RETURN_MS = 1500; // how long after the window closes the system brings the app from before back

// Tells you going to the Claude app from the system bringing it back when the window closes.
// isApp(info): whether that is the Claude app. Told of every app that comes to the front.
function createReturn({ isApp, now = Date.now }) {
  let last = null;    // the app in front
  let before = false; // whether the Claude app was in front when the window came up
  let own = null;     // the window's process: the first to come to the front once it is opened
  let open = false;
  let until = 0;
  return {
    opened() {
      // Another window can follow before the app from before is back.
      if (!last || own === null || last.proc !== own) before = !!last && isApp(last);
      own = null;
      open = true;
    },
    closed() {
      open = false;
      until = before && own !== null && last.proc === own ? now() + RETURN_MS : 0;
    },
    // Whether you went to the Claude app.
    front(info) {
      const app = isApp(info);
      if (open && own === null && !app) own = info.proc;
      const system = app && now() < until;
      until = 0;
      last = info;
      return app && !system;
    },
  };
}

module.exports = { createAskText, createReturn };
