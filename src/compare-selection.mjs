import { labels } from './shared.mjs';

// Like the review picker, retain journal order for equal creation times.
// Reversing a newest-first list would also reverse those ties.
export function chronologicalSessions(journal) {
  return journal.sessions.toSorted((a, b) => a.date.localeCompare(b.date) || a.created - b.created);
}

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

export function sessionLabels(journal) {
  const sessions = chronologicalSessions(journal);
  const totals = new Map();
  const seen = new Map();
  for (const { date } of sessions) totals.set(date, (totals.get(date) ?? 0) + 1);
  return new Map(sessions.map(({ date, id }) => {
    const ordinal = (seen.get(date) ?? 0) + 1;
    seen.set(date, ordinal);
    const dateLabel = dateFormat.format(new Date(`${date}T00:00:00Z`));
    return [id, totals.get(date) > 1 ? `${dateLabel} · Check-in ${ordinal}` : dateLabel];
  }));
}

// Distinguish custom angles even when two labels match after a rename.
export function angleNames(journal) {
  const names = labels(journal);
  const key = name => name.trim().toLowerCase();
  const seen = new Set();
  const repeated = new Set();
  for (const name of Object.values(names)) {
    if (seen.has(key(name))) repeated.add(key(name));
    seen.add(key(name));
  }
  journal.prefs.custom.forEach(({ id, label }, index) => {
    if (!label.trim()) names[id] = 'Custom angle ' + (index + 1);
    else if (repeated.has(key(label))) names[id] += ' · Custom ' + (index + 1);
  });
  return names;
}

// Remember the labels and exact immutable image objects behind the rendered
// selection, including gaps. Evidence snapshots can have earlier source dates.
export function selectionSource(journal, originals = journal) {
  const viewNames = angleNames(journal);
  const rawNames = labels(journal);
  const sessionNames = sessionLabels(originals);
  const rows = new Map(journal.sessions.map(row => [row.id, {
    date: row.date, condition: row.condition, sourceId: row.sourceSessionId ?? row.id,
    photos: new Map(Object.entries(row.photos).map(([view, photo]) => [view, {
      id: photo.id, blob: photo.blob, preview: !!photo.remote?.preview,
      archived: !!row.archivedIds?.includes(photo.id),
    }])),
  }]));

  function matches(current, sessions, views, full = current) {
    const names = angleNames(current);
    const raw = labels(current);
    if (views.some(view => !Object.hasOwn(viewNames, view) ||
      names[view] !== viewNames[view] || raw[view] !== rawNames[view])) return false;
    const titles = sessionLabels(full);
    const latest = new Map(current.sessions.map(row => [row.id, row]));
    return sessions.every(({ id }) => {
      const source = rows.get(id);
      const row = latest.get(id);
      if (!source || !row || row.date !== source.date || row.condition !== source.condition ||
          (row.sourceSessionId ?? row.id) !== source.sourceId ||
          titles.get(source.sourceId) !== sessionNames.get(source.sourceId)) return false;
      return views.every(view => {
        const before = source.photos.get(view);
        const photo = row.photos[view];
        if (!before || !photo) return !before && !photo;
        return photo.id === before.id && before.blob instanceof Blob && photo.blob === before.blob &&
          !!photo.remote?.preview === before.preview && !!row.archivedIds?.includes(photo.id) === before.archived;
      });
    });
  }
  return { viewNames, sessionNames, matches };
}

export function openSelection(ctx, source, page, sessions, views, aiOptions = {}) {
  if (!source.matches(ctx.get(), sessions, views)) {
    ctx.notify('The photos or labels changed. Refresh this view and check your selection.');
    return;
  }
  ctx.go(page, {
    sessionIds: sessions.map(({ id }) => id), views,
    ...(page === 'ai' ? aiOptions : {}),
  });
}
