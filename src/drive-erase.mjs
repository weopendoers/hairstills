import { driveIds, fullId } from './photo-copies.mjs'
import { pictures } from './linked-photos.mjs'

const parallel = 4
const rounds = 5

// One line per photo that says which JPEGs in Drive belong to it.
export function photoKeys(journal) {
  const keys = new Set()
  const sessions = [...journal?.sessions ?? [], ...journal?.draft ? [journal.draft] : []]
  for (const { session, photo } of pictures({ sessions })) for (const id of driveIds(photo)) keys.add(id + ' ' + session.id)
  return keys
}
export const fileKey = ({ photoId, sessionId }) => fullId(photoId) + ' ' + sessionId

async function each(items, action) {
  const waiting = [...items]
  await Promise.all(Array.from({ length: Math.min(parallel, waiting.length) }, async () => {
    while (waiting.length) await action(waiting.shift())
  }))
}

// Moves files to Drive Trash. Google can refuse a single one of them.
export async function trashFiles(api, files, guard, report = () => {}) {
  const refused = []
  let count = 0
  await each(files, async file => {
    if (!await api.trashFile(file, guard)) refused.push(file)
    report(++count)
  })
  return refused
}

// The other journals of this app in the same Google account, with the time each
// was last saved. damaged counts files that name no journal.
export async function accountJournals(api, journalId) {
  const { files, incomplete } = await api.discoverJournals();
  const erased = new Set((await api.listErased()).map(item => item.journalId));
  const found = new Map([...incomplete].filter(id => id).map(id => [id, null]));
  for (const { journalId: id, created } of files) found.set(id, Math.max(found.get(id) ?? 0, created ?? 0));
  found.delete(journalId);
  return { journals: [...found].map(([id, at]) => ({ id, at, erased: erased.has(id) })), damaged: incomplete.has(null) ? 1 : 0 };
}

// Moves all journals of this app in one Google account to Trash. Each gets its
// own note first. Pictures do not name their journal, so they go together with
// the last one. confirmed names the journals the person was told about.
export async function eraseAccount({ api, journalId, confirmed, report = () => {}, ...options }) {
  const others = async () => {
    const { journals, damaged } = await accountJournals(api, journalId);
    if (journals.some(({ id, erased }) => !erased && !confirmed.includes(id))) {
      throw Object.assign(Error('Another journal appeared.'), { code: 'JOURNALS' });
    }
    return { journals, damaged };
  };
  // Also journals without a file in Drive. Another device can still have them.
  const found = [...new Set([...confirmed, ...(await others()).journals.map(({ id }) => id)])];
  for (const [index, id] of found.entries()) {
    report('Moving your other journals to Drive Trash · ' + (index + 1) + ' of ' + found.length);
    await eraseInDrive({ api, journalId: id, keys: [], guard: options.guard });
  }
  const own = await eraseInDrive({ api, journalId, report, all: true, ...options });
  // Look again, because access ends after this and nothing can be finished then.
  report('Checking Google Drive…');
  const { journals, damaged } = await others();
  let left = 0;
  for (const { id } of journals) left += (await eraseInDrive({ api, journalId: id, keys: [], guard: options.guard })).refusedVersions;
  return { ...own, damaged, journals: found.length, refusedPhotos: (await api.photoFiles()).length, refusedVersions: own.refusedVersions + left };
}

// Moves everything of one journal in Drive to Trash. First comes the note that
// other devices read before they write. Then a file goes only if its mark names
// this journal, or if this journal knows the photo by its ID. Nothing goes by
// its name, and folders stay, because this app cannot see what else is in them.
// It can run again at any time and goes on with what is left.
// openIndex reads the photo list of a saved version, if there is a key for it.
export async function eraseInDrive({ api, journalId, keys, guard, note = true, openIndex, all = false, report = () => {} }) {
  if (note) {
    report('Telling your other devices…')
    await api.noteErased(journalId, guard)
  }
  const known = new Set(keys), read = new Set(), done = new Set(), refused = new Map()
  let photos = 0, unread = 0, others = 0
  const isKnown = file => all || known.has(fileKey(file)) || known.has(file.id)
  for (let round = 0; round < rounds; round++) {
    await guard()
    report('Looking for the files of this journal…')
    const { versions, notes } = await api.journalFiles(journalId)
    const jpegs = await api.photoFiles()
    // Older versions name photos that are no longer in the journal.
    const indexes = versions.filter(({ id }) => !read.has(id)).map(file => [file, api.versionRecord(file)])
      .sort(([, a], [, b]) => (b?.created ?? 0) - (a?.created ?? 0))
    for (const [file, record] of indexes) {
      if (!openIndex || jpegs.every(isKnown)) break
      read.add(file.id)
      if (!record?.linked) continue
      try { for (const { fileId, photoId, sessionId } of await openIndex(record)) known.add(fileId).add(fileKey({ photoId, sessionId })) }
      catch (error) {
        // Saved with another password, or damaged. It goes to Trash unread.
        if (error?.name !== 'OperationError' && !['AUTH', 'CORRUPT', 'DIFFERENT_JOURNAL', 'INVALID_BACKUP', 'JOURNAL_REMOTE'].includes(error?.code)) throw error
        unread++
      }
    }
    const open = file => !done.has(file.id) && !refused.has(file.id)
    const mine = jpegs.filter(isKnown).filter(open)
    others = jpegs.length - jpegs.filter(isKnown).length
    // The newest version names the photos, so it goes last.
    const rest = [...notes, ...versions.toSorted((a, b) => Date.parse(a.createdTime) - Date.parse(b.createdTime))].filter(open)
    if (!mine.length && !rest.length) break
    for (const file of await trashFiles(api, mine, guard, count => report('Moving photos to Drive Trash · ' + count + ' of ' + mine.length))) refused.set(file.id, 'photo')
    for (const file of mine) if (!refused.has(file.id)) { done.add(file.id); photos++ }
    for (const file of rest) {
      report('Moving the saved journal to Drive Trash…')
      if (await api.trashFile(file, guard)) done.add(file.id)
      else refused.set(file.id, 'journal')
    }
  }
  await api.forgetLatest(journalId, guard)
  const left = kind => [...refused.values()].filter(item => item === kind).length
  return { photos, refusedPhotos: left('photo'), refusedVersions: left('journal'), others, unread }
}
