import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyJournal, writer } from '../src/shared.mjs'
import { restore, validate } from '../src/vault.mjs'
import { readableFile } from '../src/portability.mjs'
import { deleteReviewed, inventory, verifyBackup } from '../src/privacy-center.mjs'
import { editedBackup, initialBackup } from './fixtures/hair-stills-backups.mjs'

const uuid = () => crypto.randomUUID()
const photo = () => ({ id: uuid(), blob: new Blob(['unpublished'], { type: 'image/jpeg' }) })
function fixture() {
  const journal = emptyJournal()
  const custom = 'custom-' + uuid()
  journal.prefs.custom.push({ id: custom, label: '  @custom' })
  const first = {
    id: uuid(), date: '2025-11-02', created: Date.parse('2025-11-02T01:30:00-04:00'),
    notes: '=1+1,"fictional"\n第二行', condition: 'dry', photos: { front: photo(), [custom]: photo() },
    observations: [{ metric: '32', view: '', value: 0 }, { metric: '07', view: 'front', value: 0 }],
    events: [{ type: 'cut', note: '\t+fictional' }],
    history: [{ photo: photo(), view: 'front', date: '2025-10-25', condition: 'wet' }],
  }
  const second = {
    id: uuid(), date: first.date, created: Date.parse('2025-11-02T01:30:00-05:00'),
    notes: '', condition: 'dry', photos: { front: photo() },
    observations: [{ metric: '32', view: '', value: 1.25 }],
  }
  second.photos.front.remote = { preview: true, fileId: 'private-id', sourceId: uuid(), sha256: 'ab'.repeat(32) }
  journal.sessions.push(first, second)
  journal.prefs.baseline = first.id
  journal.draft = structuredClone(first)
  journal.draft.notes = 'Draft only'
  journal.draft.photos.top = photo()
  const photoIds = [first.history[0].photo.id, second.photos.front.id]
  journal.reports.push({
    id: uuid(), created: second.created, text: 'Report only', sessionIds: [first.id, second.id], photoIds,
    findings: [{
      metric: '07', view: 'front', photoIds, value: null, uncertainty: 'high',
      comparability: 'unusable', issues: ['condition'],
    }],
  })
  validate(journal)
  return journal
}

test('readable downloads link same-day records, retakes and abstentions with explicit units and scope', async () => {
  const journal = fixture()
  journal.prefs.futureSecret = 'excluded'
  journal.sessions[0].extra = 'excluded'
  journal.reports[0].findings[0].other = 'excluded'
  for (const type of ['json', 'csv']) {
    const data = await readableFile(journal, type).text()
    assert.doesNotMatch(data, /fictional|第二行|Report only|@custom|private-id|Draft only|excluded|unpublished/)
    assert.ok(!data.includes(journal.draft.photos.top.id))
    assert.ok(!data.includes(journal.sessions[1].photos.front.remote.sourceId))
  }
  const { records, includesText } = JSON.parse(await readableFile(journal, 'json').text())
  assert.equal(includesText, false)
  const byType = type => records.filter(row => row.type === type)
  assert.equal(byType('session').length, 2)
  assert.equal(byType('session')[0].createdMs - byType('session')[1].createdMs, 3600000)
  const lengths = byType('observation').filter(item => item.unit === 'cm')
  assert.equal(lengths[0].value - lengths[1].value, 1.25)
  assert.equal(lengths[1].value, 0)
  assert.equal(byType('observation').find(item => item.metric === '07').label, 'Mostly straight')
  assert.equal(byType('photo').length, 3)
  assert.equal(byType('photo').filter(item => item.preview).length, 1)
  assert.equal(byType('event')[0].event, 'cut')
  const [finding] = byType('finding')
  assert.equal(finding.value, null)
  assert.equal(finding.label, 'Could not assess')
  assert.equal(finding.reportId, byType('report')[0].reportId)
  assert.equal(finding.photoIds[0], byType('earlierPhoto')[0].photoId)
  assert.equal(byType('earlierPhoto')[0].date, '2025-10-25')
  assert.equal(byType('earlierPhoto')[0].sessionId, journal.sessions[0].id)
  assert.throws(() => readableFile(journal, 'xml'))
})

