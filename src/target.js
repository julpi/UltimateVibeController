// Which session the action keys act on right now, and which key shows it.
//
// The same rule the keys follow (actions.js): the `claude rc` session they are aimed at, else the
// chat on screen in the Claude app. None while the app is still opening another chat, or does not
// tell which one is on screen: a wrong mark is worse than none.
function targetOf({ aimed = null, store, arriving = false }) {
  if (aimed) return aimed;
  if (arriving) return null;
  return [...store.all.values()].find(s => s.onScreen === true) || null;
}

// The face that carries the mark: 'slot', the session's own key; 'page' or 'project' when it is on
// another page or in another project, so that key leads to it; null when no key does.
// shown: the keys of the sessions on the pad now.
function markOn({ target, store, shown }) {
  if (!target) return null;
  if (shown.includes(target.key)) return 'slot';
  if (store.slots.includes(target.key)) return 'page';
  return store.sessions.has(target.key) ? null : 'project';
}

module.exports = { targetOf, markOn };
