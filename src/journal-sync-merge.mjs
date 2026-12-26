import { isAbsent, isMissing, photoIdentity, smallerId } from './photo-copies.mjs';
import { VIEWS } from './shared.mjs';
import { validate } from './vault.mjs';

// Authenticated photo IDs identify immutable bytes. Size and type add a check
// without reading every photo a second time during metadata comparison.
export function normalized(value) {
  if (value instanceof Blob) return { size: value.size, type: value.type };
  if (Array.isArray(value)) return value.map(normalized);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalized(value[key])]));
  }
  return value;
}

// The order of check-ins, reviews, angles and earlier photos means nothing.
// Merges that start from different versions list them differently. Taking that
// for a change made devices send each other a new order without end.
const nameIn = item => item?.id ?? item?.photo?.id ?? (item?.metric && item.metric + ':' + item.view);
export function unordered(value) {
  if (Array.isArray(value)) {
    const items = value.map(unordered), names = new Map(items.map(item => [item, nameIn(item)]));
    return items.every(item => typeof names.get(item) === 'string') ?
      items.sort((a, b) => names.get(a) < names.get(b) ? -1 : names.get(a) > names.get(b) ? 1 : 0) : items;
  }
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unordered(item)]));
  return value;
}

export function equivalent(left, right) {
  const text = value => JSON.stringify(unordered(normalized(value)));
  return left === right || text(left) === text(right);
}

const conflict = Symbol();

function pick(before, a, b, combine) {
  if (equivalent(a, b) || equivalent(before, b)) return a;
  if (equivalent(before, a)) return b;
  // A delete racing an edit or two distinct creations with the same ID
  // require a choice even when individual fields could be combined.
  if (combine && before && a && b) return combine(before, a, b);
  throw conflict;
}

function records(before, a, b, key = item => item.id, combine, prefer) {
  const maps = [before, a, b].map(list => new Map(list.map(item => [key(item), item])));
  const added = new Set([...maps[1].keys(), ...maps[2].keys()].filter(id => !maps[0].has(id)));
  // Both devices must produce the same array order for simultaneous additions.
  const ids = [...maps[0].keys(), ...[...added].sort()];
  return ids.map(id => {
    const [was, left, right] = maps.map(map => map.get(id));
    // With a preference, a deletion wins over a change to the same record.
    if (prefer && !equivalent(left, right) && !(was && left && right)) return was ? undefined : left && right ? prefer(left, right) : left ?? right;
    return pick(was, left, right, combine);
  }).filter(Boolean);
}

function fields(before, a, b, overrides = {}) {
  const result = {};
  const keys = new Set([before, a, b].flatMap(Object.keys));
  for (const key of keys) {
    const merge = Object.hasOwn(overrides, key) ? overrides[key] : pick;
    const value = merge(before[key], a[key], b[key]);
    if (value !== undefined) result[key] = value;
  }
  return result;
}

// Preferences and reviews never interrupt anyone. Combine lists, and use the
// newer version for a single value that both sides changed.
function settled(prefer, combine = (left, right) => prefer(left, right)) {
  return (before, a, b) => {
    try { return pick(before, a, b); }
    catch (error) {
      if (error !== conflict) throw error;
      return a === undefined || b === undefined ? a ?? b : combine(a, b);
    }
  };
}

function optionalRecords(key) {
  return (before = [], a = [], b = []) => {
    const items = records(before, a, b, key);
    return items.length ? items : undefined;
  };
}

function mergeSession(before, a, b, overrides) {
  const next = fields(before, a, b, {
    photos: fields,
    observations: optionalRecords(item => item.metric + ':' + item.view),
    history: optionalRecords(item => item.photo.id),
    ...overrides,
  });
  for (const source of [a, b]) {
    for (const [view, photo] of Object.entries(source.photos)) {
      if (photo.id === next.photos[view]?.id && photo.id !== before.photos[view]?.id &&
          (source.date !== next.date || source.condition !== next.condition)) throw conflict;
    }
    // A reading belongs to the photo visible when it was recorded. A
    // concurrent retake or removal cannot silently transfer it to a new view.
    for (const item of next.observations ?? []) {
      if (item.view && source.photos[item.view]?.id !== next.photos[item.view]?.id &&
          source.observations?.some(entry => equivalent(entry, item))) throw conflict;
    }
  }
  return next;
}

