// One key for the sessions of a Claude project (one with a coordinator chat; see claude-project.js).
// A project with two or more sessions is a group, whatever environment they are in; a session of
// any other kind, and a project's only session, is itself. Pure, so the store stays the one place
// that decides which key shows what.
const { t } = require('./locale');

const URGENCY = ['input', 'error', 'working', 'done', 'seen', 'idle'];
const PREFIX = 'project:';
const keyOf = id => PREFIX + id;

// `all`: every visible session. Returns project id -> group.
function groupsOf(all) {
  const members = new Map();
  for (const s of all.values()) {
    if (!s.claudeProject) continue;
    const { id } = s.claudeProject;
    if (!members.has(id)) members.set(id, []);
    members.get(id).push(s);
  }
  return new Map([...members].filter(([, list]) => list.length > 1).map(([id, list]) => [id, group(id, list)]));
}

const nameOf = list => {
  const newest = [...list].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  const named = newest.find(s => s.claudeProject.name);
  return named ? named.claudeProject.name : newest[0].project || t('project.unnamed');
};

function group(id, list) {
  const n = state => list.filter(s => s.state === state).length;
  const state = URGENCY.find(n) || 'idle';
  return {
    key: keyOf(id), group: id, title: nameOf(list), state, count: list.length,
    waiting: n('input'), failed: n('error'), working: n('working'),
    since: Math.min(...list.filter(s => s.state === state).map(s => s.since)),
    lastActivity: Math.max(...list.map(s => s.lastActivity)),
  };
}

// What the keys of an environment show: its sessions, with a group in place of its members.
function itemsOf(sessions, groups) {
  const items = new Map();
  for (const s of sessions.values()) {
    const it = (s.claudeProject && groups.get(s.claudeProject.id)) || s;
    items.set(it.key, it);
  }
  return items;
}

// A group forming or dissolving stays on its key: the slot of a member goes to the group, and the
// slot of a group to a session left of it. Changes `slots`; returns whether it did.
function keepPlaces(slots, items, sessions, all) {
  const placed = new Set(slots.filter(Boolean));
  let changed = false;
  slots.forEach((key, i) => {
    if (!key || items.has(key)) return;
    const s = all.get(key);
    const heir = s && s.claudeProject ? keyOf(s.claudeProject.id)
      : key.startsWith(PREFIX) ? [...sessions.values()].filter(x => x.claudeProject && keyOf(x.claudeProject.id) === key).map(x => x.key)[0] : null;
    if (!heir || !items.has(heir) || placed.has(heir)) return;
    slots[i] = heir; placed.add(heir); changed = true;
  });
  return changed;
}

module.exports = { groupsOf, itemsOf, keepPlaces };
