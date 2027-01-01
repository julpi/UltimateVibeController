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

// Where typed keys go: the app, the chat, and the requests that are or may be on screen, because what is
// typed may end in Enter, which would answer one. null when the sessions could not be read.
function placeOf({ store, target, chat }) {
  if (store.online === false) return null;
  const open = [...store.all.values()].filter(s => s.inApp && s.onScreen !== false && s.card).map(s => `${s.key}@${s.since}`);
  return [target, chat, ...open].join(' ');
}

module.exports = { targetOf, requestOn, placeOf };
