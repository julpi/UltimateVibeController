// Which session the action keys act on right now; its key gets the white border.
//
// The same rule the keys follow (actions.js): the `claude rc` session they are aimed at, else the
// chat on screen in the Claude app. None while the app is closed or still opening another chat, or
// does not tell which one is on screen: a wrong mark is worse than none.
function targetOf({ aimed = null, store, arriving = false, closed = false }) {
  if (aimed) return aimed;
  if (arriving || closed) return null;
  return [...store.all.values()].find(s => s.onScreen === true) || null;
}

// Which request is open in the chat on screen: its chat and when it was asked, or null when that is not
// certain. An answer that has to wait is sent only to the request it was for.
function requestOn({ store, arriving, closed }) {
  const s = store.online === false ? null : targetOf({ store, arriving, closed });
  return s && s.inApp && s.card ? `${s.key}@${s.since}` : null;
}

module.exports = { targetOf, requestOn };