function evidence(journal) {
  const photos = new Map();
  for (const session of journal.sessions) {
    for (const [view, photo] of Object.entries(session.photos)) {
      photos.set(photo.id, [session.id, view, session.date, session.condition]);
    }
    for (const { photo, view, date, condition } of session.history ?? []) {
      photos.set(photo.id, [session.id, view, date, condition]);
    }
  }
  return photos;
}

const uid = () => crypto.randomUUID();
const TEXT_LIMIT = 2000;
const kept = (session, photo) => Object.values(session.photos).some(item => item.id === photo.id) ||
  (session.history ?? []).some(item => item.photo.id === photo.id);

// Photos of the other version stay in the check-in as earlier versions.
function archive(session, other) {
  const added = [
    ...Object.entries(other.photos).map(([view, photo]) => ({ view, photo, date: other.date, condition: other.condition })),
    ...other.history ?? [],
  ].filter(({ photo }) => !kept(session, photo));
  // One device can show a photo that the other one has replaced. List it once.
  const shown = new Set(Object.values(session.photos).map(({ id }) => id));
  const { history = [], ...rest } = session;
  const earlier = [...history, ...added].filter(({ photo }) => !shown.has(photo.id));
  return earlier.length ? { ...rest, history: earlier } : rest;
}

// Lines that are not in the first note yet. Blank lines between them stay,
// because they separate paragraphs.
function newLines(lines, more) {
  const blank = line => !line.trim(), added = [];
  more.forEach((line, i) => {
    if (blank(line) ? !added.length || !blank(added.at(-1)) || blank(more[i - 1]) : !lines.includes(line)) added.push(line);
  });
  while (added.length && blank(added.at(-1))) added.pop();
  return added;
}

// Joining is enough when only text, events or photos of an angle compete.
// Otherwise the other version becomes a check-in of its own.
function keepBoth(before, left, right, originals) {
  try {
    const joined = mergeSession(before ?? { photos: {} }, left, right, {
      notes: settled(null, (a, b) => {
        // An answer about a third device can bring text that is here already.
        const [lines, more] = [a, b].map(notes => notes ? notes.split('\n') : []);
        const text = [...lines, ...newLines(lines, more)].join('\n');
        if (text.length > TEXT_LIMIT) throw conflict;
        return text;
      }),
      events: settled(null, (a, b) => [...a, ...b.filter(item => !a.some(other => equivalent(other, item)))]),
      photos: (was, a, b) => fields(was, a, b, Object.fromEntries(Object.keys({ ...a, ...b }).map(view => [view, settled(first => first)]))),
    });
    return [archive(joined, right)];
  } catch (error) {
    if (error !== conflict) throw error;
  }
  // The first check-in keeps every photo with its link to Drive. The second one
  // holds copies, because a photo in Drive belongs to one check-in.
  const { history, ...copy } = right;
  // Copy a photo that is not on this device from Drive, never its stand-in.
  const photos = Object.entries(right.photos).filter(([, photo]) => !isMissing(photo)).flatMap(([view, photo]) => {
    if (!isAbsent(photo)) return [[view, { id: photo.remote?.preview ? smallerId(uid()) : uid(), blob: photo.blob }]];
    const blob = originals?.get(photoIdentity(photo));
    if (blob === undefined) throw conflict;
    return blob ? [[view, { id: uid(), blob }]] : [];
  });
  if (!photos.length) throw conflict;
  return [archive(left, right), { ...copy, id: uid(), photos: Object.fromEntries(photos) }];
}

