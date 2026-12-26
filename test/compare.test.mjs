import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comparisonPlan, comparisonSessions, evidenceJournal, previousCheckIn, sessionLabels } from '../src/compare.mjs';
import { emptyJournal } from '../src/shared.mjs';

function session(id, date, created, condition, views) {
  return {
    id, date, created, condition, notes: '',
    photos: Object.fromEntries(views.map((view) => {
      const photoId = `${id}-${view}`;
      return [view, { id: photoId, blob: new Blob([photoId], { type: 'image/jpeg' }) }];
    })),
  };
}

const january = session('january', '2026-01-21', 1, 'dry', ['front', 'crown', 'left-temple']);
const april = session('april', '2026-04-21', 2, 'wet', ['front', 'right-temple']);
const july = session('july', '2026-07-21', 3, 'dry', ['front', 'crown']);
const julyLater = session('july-later', '2026-07-21', 4, 'dry', ['crown']);

test('saved review sources exclude later additions even for a matching angle and date', () => {
  const journal = {...emptyJournal(), sessions:[january, april, july, julyLater]};
  const photoIds = ['january-crown', 'april-front', 'july-front', 'july-crown'];
  const filtered = evidenceJournal(journal, {sessionIds:['january', 'april', 'july'], photoIds});
  assert.equal(filtered.sessions.length, 3);
  const plan = comparisonPlan(filtered.sessions, ['front', 'crown']);
  assert.equal(plan.photoCount, 4);
  assert.equal(plan.angles[0].frames[0].photo, null);
  assert.ok(january.photos.front);
});

test('same-day review labels keep the original order across gaps', () => {
  const third = session('third', july.date, 5, 'dry', ['crown']);
  const journal = {sessions:[third, july, julyLater]};
  const labels = sessionLabels(journal);
  const filtered = evidenceJournal(journal, {sessionIds:['july','third'], photoIds:['july-crown','third-crown']});
  assert.deepEqual(comparisonSessions(filtered, ['july','third']).map(s => labels.get(s.id)),
    ['Jul 21, 2026 · Check-in 1','Jul 21, 2026 · Check-in 3']);
});

test('default, single and exact multi-date selections preserve chronological order', () => {
  const journal = emptyJournal();
  assert.deepEqual(comparisonSessions(journal), []);
  journal.sessions = [january];
  assert.deepEqual(comparisonSessions(journal), [january]);
  // The newest two share no angle, so the newest pair that does opens.
  journal.sessions = [january, julyLater, april];
  assert.deepEqual(comparisonSessions(journal), [january, julyLater]);
  journal.sessions = [january, april, july, session('today', '2026-08-21', 5, 'dry', ['back'])];
  assert.deepEqual(comparisonSessions(journal), [april, july]);
  journal.sessions = [january, april, session('today', '2026-08-21', 5, 'dry', ['back'])];
  assert.deepEqual(comparisonSessions(journal), [january, april]);
  journal.sessions = [january, session('today', '2026-08-21', 5, 'dry', ['back'])];
  assert.equal(comparisonSessions(journal).length, 2);
  journal.sessions = [july, january, julyLater, april];
  assert.deepEqual(comparisonSessions(journal), [july, julyLater]);
  journal.prefs.baseline = january.id;
  assert.deepEqual(comparisonSessions(journal), [january, julyLater]);
  assert.deepEqual(comparisonSessions(journal, [july.id]), [july]);
  assert.deepEqual(comparisonSessions(journal, [julyLater.id, 'deleted', july.id, july.id]), [july, julyLater]);
  assert.deepEqual(comparisonSessions(journal, []), []);
  assert.deepEqual(comparisonSessions(journal, ['deleted']), []);
});

test('one session shows only the chosen angles and preserves an absent slot', () => {
  const plan = comparisonPlan([january], ['crown', 'right-temple'], null);
  assert.equal(plan.photoCount, 1);
  assert.deepEqual(plan.angles.map(({ view }) => view), ['crown', 'right-temple']);
  assert.strictEqual(plan.angles[0].frames[0].photo, january.photos.crown);
  assert.equal(plan.angles[1].frames[0].photo, null);
  assert.deepEqual(plan.angles.map(({ pairs }) => pairs), [[], []]);
});

