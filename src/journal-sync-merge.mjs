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

export function equivalent(left, right) {
  return left === right || JSON.stringify(normalized(left)) === JSON.stringify(normalized(right));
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

function records(before, a, b, key = item => item.id, combine) {
  const maps = [before, a, b].map(list => new Map(list.map(item => [key(item), item])));
  const added = new Set([...maps[1].keys(), ...maps[2].keys()].filter(id => !maps[0].has(id)));
  // Both devices must produce the same array order for simultaneous additions.
  const ids = [...maps[0].keys(), ...[...added].sort()];
  return ids.map(id => pick(...maps.map(map => map.get(id)), combine)).filter(Boolean);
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

function optionalRecords(key) {
  return (before = [], a = [], b = []) => {
    const items = records(before, a, b, key);
    return items.length ? items : undefined;
  };
}

function mergeSession(before, a, b) {
  const next = fields(before, a, b, {
    photos: fields,
    observations: optionalRecords(item => item.metric + ':' + item.view),
    history: optionalRecords(item => item.photo.id),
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

export function mergeJournals(base, left, right) {
  if (equivalent(left, right)) return left;
  if (!base) return null;
  try {
    const merged = {
      sessions: records(base.sessions, left.sessions, right.sessions, undefined, mergeSession),
      reports: records(base.reports, left.reports, right.reports),
      draft: pick(base.draft, left.draft, right.draft),
      prefs: fields(base.prefs, left.prefs, right.prefs),
    };
    validate(merged);
    // Validation catches dangling references. A date or condition correction
    // can also invalidate a new report without changing its photo IDs.
    if (merged.reports.length) {
      const photos = evidence(merged);
      const kept = new Map(merged.reports.map(report => [report.id, report]));
      for (const source of [left, right]) {
        const original = evidence(source);
        for (const report of source.reports) {
          if (equivalent(kept.get(report.id), report) &&
              report.photoIds.some(id => !equivalent(original.get(id), photos.get(id)))) throw conflict;
        }
      }
    }
    return merged;
  } catch (error) {
    if (error === conflict || error.code === 'INVALID_JOURNAL') return null;
    throw error;
  }
}
