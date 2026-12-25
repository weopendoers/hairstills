import { compareSavedRecords } from './backup-import-plan.mjs'
import { cloneJournal } from './shared.mjs'
import { validate } from './vault.mjs'

function conflict(message) {
  return Object.assign(new Error(message), { code: 'MERGE_CONFLICT' })
}

// Independent journals have no shared deletion history. Only add saved records,
// and reject the entire plan if their identities or evidence disagree.
export async function combineJournals(local, drive, signal = new AbortController().signal) {
  signal.throwIfAborted()
  try {
    validate(local)
    validate(drive)
    const journal = cloneJournal(drive)
    const incoming = cloneJournal(local)
    const custom = new Map(journal.prefs.custom.map(view => [view.id, view.label]))
    for (const view of incoming.prefs.custom) {
      if (!custom.has(view.id)) journal.prefs.custom.push(view)
      else if (custom.get(view.id) !== view.label) {
        throw conflict('A custom angle has two names. Check both journals and match the angle names before merging.')
      }
    }
    if (incoming.prefs.favorites?.length) {
      journal.prefs.favorites = [...new Set([...(journal.prefs.favorites ?? []), ...incoming.prefs.favorites])]
    }

    // The destination keeps its own draft and capture settings. The source
    // draft stays in the original browser journal, outside the upload.
    const plan = await compareSavedRecords(journal, incoming, signal)
    signal.throwIfAborted()
    if (plan.conflicts.length) {
      throw conflict('Some check-ins, photos or reviews conflict. Keep both journals and review them separately.')
    }
    for (const session of plan.sessions) journal.sessions.push(session)
    for (const { report } of plan.reports) journal.reports.push(report)
    validate(journal)
    return { journal, addedSessions: plan.sessions.length, addedReports: plan.reports.length, duplicates: plan.unchanged }
  } catch (error) {
    signal.throwIfAborted()
    if (error?.code === 'MERGE_CONFLICT') throw error
    throw conflict('Could not verify all records. Keep both journals and check your backups before trying again.')
  }
}
