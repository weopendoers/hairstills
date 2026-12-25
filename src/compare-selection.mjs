import { labels } from './shared.mjs';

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