test('the older photo comes first, and a chosen baseline pairs each selected day only by exact angle ID', () => {
  const plan = comparisonPlan([january, april, july], ['front', 'crown', 'left-temple'], april.id);
  assert.strictEqual(plan.baseline, april);
  assert.deepEqual(plan.others, [january, july]);
  assert.equal(plan.photoCount, 6);
  assert.equal(plan.mixedWetness, true);
  assert.deepEqual(plan.angles[0].pairs.map((pair) => pair.map(({ photo }) => photo.id)), [
    ['january-front', 'april-front'],
    ['april-front', 'july-front'],
  ]);
  assert.deepEqual(plan.angles[2].pairs.map((pair) => pair.map(({ photo }) => photo?.id ?? null)), [
    ['january-left-temple', null],
    [null, null],
  ]);
  assert.deepEqual(plan.angles[1].frames.map(({ session, photo }) => [session.id, photo?.id ?? null]), [
    ['january', 'january-crown'],
    ['april', null],
    ['july', 'july-crown'],
  ]);
});

test('an out-of-selection baseline uses the earliest selected check-in', () => {
  const plan = comparisonPlan([april, july, julyLater], ['crown'], january.id);
  assert.strictEqual(plan.baseline, april);
  assert.deepEqual(plan.angles[0].pairs.map((pair) => pair.map(({ session }) => session.id)), [
    ['april', 'july'],
    ['april', 'july-later'],
  ]);
  assert.equal(plan.mixedWetness, false);
});

test('empty angles and missing photos leave no photos for AI review', () => {
  assert.equal(comparisonPlan([january], [], null).photoCount, 0);
  const plan = comparisonPlan([january, july], ['right-temple'], null);
  assert.equal(plan.photoCount, 0);
  assert.deepEqual(plan.angles[0].pairs[0].map(({ photo }) => photo), [null, null]);
});

test('report evidence resolves exact archived photos with their captured date and condition', () => {
  const old = january.photos.crown;
  const later = {
    ...january, date: '2026-02-01', condition: 'damp',
    photos: { ...january.photos, crown: { ...old, id: 'new-crown' } },
    history: [{ view: 'crown', photo: old, date: january.date, condition: january.condition }],
  };
  const journal = { ...emptyJournal(), sessions: [later, july] };
  const evidence = evidenceJournal(journal, {
    sessionIds: [later.id, july.id],
    photoIds: [old.id, 'new-crown', july.photos.crown.id],
  });
  const snapshots = comparisonSessions(evidence, evidence.sessions.map(session => session.id));
  assert.deepEqual(snapshots.map(({ sourceSessionId, date, condition }) => [sourceSessionId, date, condition]), [
    [january.id, january.date, january.condition],
    [january.id, later.date, later.condition],
    [july.id, july.date, july.condition],
  ]);
  assert.deepEqual(snapshots.map(snapshot => snapshot.photos.crown.id), [old.id, 'new-crown', july.photos.crown.id]);
  assert.deepEqual(snapshots[0].archivedIds, [old.id]);
  assert.deepEqual(Object.keys(snapshots[0].photos), ['crown']);
  assert.equal(later.photos.crown.id, 'new-crown');
  assert.deepEqual(evidenceJournal(journal, { sessionIds: [july.id], photoIds: [old.id] }).sessions, []);
});

test('shortcuts respect check-in order, calendar months, ties and gaps', () => {
  const sessions = [january, april, july, julyLater];
  assert.equal(previousCheckIn(sessions, julyLater), july);
  assert.equal(previousCheckIn(sessions, julyLater, 3), april);
  assert.equal(previousCheckIn(sessions, julyLater, 6), january);
  assert.equal(previousCheckIn(sessions, julyLater, 12), undefined);
  assert.equal(previousCheckIn(sessions, january), undefined);
  assert.equal(previousCheckIn(sessions, { ...july }), undefined);

  const leap = ['2024-02-28', '2024-02-29', '2024-03-01', '2024-05-31'].map(date => ({ date }));
  assert.equal(previousCheckIn(leap, leap.at(-1), 3), leap[1]);
  const tie = ['2025-12-02', '2025-12-04', '2025-12-04', '2026-03-03'].map(date => ({ date }));
  assert.equal(previousCheckIn(tie, tie.at(-1), 3), tie[2]);
});

test('same-day numbering matches the AI picker with identical creation times', async () => {
  const { planAnalysis } = await import('../src/ai.mjs');
  const sessions = [session('z', july.date, 1, 'dry', ['crown']), session('a', july.date, 1, 'dry', ['crown'])];
  const journal = { ...emptyJournal(), sessions };
  const titles = sessionLabels(journal);
  const plan = planAnalysis(journal, { sessionIds: ['a', 'z'], views: ['crown'], metrics: ['10'] });
  assert.deepEqual(comparisonSessions(journal, ['a', 'z']), sessions);
  for (const { id, title } of plan.dates) {
    assert.equal(titles.get(id).split('Check-in ')[1], title.match(/check-in (\d+)/)[1]);
  }
});
