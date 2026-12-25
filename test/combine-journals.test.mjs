import assert from 'node:assert/strict'
import { test } from 'node:test'
import { combineJournals } from '../src/combine-journals.mjs'
import { emptyJournal, uid } from '../src/shared.mjs'
import { validate } from '../src/vault.mjs'

const image = byte => new Blob([Uint8Array.of(byte)], { type: 'image/jpeg' })
const photo = byte => ({ id: uid(), blob: image(byte) })
const remote = () => ({ preview: true, fileId: uid(), sourceId: uid(), sha256: '0'.repeat(64) })

function checkIn(byte) {
  return { id: uid(), date: '2026-01-18', created: Date.parse('2026-01-18T23:59:59-04:00'),
    notes: 'Winter', condition: 'dry', photos: { front: photo(byte) } }
}

function sample(byte) {
  const journal = emptyJournal()
  const item = checkIn(byte)
  const earlier = photo(byte + 1)
  item.events = [{ type: 'cut', note: 'Fictional trim' }]
  item.history = [{ photo: earlier, view: 'front', date: '2026-01-02', condition: 'wet' }]
  item.observations = [{ metric: '32', view: '', value: 0 }]
  const angle = { id: 'custom-' + uid(), label: 'Left detail' }
  journal.prefs.custom.push(angle)
  journal.prefs.views = [angle.id]
  item.photos[angle.id] = photo(byte + 2)
  item.photos[angle.id].remote = remote()
  journal.sessions.push(item)
  journal.prefs.baseline = item.id
  journal.draft = checkIn(byte + 3)
  journal.reports.push({ id: uid(), created: item.created, text: 'Fictional review', model: 'example',
    sessionIds: [item.id], photoIds: [earlier.id], findings: [{ metric: '07', view: 'front',
      value: 0, photoIds: [earlier.id], comparability: 'single', uncertainty: 'low', issues: [] }] })
  return journal
}

test('same-day journals keep separate IDs, photos, evidence and preferences across repeat merges', async () => {
  const local = sample(10), drive = sample(20)
  local.prefs.quality = 'compact'
  local.prefs.favorites = ['01', '02']
  drive.prefs.quality = 'detail'
  drive.prefs.favorites = ['02', '03']
  const originals = structuredClone([local, drive])
  const { journal, ...counts } = await combineJournals(local, drive)
  validate(journal)
  assert.deepEqual(counts, { addedSessions: 1, addedReports: 1, duplicates: 0 })
  assert.deepEqual(journal, {
    sessions: [...drive.sessions, ...local.sessions], reports: [...drive.reports, ...local.reports],
    draft: drive.draft, prefs: { ...drive.prefs, favorites: ['02', '03', '01'],
      custom: [...drive.prefs.custom, ...local.prefs.custom] },
  })
  for (const [index, byte] of [20, 10].entries()) {
    const item = journal.sessions[index]
    const angle = journal.prefs.custom[index].id
    assert.deepEqual(await item.photos.front.blob.bytes(), Uint8Array.of(byte))
    assert.deepEqual(await item.history[0].photo.blob.bytes(), Uint8Array.of(byte + 1))
    assert.deepEqual(await item.photos[angle].blob.bytes(), Uint8Array.of(byte + 2))
  }
  const again = await combineJournals(local, structuredClone(journal))
  assert.deepEqual(again, { journal, addedSessions: 0, addedReports: 0, duplicates: 2 })
  journal.sessions[1].events[0].note = 'Updated'
  journal.prefs.custom[0].label = 'Updated'
  journal.draft.notes = 'Updated'
  assert.deepEqual([local, drive], originals)
})

test('a local draft alone never moves to the Drive journal', async () => {
  const local = emptyJournal()
  local.draft = checkIn(10)
  assert.deepEqual(await combineJournals(local, emptyJournal()), {
    journal: emptyJournal(), addedSessions: 0, addedReports: 0, duplicates: 0,
  })
})

test('conflicting evidence fails the whole merge even when other records could be imported', async () => {
  for (const change of [
    j => { j.sessions[0].notes = 'A different note' },
    j => { j.sessions[0].photos.front.blob = image(99) },
    j => { j.sessions[0].history[0].photo.blob = image(99) },
    j => { j.reports[0].text = 'A different review' },
    j => { j.prefs.custom[0].label = 'Another name' },
    j => { j.reports[0].photoIds = [uid()] },
  ]) {
    const drive = sample(10), local = structuredClone(drive)
    local.sessions.push(checkIn(11))
    change(local)
    const originals = structuredClone([local, drive])
    await assert.rejects(combineJournals(local, drive), { code: 'MERGE_CONFLICT' })
    assert.deepEqual([local, drive], originals)
  }
})

test('refuses collisions with remote references, stored photos and unfinished drafts', async () => {
  const drive = sample(10)
  const front = drive.sessions[0].photos.front
  front.remote = remote()
  for (const change of [
    item => { item.photos.front.id = front.id },
    item => { item.photos.front.id = front.remote.sourceId },
    item => { item.photos.front.remote = { ...remote(), fileId: front.remote.fileId } },
    item => { item.photos.front.id = drive.draft.photos.front.id },
    item => { item.id = drive.draft.id },
  ]) {
    const local = emptyJournal()
    const item = checkIn(20)
    change(item)
    local.sessions.push(item)
    validate(local)
    await assert.rejects(combineJournals(local, drive), { code: 'MERGE_CONFLICT' })
  }
})

test('a canceled comparison cannot return a merge plan', async () => {
  const local = sample(10), drive = structuredClone(local)
  const controller = new AbortController()
  const pending = combineJournals(local, drive, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(combineJournals(local, drive, controller.signal), { name: 'AbortError' })
})
