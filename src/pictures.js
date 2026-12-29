// Your own pictures on keys: the files the layout names in "image" (a whole picture) and "icon"
// (a symbol on the standard cap).
//
// Each file is read once, scaled down to a key and kept as a small data URI the key faces embed,
// so drawing never touches the disk or a large file. The folders are watched, and a picture that
// changes is read again. One that is missing, too large or unreadable is logged by name, and its
// key shows its normal face.
//
// Each is decoded in a process of its own: some files (an SVG with a see-through shape far outside
// its frame, say) make resvg abort the whole process, which must not take the deck with it.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const MAX_BYTES = 2 * 1024 * 1024;

function mimeOf(data) {
  if (data.length > 8 && data.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (/<svg[\s>]/i.test(data.subarray(0, 4096).toString('utf8'))) return 'image/svg+xml';
  return null;
}

// One file as a data URI at key size, or an error saying what is wrong with it.
function load(file, kind) {
  const size = fs.statSync(file).size;
  if (size > MAX_BYTES) throw new Error(`${(size / 1024 / 1024).toFixed(1)} MB, over the 2 MB limit`);
  const data = fs.readFileSync(file);
  const mime = mimeOf(data);
  if (!mime) throw new Error('not a PNG, JPEG or SVG');
  const r = spawnSync(process.execPath, [__filename, kind], {
    input: `data:${mime};base64,${data.toString('base64')}`, timeout: 10000, maxBuffer: 4 << 20, encoding: 'utf8', windowsHide: true,
  });
  if (r.status !== 0 || !r.stdout.startsWith('data:')) throw new Error(r.stderr?.startsWith('picture: ') ? r.stderr.trim().slice(9) : 'cannot be read as a picture');
  return r.stdout;
}

// The child: a data URI on stdin, the same picture at key size on stdout.
function child(kind) {
  try {
    process.stdout.write(require('./render').shrinkPicture(fs.readFileSync(0, 'utf8'), kind));
  } catch (e) {
    process.stderr.write(`picture: ${e.message}`);
    process.exitCode = 1;
  }
}

// dir: what relative paths start from (the deck's folder).
function createPictures({ dir, log = () => {}, changed = () => {}, debounceMs = 150 }) {
  const loaded = new Map();   // "kind:path" -> { file, kind, stamp, uri }
  const watchers = new Map(); // folder -> { w, names }: its watch, and the entries that matter in it
  let timer = null;

  const stampOf = file => {
    try { const s = fs.statSync(file); return `${s.ino}:${s.size}:${s.mtimeMs}`; } catch { return 'missing'; }
  };

  // Reads the pictures whose file is not the one last read. Returns whether any changed.
  function read() {
    let any = false;
    for (const [key, p] of loaded) {
      const stamp = stampOf(p.file);
      if (stamp === p.stamp) continue;
      p.stamp = stamp;
      any = true;
      try { p.uri = load(p.file, p.kind); } catch (e) {
        p.uri = null;
        log(`picture ${key.slice(key.indexOf(':') + 1)}: ${e.code === 'ENOENT' ? 'no such file' : e.message}; the key shows its normal face`);
      }
    }
    return any;
  }

  // Watches each picture's folder, or while that does not exist the nearest one above it that
  // does. Only the names on the way to a picture count: the deck's log lives in the same folder.
  function watch() {
    const want = new Map();
    for (const { file } of loaded.values()) {
      let at = path.dirname(file);
      let name = path.basename(file);
      while (!fs.existsSync(at) && path.dirname(at) !== at) { name = path.basename(at); at = path.dirname(at); }
      if (!want.has(at)) want.set(at, new Set());
      want.get(at).add(name);
    }
    for (const [at, { w }] of watchers) if (!want.has(at)) { w.close(); watchers.delete(at); }
    for (const [at, names] of want) {
      if (watchers.has(at)) { watchers.get(at).names = names; continue; }
      try {
        const entry = { names, w: null };
        entry.w = fs.watch(at, (event, name) => { if (!name || entry.names.has(name)) schedule(); });
        entry.w.on('error', () => { entry.w.close(); watchers.delete(at); });
        watchers.set(at, entry);
      } catch (e) { log(`picture folder ${at} cannot be watched: ${e.message}`); }
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; watch(); if (read()) changed(); }, debounceMs);
  }

  // Called by the deck's own refresh: macOS can drop a watch event, so a changed file is also
  // noticed by its stamp.
  function poke() {
    if (!timer && [...loaded.values()].some(p => stampOf(p.file) !== p.stamp)) schedule();
  }

  // The pictures the layout in force uses.
  function use(controls) {
    const keep = new Set();
    for (const b of Object.values(controls)) {
      for (const kind of ['image', 'icon']) {
        if (!b[kind]) continue;
        const key = `${kind}:${b[kind]}`;
        keep.add(key);
        if (!loaded.has(key)) loaded.set(key, { file: path.resolve(dir, b[kind]), kind, stamp: null, uri: null });
      }
    }
    for (const key of loaded.keys()) if (!keep.has(key)) loaded.delete(key);
    watch();
    read();
  }

  const get = (kind, name) => (name && loaded.get(`${kind}:${name}`)?.uri) || null;

  function stop() {
    clearTimeout(timer);
    for (const { w } of watchers.values()) w.close();
    watchers.clear();
  }

  return { use, get, poke, stop };
}

if (require.main === module) child(process.argv[2]);

module.exports = { createPictures, MAX_BYTES };
