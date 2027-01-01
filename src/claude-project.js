// The Claude project a session belongs to, from the start of its transcript. Only a thread of a
// project that has a coordinator chat has one; the app's own session record marks those
// (providers/claude.js asks only for them). None of this is documented by the app: when it cannot
// be read the answer is null, and the session stays an ordinary one.
const fs = require('node:fs');

const LIMIT = 4 << 20;  // the project is named in the first megabyte or so
const CHUNK = 1 << 18;

const WAKE = /<project id="(chan_\w+)"/;
const NAMED = /^Project: "(.*)" \(id: `(chan_\w+)`\)/m;

// { id, name } or null. name is '' while only the id is known.
function readProject(file, limit = LIMIT) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return null; }
  try {
    let id = null;
    let rest = Buffer.alloc(0);
    for (let at = 0; at < limit;) {
      const buf = Buffer.alloc(Math.min(CHUNK, limit - at));
      const got = fs.readSync(fd, buf, 0, buf.length, at);
      if (!got) break;
      at += got;
      rest = Buffer.concat([rest, buf.subarray(0, got)]);
      for (let end; (end = rest.indexOf(10)) !== -1; rest = rest.subarray(end + 1)) {
        const found = inLine(rest.subarray(0, end));
        if (!found || (id && found.id !== id)) continue;
        if (found.name) return found;
        id = found.id;
      }
    }
    return id ? { id, name: '' } : null;
  } catch { return null; } finally { fs.closeSync(fd); }
}

// What one transcript line says: the message that started the thread names the id, and the prompt
// recorded with it the id and the name. Anything else could be a person quoting either.
function inLine(line) {
  if (!line.includes('chan_')) return null;
  let j;
  try { j = JSON.parse(line.toString('utf8')); } catch { return null; }
  if (j.type === 'queue-operation' && typeof j.content === 'string') {
    const m = j.content.startsWith('<wake') && WAKE.exec(j.content);
    return m ? { id: m[1], name: '' } : null;
  }
  const a = j.type === 'attachment' && j.attachment;
  if (!a || a.type !== 'prompt_snapshot') return null;
  const m = NAMED.exec([].concat(a.systemPrompt || []).join('\n'));
  return m ? { id: m[2], name: m[1].trim() } : null;
}

// A session never changes project, so one read with its name is kept. Until then its transcript is
// read again only when it has grown, and not once its start has been read whole.
const known = new Map(); // key -> { size, project }
function projectOf(key, file) {
  const hit = known.get(key);
  if (hit && ((hit.project && hit.project.name) || hit.size >= LIMIT)) return hit.project;
  let size;
  try { ({ size } = fs.statSync(file)); } catch { return hit ? hit.project : null; }
  if (hit && hit.size === size) return hit.project;
  const project = readProject(file) || (hit ? hit.project : null);
  known.set(key, { size, project });
  return project;
}

module.exports = { readProject, projectOf };
