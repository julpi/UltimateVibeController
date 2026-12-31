// Which `claude rc` session the action keys drive, if any.
//
// Tapping a session's key aims at it. The aim ends when you tap a desktop session, bring the
// Claude app to the front, or the session ends. With Claude Desktop closed there is nothing else
// to drive, so a lone rc session is aimed at by itself; with several, you choose.
//
// ids(): connected session ids. visible(key): whether the deck lists that session.
// alone(): whether Claude Desktop is closed.
function createAim({ ids, visible, alone, now = Date.now }) {
  let chosen = null;  // session id
  let shown = null;   // the last answer, to know when it changed
  let since = 0;

  function current() {
    const live = ids().filter(id => visible(`rc_${id}`));
    if (chosen && !live.includes(chosen)) chosen = null;
    const id = chosen || (alone() && live.length === 1 ? live[0] : null);
    if (id !== shown) { shown = id; since = now(); }
    return id;
  }
  return {
    current,
    // When the keys turned to this session: a press right after that was meant for another one.
    since: () => { current(); return since; },
    set: id => { chosen = id; current(); },
    clear: () => { chosen = null; current(); },
  };
}

module.exports = { createAim };
