// Gets the menu bar helper ready to start: src/menubar/DeckMenu.swift, compiled on this Mac on first
// run and whenever that source is not the one it was built from. A fingerprint of the source is kept
// beside the helper, because the files' dates say nothing after a fresh checkout. The build goes to a
// file of its own and takes the helper's place only when finished, so a build that fails leaves the
// one from before in use: its menu may lack something new, but the icon is there.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// done(whether there is a helper to start).
function readyHelper({ src, bin, execFile, log }, done) {
  const source = crypto.createHash('sha256').update(fs.readFileSync(src)).digest('hex');
  const note = `${bin}.source`;
  const had = fs.existsSync(bin);
  try { if (had && fs.readFileSync(note, 'utf8') === source) return done(true); } catch {} // not known: built again
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  const fresh = `${bin}.new`;
  log('menubar: building');
  execFile('/usr/bin/swiftc', ['-O', '-o', fresh, src], { timeout: 180000 }, (err, stdout, stderr) => {
    try {
      if (err) throw new Error(String(stderr || '').trim() || err.message);
      fs.renameSync(fresh, bin);
      fs.writeFileSync(note, source);
    } catch (e) {
      log(`menubar build failed${had ? ', the one from before is used' : ''}: ${e.message.slice(0, 2000)}`);
      fs.rmSync(fresh, { force: true });
      return done(fs.existsSync(bin));
    }
    done(true);
  });
}

module.exports = { readyHelper };
