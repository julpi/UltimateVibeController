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
  let seen = [];     // every chat the log named since passed() was asked
  let at = null;     // where reading stopped: { file, ino, pos, mark, named }; mark: the bytes just before
                     // pos; named: the last line there that named a chat, { pos, line }

  // Returns the last line that named a chat.
  function take(text) {
    let named = null;
    for (const l of text.split('\n')) {
      const m = LINE.exec(l);
      if (m) { chat = m[1] === 'null' ? null : m[1]; gap = false; named = l; seen.push(chat); }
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
      seen = []; // from before the deck looked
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
  // The chats that were on screen only between two looks, without the one that is there now.
  const passed = () => { const all = seen; seen = []; if (all.at(-1) === chat) all.pop(); return all; };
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
  return { read, sure, certain, atEnd, where, passed };
}

// A chat the pad asked the app to open. Until the app says it is there, the old one may still be on
// screen, and a key pressed now would act on that one.
const ARRIVE_MS = 3000;
const MINE_MS = 10e3;
function createArrival({ now = Date.now } = {}) {
  let to = null; // { id, at, there, sure }
  // Asked for before `to`, and not seen yet: their links can still land. id -> { at, kept, there }
  // at: when it was asked for; there: it is the chat on screen now.
  // kept: counts however late it lands, until the wait for a chat that must be seen is over.
  const before = new Map();
  const over = () => before.forEach(b => { b.kept = false; });
  const unsure = openChat => !!to && to.sure && openChat !== to.id;
  return {
    // `sure`: for a chat the keys can only reach on screen. However long it takes, they wait until the
    // app says it is there, or you choose another.
    go(id, { sure = false } = {}) {
      if (to && to.id !== id) before.set(to.id, { at: to.at });
      before.delete(id);
      if (!sure) over();
      else before.forEach(b => { b.kept = b.kept || now() - b.at < MINE_MS; });
      to = { id, at: now(), there: false, sure };
    },
    unsure,
    chosen() { if (to) to.sure = false; over(); },
    pending(openChat) {
      if (!to || to.there) return false;
      if (unsure(openChat)) return true;
      if (openChat === undefined || openChat === to.id || now() - to.at > ARRIVE_MS) to.there = true;
      return !to.there;
    },
    // Whether the pad asked for this chat just now, so the app coming to the front is its doing. It
    // does not need the app to say where it is.
    asked: id => !!to && !to.dropped && to.id === id && now() - to.at <= ARRIVE_MS,
    // The keys were turned to something the app does not show: the chat asked for no longer counts.
    drop() { if (to) to.dropped = true; },
    // Asked when a chat comes on screen. 'asked': the pad opened it, said once for each go(), since
    // coming back to it later is your doing. 'late': so it did, but the keys are elsewhere by now,
    // or the one asked for after it was there first.
    // 'between': another one is still to come, so this may be one the pad asked for just before.
    // 'yours': you opened it in the app.
    lands(id) {
      for (const [other, b] of before) if (b.there && other !== id) before.delete(other);
      const mine = before.get(id);
      // Its link was slower than that of the one asked for after it.
      const slow = !!mine && !mine.there && now() - mine.at < MINE_MS;
      if (mine) { if (mine.there || mine.kept || now() - mine.at < MINE_MS) mine.there = true; else before.delete(id); }
      if (!to) return slow ? 'late' : 'yours';
      if (to.id === id) { const { dropped, at } = to; to = null; over(); return now() - at >= MINE_MS ? 'yours' : dropped ? 'late' : 'asked'; }
      // One asked for just before is no choice of yours, so the wait for a chat that must be seen goes on.
      if (to.sure && before.has(id)) return 'between';
      if (!to.dropped && !to.there && now() - to.at <= ARRIVE_MS) return 'between';
      if (before.has(id)) return 'late'; // the last one never came, and this one is still no choice of yours
      to.sure = false;
      over();
      return 'yours';
    },
  };
}

module.exports = { createOpenChat, createArrival };