test('text requires opt-in, CSV quotes punctuation and neutralizes spreadsheet expressions', async () => {
  const journal = fixture()
  const csv = await readableFile(journal, 'csv', true).text()
  assert.ok(csv.includes(`"'=1+1,""fictional""\n第二行"`))
  assert.ok(csv.includes(`"'  @custom"`))
  assert.ok(csv.includes(`"'\t+fictional"`))
  assert.match(csv, /Report only/)
  assert.doesNotMatch(csv, /Draft only|unpublished|private-id/)
  const full = JSON.parse(await readableFile(journal, 'json', true).text())
  assert.equal(full.records.find(item => item.type === 'session' && item.text).text, journal.sessions[0].notes)
  assert.ok(full.records.some(item => item.angle === '  @custom'))
})

test('same-journal verification uses the real vault without installing the selected version', async t => {
  // Installation now reads back the saved encrypted rows before returning.
  // Any verification access after the initial installation still fails.
  const rows = new Map([['vault', new Map()], ['photos', new Map()]])
  const db = {
    close() {},
    transaction() {
      const steps = []
      const pending = result => {
        const request = { result }
        steps.push(() => request.onsuccess?.())
        return request
      }
      const transaction = {
        objectStore(name) {
          const store = rows.get(name)
          return {
            get: key => pending(structuredClone(store.get(key))),
            getAll: () => pending(structuredClone([...store.values()])),
            count: () => pending(store.size),
            add: row => store.set(row.key, structuredClone(row)),
            put: (row, key) => store.set(key, structuredClone(row)),
          }
        },
      }
      queueMicrotask(() => {
        for (const step of steps) step()
        transaction.oncomplete()
      })
      return transaction
    },
  }
  globalThis.indexedDB = { open() {
    const request = { result: db }
    queueMicrotask(() => request.onsuccess())
    return request
  } }
  t.after(() => { delete globalThis.indexedDB })
  const vault = await restore(editedBackup, 'Fictional rehearsal only')
  db.transaction = () => assert.fail('Verification touched IndexedDB')
  const initial = vault.journal
  const revision = vault.revision
  const summary = await verifyBackup(vault, initialBackup)
  assert.equal(summary.photos, 1)
  assert.equal(summary.sessions, 1)
  assert.ok(!JSON.stringify(summary).includes(initial.sessions[0].id))
  await assert.rejects(verifyBackup(vault, initialBackup.slice(0, -1)))
  await assert.rejects(verifyBackup(vault, new Blob([initialBackup, 'extra'])))
  assert.equal(vault.journal, initial)
  assert.equal(vault.revision, revision)
  vault.close()
})

test('deletion rechecks the reviewed version inside the writer, preserves settings and separates scope', async () => {
  const journal = fixture()
  const store = writer(null, journal, () => true)
  const ctx = { ...store, signal: new AbortController().signal, vault: {}, assertCurrent: async () => {} }
  assert.deepEqual(inventory(journal), {
    sessions: 2, photos: 5, draft: true, earlier: 1, reviews: 1, previews: 1, bytes: 55, inDrive: 0,
  })
  await assert.rejects(deleteReviewed({ ...ctx, demo: true }, journal, 'entries'))
  await assert.rejects(deleteReviewed(ctx, journal, 'unknown'))
  await assert.rejects(deleteReviewed({ ...ctx, signal: AbortSignal.abort() }, journal, 'entries'))
  const concurrent = store.update(next => { next.sessions[0].notes = 'Updated' })
  await assert.rejects(deleteReviewed(ctx, journal, 'entries'), { code: 'VIEW_STALE' })
  await concurrent
  assert.equal(store.get().sessions[0].notes, 'Updated')
  await deleteReviewed(ctx, store.get(), 'reviews')
  assert.equal(store.get().reports.length, 0)
  assert.ok(store.get().draft)
  assert.equal(store.get().sessions.length, 2)
  await deleteReviewed(ctx, store.get(), 'entries')
  validate(store.get())
  assert.equal(store.get().sessions.length, 0)
  assert.equal(store.get().draft, null)
  assert.equal(store.get().prefs.baseline, null)
  assert.deepEqual(store.get().prefs.custom, journal.prefs.custom)
})

