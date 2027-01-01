// Which chat the Claude app has on screen.
//
// The app writes a line to its log each time that changes, whoever changed it: you in the app, a
// link, or the pad. Nothing else on disk says it: the session records' lastFocusedAt lags and ties.
//
// read() gives the chat's id ("local_…" for a session of this computer, "session_…" for one that
// runs elsewhere), null when no chat is open, or undefined when there is no telling (no log, or an
// app version that words it differently): then the keys must not depend on it. When the log goes away
// later, read() keeps its last answer, and sure() says that it can be out of date. certain() reads it all
// again: some 20 ms for a full log.
const fs = require('node:fs');
const path = require('node:path');

const LINE = /LocalSessions\.setFocusedSession: sessionId=(\S+)/;
const STARTED = /\[startup-perf\] main window created/;
const SENT = /LocalSessions\.sendMessage: sessionId=(local_[\w-]+)/;
const MARK = 256; // enough to hold a line with its time, which no other log has
const START = { pos: 0, mark: Buffer.alloc(0), named: null };

function createOpenChat(dirs) {
  let chat;          // the answer so far
  let ok = false;    // whether the log could be read, the last time
  let gap = false;   // whether lines may be missing since the last one that named a chat
  let at = null;     // where reading stopped: { file, ino, pos, mark, named }; mark: the bytes just before
                     // pos; named: the last line there that named a chat, { pos, line }

  // Returns the last line that named a chat.
  function take(text) {
    let named = null;
    for (const l of text.split('\n')) {
      const m = LINE.exec(l);
      if (m) { chat = m[1] === 'null' ? null : m[1]; gap = false; named = l; }
      else if (STARTED.test(l)) { chat = null; gap = false; named = l; }
      else if (chat !== undefined) {
        // You can only write in the chat on screen, so this line and the ones above disagree.
        const s = SENT.exec(l);
        if (s && s[1] !== chat) chat = undefined;
      }
    }
    return named;
  }
  // Takes the whole lines from where reading stopped; returns where the next read starts. Other bytes
  // before that place: the file was written anew, whatever its size, so all of it is new.
  function readFrom(file, from = START) {
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const bytes = (pos, n) => { const buf = Buffer.alloc(Math.max(0, n)); return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, pos)); };
      const { size } = fs.fstatSync(fd);
      let { pos, mark, named } = from;
      let got = bytes(pos - mark.length, size - pos + mark.length);
      if (!got.subarray(0, mark.length).equals(mark) || (named && !bytes(named.pos, named.line.length).equals(named.line))) {
        gap = true;
        ({ pos, mark, named } = START);
        got = bytes(0, size);
      }
      const base = pos - mark.length; // where got begins
      const end = Math.max(mark.length, got.lastIndexOf(10) + 1);
      const line = take(got.toString('utf8', mark.length, end));
      if (line !== null) named = { pos: base + got.lastIndexOf(line, end), line: Buffer.from(line) };
      return { pos: base + end, mark: Buffer.from(got.subarray(Math.max(0, end - MARK), end)), named };
    } catch { ok = false; return from; } finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  const stat = file => { try { return fs.statSync(file); } catch { return null; } };
  const older = file => path.join(path.dirname(file), 'main1.log'); // main.log once it is full

  function read() {
    let file = null;
    let st = null;
    for (const d of dirs) {
      const f = path.join(d, 'main.log');
      const s = stat(f);
      if (s && (!st || s.mtimeMs > st.mtimeMs)) { file = f; st = s; }
    }
    ok = !!st;
    if (!st) return chat;
    if (!at || at.file !== file) {
      chat = undefined;
      at = { file, ino: st.ino, ...readFrom(file) };
      if (chat === undefined && stat(older(file))) { readFrom(older(file)); readFrom(file); }
    } else if (st.ino !== at.ino || st.size < at.pos) {
      const o = stat(older(file));
      // The log was full and a new one began: first the rest of the old one, if it is still there.
      if (o && o.ino === at.ino) readFrom(older(file), at);
      else gap = true;
      if (!ok) gap = true;
      at = { file, ino: st.ino, ...readFrom(file) };
    } else { // also when nothing was added: it must still open
      Object.assign(at, readFrom(file, at));
    }
    return chat;
  }
  const sure = () => ok && !gap;
  // Where reading stopped, for a helper that has to see what came after: the end of the last whole line.
  // `mark`, in base64: the bytes just before it, gone when the log was written anew in the same file.
  const where = () => (sure() && at ? { file: at.file, ino: at.ino, pos: at.pos, mark: at.mark.toString('base64') } : null);
  // For an answer about to go out: whether the whole log, read anew, says the same. What read() skips it
  // takes for unchanged. If not, there is no telling until the next read(), which starts over.
  function certain() {
    if (!sure()) return false;
    const fresh = createOpenChat(dirs);
    // Reading takes a moment: then also what came meanwhile, until there is nothing more.
    for (let tries = 0; tries < 5; tries++) {
      const same = fresh.read() === chat && fresh.sure();
      if (!same) break;
      if (fresh.atEnd()) return true;
    }
    at = null;
    gap = true;
    return false;
  }
  // Whether the log is still as read, to its last byte.
  const atEnd = () => { const st = at && stat(at.file); return !!st && st.ino === at.ino && st.size === at.pos; };
  return { read, sure, certain, atEnd, where };
}

// A chat the pad asked the app to open. Until the app says it is there, the old one may still be on
// screen, and a key pressed now would act on that one.
const ARRIVE_MS = 3000;
const MINE_MS = 10e3;
function createArrival({ now = Date.now } = {}) {
  let to = null; // { id, at, there }
  return {
    go: id => { to = { id, at: now(), there: false }; },
    pending(openChat) {
      if (!to || to.there) return false;
      if (openChat === undefined || openChat === to.id || now() - to.at > ARRIVE_MS) to.there = true;
      return !to.there;
    },
    // Asked when a chat comes on screen: whether the pad opened it, rather than you in the app. True
    // once for each go(): coming back to it later is your doing.
    mine(id) {
      const yes = !!to && to.id === id && now() - to.at < MINE_MS;
      if (yes) to = null;
      return yes;
    },
  };
}

module.exports = { createOpenChat, createArrival };