function mergePrefs(before, left, right, journalSessions, prefer) {
  const custom = records(before.custom ?? [], left.custom, right.custom, undefined, (was, a, b) => prefer(a, b), prefer);
  const used = new Set(journalSessions.flatMap(row => [...Object.keys(row.photos), ...(row.history ?? []).map(item => item.view)]));
  // An angle can be removed on one device while the other one takes a photo with it.
  for (const item of [...prefer(left, right).custom, ...left.custom, ...right.custom]) {
    if (used.has(item.id) && !custom.some(entry => entry.id === item.id)) custom.push(item);
  }
  const prefs = fields({ ...before, custom }, { ...left, custom }, { ...right, custom },
    Object.fromEntries(['views', 'baseline', 'quality', 'favorites'].map(key => [key, settled(prefer,
      key === 'favorites' ? (a, b) => [...new Set([...prefer(a, b), ...a, ...b])] : undefined)])));
  const views = new Set([...Object.keys(VIEWS), ...custom.map(item => item.id)]);
  prefs.views = prefs.views.filter(view => views.has(view));
  if (!journalSessions.some(row => row.id === prefs.baseline)) prefs.baseline = null;
  return prefs;
}

// Reviews of a check-in that still needs an answer stay as they are here.
function mergeReports(before, left, right, journalSessions, prefer, open) {
  const waiting = report => report.sessionIds.some(id => open.has(id));
  const decided = reports => reports.filter(report => !waiting(report));
  const photos = evidence({ sessions: journalSessions });
  const ids = new Set(journalSessions.map(row => row.id));
  const originals = [left, right].map(evidence);
  // A review describes exact photos on an exact date. Without them it is void.
  const merged = records(...[before, left, right].map(({ reports }) => decided(reports)), undefined, (was, a, b) => prefer(a, b), prefer)
    .filter(report => report.sessionIds.every(id => ids.has(id)) && report.photoIds.every(id => photos.has(id) &&
      [left, right].every((source, index) => !source.reports.some(item => equivalent(item, report)) ||
        equivalent(originals[index].get(id), photos.get(id)))));
  return [...merged, ...left.reports.filter(waiting)];
}

// Combine two versions of a journal. Without a common version every check-in
// of both sides stays. conflicts lists the check-ins that only the person can
// decide about. choices maps their IDs to 'left', 'right' or 'both'. Until
// then the journal keeps the left version of each. originals holds the pictures
// from Drive that 'both' needs, by photo identity, or null for a lost one.
export function mergeJournals(base, left, right, { choices = {}, newer = 'left', originals } = {}) {
  if (equivalent(left, right)) return { journal: left, conflicts: [] };
  const before = base || { sessions: [], reports: [], draft: null, prefs: {} };
  const prefer = (a, b) => newer === 'left' ? a : b;
  const maps = [before, left, right].map(journal => new Map(journal.sessions.map(row => [row.id, row])));
  const added = [...new Set([...maps[1].keys(), ...maps[2].keys()])].filter(id => !maps[0].has(id)).sort();
  const sessions = [], conflicts = [];
  const custom = new Map([...left.prefs.custom, ...right.prefs.custom].map(item => [item.id, item]));
  // A combination can break a rule that both sides kept, such as the last
  // photo of a check-in removed in two halves.
  function checked(session) {
    try {
      validate({ sessions: [session], reports: [], draft: null,
        prefs: { ...left.prefs, custom: [...custom.values()], baseline: null } });
    } catch { throw conflict; }
    return session;
  }
  for (const id of [...maps[0].keys(), ...added]) {
    const [was, a, b] = maps.map(map => map.get(id));
    try {
      // Without a common version, whatever only one side has is an addition.
      const row = was || !a || !b ? pick(was, a, b, mergeSession) :
        equivalent(a, b) ? a : mergeSession({ photos: {} }, a, b);
      if (row) sessions.push(checked(row));
    } catch (error) {
      if (error !== conflict) throw error;
      const choice = choices[id];
      let rows = [choice === 'right' ? b : choice === 'both' ? a ?? b : a], open = !choice;
      if (choice === 'both' && a && b) {
        try { rows = keepBoth(was, a, b, originals).map(checked); }
        catch (failure) {
          if (failure !== conflict) throw failure;
          open = true;
        }
      }
      sessions.push(...rows.filter(Boolean));
      if (open) conflicts.push({ id, left: a ?? null, right: b ?? null });
    }
  }
  const journal = {
    sessions,
    reports: mergeReports(before, left, right, sessions, prefer, new Set(conflicts.map(({ id }) => id))),
    draft: left.draft ?? right.draft ?? null,
    prefs: mergePrefs(before.prefs, left.prefs, right.prefs, sessions, prefer),
  };
  validate(journal);
  return { journal, conflicts };
}
