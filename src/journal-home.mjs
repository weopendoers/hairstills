// A refreshed comparison and a round trip through review must use the same
// selection. Evidence views keep their original, restricted source IDs.
export function comparisonReturn(view) {
  return view.snapshot ? { ...view.snapshot(), revision: view.news } : view.options
}

// Keep return points only for the current photo review. Never copy a chat
// or AI handoff, a photo object, or a request into a navigation destination.
export function reviewReturns(view, destination) {
  if (!view?.page) return {}
  if (view.page === destination) return view.returns ?? {}
  if (!['compare', 'chat', 'ai'].includes(destination)) return {}
  if (['journal', 'overview'].includes(view.page) && view.snapshot) {
    return { [view.page]: view.snapshot() }
  }
  if (view.page === 'compare' && view.snapshot) {
    return { ...view.returns, compare: comparisonReturn(view) }
  }
  if (destination === 'compare' && view.returns?.compare) {
    const { compare, ...origin } = view.returns
    return origin
  }
  return {}
}

// These two display choices belong to the browser. Do not persist journal content or identifiers.
const layoutKey = 'hair-stills-display'
export function displayChoices(storage) {
  try {
    const { compact, notes } = JSON.parse(storage.getItem(layoutKey))
    return { compact: compact === true, notes: notes !== false }
  } catch {
    return { compact: false, notes: true }
  }
}

export function customizeJournal(root, ctx) {
  let storage
  if (!ctx.demo) {
    try { storage = globalThis.localStorage } catch {}
  }
  const layout = ctx.options?.display ?? displayChoices(storage)
  const compact = root.querySelector('#home-compact')
  const notes = root.querySelector('#home-notes')
  function apply() {
    root.classList?.toggle('hm-compact', compact.checked)
    root.classList?.toggle('hm-hide-notes', !notes.checked)
  }
  compact.checked = layout.compact
  notes.checked = layout.notes
  apply()
  compact.onchange = notes.onchange = () => {
    if(ctx.signal?.aborted)return
    apply()
    const choices = { compact: compact.checked, notes: notes.checked }
    // Keep view-local choices through a pin, deletion or incremental refresh,
    // including the sample and browsers with preference storage disabled.
    if (ctx.options) ctx.options.display = choices
    if (ctx.demo) return
    try {
      storage.setItem(layoutKey, JSON.stringify(choices))
    } catch {
      ctx.notify('Layout changed for this view. Browser storage is unavailable.')
    }
  }
}

export function syncBadge({ enabled, result, empty, unsaved, statusText, photoBusy, photoStatus, syncing, paused, stale }) {
  if (stale) return ['Reopen', 'Changes in another tab require reopening this journal']
  if (photoBusy) return ['Transferring', photoStatus || 'Photo transfer in progress']
  if (paused && !enabled && !['error', 'erasing'].includes(result.kind)) return ['Sync paused', 'Drive copies are unchanged']
  if (result.draft && result.kind === 'synced') return ['Local draft', 'Saved check-ins synced. Draft stays here.']
  if (empty && result.kind === 'synced' && !syncing) return ['No check-ins yet', 'Connected to Google Drive']
  const labels = {
    loading: 'Checking', error: unsaved ? 'Not backed up' : 'Sync stopped', conflict: 'Review changes', offline: 'Offline',
    reconnect: 'Reconnect', unanswered: 'No answer', draft: 'Local draft', busy: 'Syncing', waiting: 'Pending',
    synced: 'Synced', off: 'Local only', erased: result.unseen ? 'Not in Drive' : 'Deleted in Drive', erasing: 'Deleting stopped',
  }
  if (!enabled && !['error','loading','erasing'].includes(result.kind)) return [labels.off, 'Set up encrypted Drive sync']
  if (result.kind === 'synced' && syncing) return ['Checking', 'Checking for Drive changes']
  const label = labels[result.kind] || 'Check sync'
  return [label, ['error', 'reconnect', 'offline', 'unanswered', 'erased', 'erasing'].includes(result.kind) && statusText || result.text || label]
}

// Work in calendar days so a daylight saving change never moves the reminder.
// Persist only the chosen interval. The date comes from the open journal.
const intervals = [7,14,30,90]
export function nextCheckIn(latest,days){
  if(!intervals.includes(days)||!/^\d{4}-\d{2}-\d{2}$/.test(latest))return ''
  const date=new Date(latest+'T00:00:00Z')
  if(!Number.isFinite(date.valueOf())||date.toISOString().slice(0,10)!==latest)return ''
  date.setUTCDate(date.getUTCDate()+days)
  return date.getUTCFullYear()>9999?'':date.toISOString().slice(0,10)
}

export function reminderDays(ctx){
  if(ctx.demo||!ctx.vault?.storageId)return 0
  try{
    const days=Number(localStorage.getItem('hair-stills-reminder-'+ctx.vault.storageId))
    if(intervals.includes(days))return days
  }catch{}
  return 0
}

export function setReminderDays(ctx,days){
  if(ctx.demo||ctx.signal.aborted||!ctx.vault?.storageId||!(days===0||intervals.includes(days)))return false
  const key='hair-stills-reminder-'+ctx.vault.storageId
  try{
    if(days===0)localStorage.removeItem(key)
    else localStorage.setItem(key,String(days))
    return true
  }catch{return false}
}

export function journalReminder(root,ctx,latest,today){
  if(ctx.demo||!ctx.vault?.storageId)return
  const summary=root.querySelector('#reminder-summary')
  const render=()=>{
    const next=nextCheckIn(latest,reminderDays(ctx))
    summary.hidden=!next
    summary.textContent=!next?'':next<=today()?
      (ctx.get().draft?'Your check-in is due. Resume your draft when ready.':'Ready for your next check-in?'):
      'Next check-in · '+new Date(next+'T12:00:00').toLocaleDateString('en-US',{dateStyle:'medium'})
  }
  render()
  document.addEventListener('visibilitychange',render,{signal:ctx.signal})
}

// How to reopen a page after Back or Forward, with its safe selection.
// Never replay a chat handoff, a camera launch or a previous provider request.
// AI review only reopens its photo choices. The same options object keeps the
// check that those photos have not changed, and sending still needs a tap.
export function pageReturn(view){
  if(view.page==='compare')return {page:'compare',options:comparisonReturn(view)}
  if(['overview','journal','insights','settings'].includes(view.page))return {page:view.page,options:view.snapshot?.()}
  if(view.page==='capture'&&view.options?.editId)return {page:'capture',options:{editId:view.options.editId}}
  if(view.page==='ai')return {page:'ai',options:view.snapshot?.()??view.options}
  return {page:view.page}
}
