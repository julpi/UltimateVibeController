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

module.exports = { targetOf };