test('paired exports identify what changed even when a topic name suggests the opposite', async () => {
  const journal = fixture()
  const report = journal.reports[0]
  const directions = [
    ['07', 'setback of the visible frontal edge'],
    ['09', 'difference between the two sides'],
    ['15', 'lightness of the visible color'],
  ]
  report.photoIds = journal.sessions.map(session => session.photos.front.id)
  report.findings = directions.map(([metric]) => ({
    metric, view: 'front', photoIds: report.photoIds, value: 4, uncertainty: 'low',
    comparability: 'matched', issues: [],
  }))
  report.findings.push({
    metric: '09', view: 'front', photoIds: [report.photoIds[0]], value: 0, uncertainty: 'low',
    comparability: 'single', issues: [],
  })
  validate(journal)
  const { records } = JSON.parse(await readableFile(journal, 'json').text())
  const findings = records.filter(row => row.type === 'finding')
  const [header, ...lines] = (await readableFile(journal, 'csv').text()).trimEnd().split('\r\n')
  const columns = header.split(',')
  // These fixture findings have no quoted punctuation or embedded line breaks.
  const csv = lines.filter(line => line.startsWith('"finding",')).map(line => line.slice(1, -1).split('","'))
  for (const [index, [metric, direction]] of directions.entries()) {
    assert.equal(findings[index].metric, metric)
    assert.equal(findings[index].label, 'More')
    assert.equal(findings[index].direction, direction)
    assert.equal(csv[index][columns.indexOf('metric')], metric)
    assert.equal(csv[index][columns.indexOf('direction')], direction)
  }
  assert.equal(findings.at(-1).direction, undefined)
  assert.equal(csv.at(-1)[columns.indexOf('direction')], '')
  assert.ok(records.filter(row => row.type === 'observation').every(row => !('direction' in row)))
})

test('manual grid and ruler readings link to exact current photos in both formats without claiming missing evidence', async () => {
  const journal = fixture()
  const [first] = journal.sessions
  first.photos.top = photo()
  first.observations[1].measure = { span: 0, reference: 2 }
  first.observations.push(
    { metric: '02', view: 'top', value: 0, measure: { points: [] } },
    { metric: '01', view: 'crown', value: 1 }, // Earlier photo only.
    { metric: '01', view: 'front', value: 2 }, // Unsupported angle in an older entry.
  )
  first.history.push({ photo: photo(), view: 'crown', date: first.date, condition: 'wet' })
  journal.sessions[1].observations.push({ metric: '07', view: 'front', value: 2 })
  validate(journal)
  const { records } = JSON.parse(await readableFile(journal, 'json').text())
  const observations = records.filter(row => row.type === 'observation')
  const [header, ...lines] = (await readableFile(journal, 'csv').text()).trimEnd().split('\r\n')
  const column = header.split(',').indexOf('photoIds')
  const csv = lines.filter(line => line.startsWith('"observation",')).map(line => line.slice(1, -1).split('","'))
  for (const [i, row] of observations.entries()) {
    if (row.metric === '32' || row.metric === '01') {
      assert.equal(row.photoIds, undefined)
      assert.equal(csv[i][column], '')
      continue
    }
    const session = journal.sessions.find(item => item.id === row.sessionId)
    assert.equal(row.percent, session === first ? 0 : undefined)
    assert.deepEqual(row.photoIds, [session.photos[row.view].id])
    assert.equal(csv[i][column], session.photos[row.view].id)
    assert.notEqual(csv[i][column], first.history[0].photo.id)
  }
})
