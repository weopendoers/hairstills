import { isMissing } from './photo-copies.mjs';
import { angleNames, chronologicalSessions, labels, photoSource, samePhoto } from './shared.mjs';

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
export const conditions = { dry: 'Dry', damp: 'Damp', wet: 'Wet', unknown: 'Condition unknown' };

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

export { angleNames, chronologicalSessions };

const allPhotos = journal => journal.sessions.flatMap(session =>
  [...Object.values(session.photos), ...(session.history ?? []).map(({ photo }) => photo)]);

// A swap for a smaller version gives a photo a new ID. This finds the photo a
// page still shows, by its source.
export const isSamePhoto = (now, before) => now?.id === before?.id ||
  Boolean(now && before) && samePhoto(now, { blob: before.blob, source: photoSource(before) });
export const currentPhotoId = (journal, photo) => allPhotos(journal).find(item => isSamePhoto(item, photo))?.id;

// Photo sources name evidence photos even after such a swap.
export const evidenceSources = photos => photos.map(photoSource);
export function currentEvidence(journal, options) {
  if (!options.photoIds || !options.photoSources) return options;
  const now = new Map(allPhotos(journal).map(photo => [photoSource(photo), photo.id]));
  const ids = new Map(options.photoIds.map((id, index) => [id, now.get(options.photoSources[index]) ?? id]));
  return { ...options, photoIds: [...ids.values()], ...(options.photoNumbers && {
    photoNumbers: Object.fromEntries(Object.entries(options.photoNumbers).map(([id, number]) => [ids.get(id) ?? id, number])),
  }) };
}

// The content of a report without the photo IDs that a swap renames.
export function reportContent(journal, report) {
  const sources = new Map(allPhotos(journal).map(photo => [photo.id, photoSource(photo)]));
  return JSON.stringify(report, (key, value) => key === 'photoIds' ? value.map(id => sources.get(id) ?? id) : value);
}

// Remember the labels and exact images behind the rendered
// selection, including gaps. Evidence snapshots can have earlier source dates.
export function selectionSource(journal, originals = journal) {
  const viewNames = angleNames(journal);
  const rawNames = labels(journal);
  const sessionNames = sessionLabels(originals);
  const rows = new Map(journal.sessions.map(row => [row.id, {
    date: row.date, condition: row.condition, sourceId: row.sourceSessionId ?? row.id,
    photos: new Map(Object.entries(row.photos).map(([view, photo]) => [view, {
      source: photoSource(photo), blob: photo.blob, missing: isMissing(photo),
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
        // A smaller version of the same photo is still the photo on screen.
        return before.blob instanceof Blob && samePhoto(photo, before) && isMissing(photo) === before.missing && !!row.archivedIds?.includes(photo.id) === before.archived;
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
