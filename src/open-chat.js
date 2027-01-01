// Which chat the Claude app has on screen.
//
// The app writes a line to its log each time that changes, whoever changed it: you in the app, a
// link, or the pad. Nothing else on disk says it: the session records' lastFocusedAt lags and ties.
//
// read() gives the chat's id ("local_…" for a session of this computer, "session_…" for one that
// runs elsewhere), null when no chat is open, or undefined when there is no telling (no log, or an
// app version that words it differently): then the keys must not depend on it.
const fs = require('node:fs');
const path = require('node:path');

const LINE = /LocalSessions\.setFocusedSession: sessionId=(\S+)/;
const STARTED = /\[startup-perf\] main window created/;
const SENT = /LocalSessions\.sendMessage: sessionId=(local_[\w-]+)/;

function createOpenChat(dirs) {
  let chat;          // the answer so far
  let seen = [];     // every chat the log named since passed() was asked
  let at = null;     // where reading stopped: { file, ino, pos }

  function take(text) {
    for (const l of text.split('\n')) {
      const m = LINE.exec(l);
      if (m) { chat = m[1] === 'null' ? null : m[1]; seen.push(chat); }
      else if (STARTED.test(l)) chat = null;
      else if (chat !== undefined) {
        // You can only write in the chat on screen, so this line and the ones above disagree.
        const s = SENT.exec(l);
        if (s && s[1] !== chat) chat = undefined;
      }
    }
  }
  // Takes the whole lines from pos on; returns where the next read starts.
  function readFrom(file, pos) {
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(Math.max(0, fs.fstatSync(fd).size - pos));
      const got = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, pos));
      const end = got.lastIndexOf(10) + 1;
      take(got.toString('utf8', 0, end));
      return pos + end;
    } catch { return pos; } finally { if (fd !== undefined) fs.closeSync(fd); }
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
    if (!st) return chat;
    if (!at || at.file !== file) {
      chat = undefined;
      at = { file, ino: st.ino, pos: readFrom(file, 0) };
      if (chat === undefined && stat(older(file))) { readFrom(older(file), 0); readFrom(file, 0); }
      seen = []; // from before the deck looked
    } else if (st.ino !== at.ino || st.size < at.pos) {
      const o = stat(older(file));
      if (o && o.ino === at.ino) readFrom(older(file), at.pos);
      at = { file, ino: st.ino, pos: readFrom(file, 0) };
    } else if (st.size > at.pos) {
      at.pos = readFrom(file, at.pos);
    }
    return chat;
  }
  // The chats that were on screen only between two looks, without the one that is there now.
  const passed = () => { const all = seen; seen = []; if (all.at(-1) === chat) all.pop(); return all; };
  return { read, passed };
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
