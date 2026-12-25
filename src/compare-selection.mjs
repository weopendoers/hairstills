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

// The destination resolves IDs against the current journal. Don't carry a
// selection through a background retake, removal, or newly filled gap.
export function openSelection(ctx, page, sessions, views, aiOptions = {}) {
  const current = new Map(ctx.get().sessions.map(session => [session.id, session]));
  for (const session of sessions) {
    const latest = current.get(session.id);
    if (!latest || latest.date !== session.date || latest.condition !== session.condition ||
        views.some(view => latest.photos[view]?.id !== session.photos[view]?.id)) {
      ctx.notify('These photos changed. Refresh this view and check your selection.');
      return;
    }
  }
  ctx.go(page, {
    sessionIds: sessions.map(({ id }) => id), views,
    ...(page === 'ai' ? aiOptions : {}),
  });
}
