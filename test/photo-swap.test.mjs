import assert from 'node:assert/strict'
import test from 'node:test'
import { currentEvidence, currentPhotoId, isSamePhoto, reportContent, selectionSource } from '../src/compare-selection.mjs'
import { emptyJournal } from '../src/shared.mjs'

const jpeg = text => new Blob([text], { type: 'image/jpeg' })
const full = id => ({ id, blob: jpeg('full ' + id) })
// What the sync of this device does after an upload: new ID, smaller file, same source.
const smaller = (photo, id) => ({ id, blob: jpeg('small'), remote: { fileId: 'f', sha256: 'a'.repeat(64), sourceId: photo.id, preview: true } })

function journals() {
  const before = emptyJournal()
  before.sessions = [{ id: 's', date: '2026-01-08', created: 1, condition: 'dry', photos: { front: full('one') },
    history: [{ view: 'front', photo: full('old'), date: '2026-01-07', condition: 'dry' }] }]
  before.reports = [{ id: 'r', photoIds: ['one'], findings: [{ photoIds: ['one'] }] }]
  const [session] = before.sessions
  const after = { ...before, sessions: [{ ...session, photos: { front: smaller(session.photos.front, 'one-small') },
    history: [{ ...session.history[0], photo: smaller(session.history[0].photo, 'old-small') }] }],
  reports: [{ id: 'r', photoIds: ['one-small'], findings: [{ photoIds: ['one-small'] }] }] }
  return { before, after }
}

test('a smaller version made on this device is still the photo on screen', () => {
  const { before, after } = journals()
  const { sessions } = before
  assert.equal(selectionSource(before).matches(after, sessions, ['front']), true)
  assert.equal(currentPhotoId(after, sessions[0].history[0].photo), 'old-small')
  assert.equal(reportContent(before, before.reports[0]), reportContent(after, after.reports[0]))
  const options = { photoIds: ['one'], photoSources: ['one'], photoNumbers: { one: 3 } }
  assert.deepEqual(currentEvidence(after, options), { photoIds: ['one-small'], photoSources: ['one'], photoNumbers: { 'one-small': 3 } })
})

test('another photo, condition or a photo missing in Drive is a change', () => {
  const { before, after } = journals()
  const matches = change => {
    const next = { ...after, sessions: [{ ...after.sessions[0], ...change }] }
    return selectionSource(before).matches(next, before.sessions, ['front'])
  }
  assert.equal(matches({}), true)
  assert.equal(matches({ photos: { front: full('retake') } }), false)
  assert.equal(matches({ photos: { front: smaller(full('retake'), 'x') } }), false)
  assert.equal(matches({ photos: {} }), false)
  assert.equal(matches({ condition: 'wet' }), false)
  assert.equal(isSamePhoto(undefined, before.sessions[0].photos.front), false)
  assert.equal(isSamePhoto(undefined, undefined), true)
})
