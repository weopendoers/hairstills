import { driveError } from './journal-sync.mjs'
import { describe, inventory } from './privacy-center.mjs'
import { button, element } from './ui.mjs'

const reason = error => error?.code === 'REQUEST_FAILED' ? 'Google Drive did not answer. Check your connection.' : driveError(error, 'Google Drive did not answer.')
export const trashLink = 'https://drive.google.com/drive/trash'
const many = (count, one) => count + ' ' + one + (count === 1 ? '' : 's')
const row = (...items) => {
  const group = element('div', '', 'row')
  group.append(...items)
  return group
}
const hint = text => element('p', text, 'hint')
const day = at => new Date(at).toLocaleDateString('en-US', { dateStyle: 'medium' })

// Everything about deleting a whole journal: the choice, what is left after an
// interruption, and the question on a device that still has a copy.
export function mountDeleteJournal(root, ctx, signal, { backup, stepBack, only = () => {} }) {
  const status = element('p', '', 'hint hs-setting-status')
  status.setAttribute('role', 'status')
  let busy = false, shown, asked
  const panel = element('div', '', 'stack')
  root.append(panel, status)
  const info = () => ctx.sync?.read() ?? {}
  const say = text => { if (!signal.aborted) status.textContent = text }

  // Returns false if it did not finish. Then the page says what is left.
  async function run(mode, options) {
    if (busy || signal.aborted) return
    busy = panel.inert = true
    say(mode === 'drive' || mode === 'account' ? 'Deleting in Google Drive. Keep this page open…' : 'Deleting on this device…')
    let failed
    try {
      const left = await ctx.eraseJournal(mode, say, options)
      if (left) failed = () => refused(left, mode, options)
    } catch (error) {
      failed = () => stopped(error)
    }
    busy = panel.inert = false
    if (signal.aborted || !failed) return
    failed()
    status.tabIndex = -1
    status.focus()
  }
  const later = () => button('Delete here now, finish in Drive later', () => run('later'), 'danger')
  function connect() {
    return button('Connect Google Drive', () => ctx.go('sync'), 'primary')
  }

  function refused({ refusedPhotos: photos, refusedVersions: versions }, mode, options) {
    shown = 'refused'
    only(true)
    const names = [photos && many(photos, 'photo'), versions && many(versions, 'saved journal version')].filter(Boolean).join(' and ')
    panel.replaceChildren(element('strong', 'Not everything could be deleted'),
      element('p', 'Google did not let Hair Stills move ' + names + ' to Trash. Everything else is in Trash. This device still has your journal' + (mode === 'account' ? ', and Hair Stills still has access.' : '.')),
      hint('You can delete the rest yourself in Google Drive, in the folder OpenDoers / Hair Stills.'),
      row(button('Try again', () => run(mode, options), 'primary'),
        mode === 'account' ? button('Finish without these files', () => run(mode, { ...options, leave: true }), 'danger') : later()))
    say('')
  }
  function stopped(error) {
    if (error?.code === 'EDITED') {
      render(true)
      return say('Nothing was deleted on this device, because the journal changed meanwhile. Google Drive is done. Check your journal, then choose again.')
    }
    if (error?.code === 'JOURNALS') {
      ask('account')
      return say('Another journal was just saved in this Google account. Check the list, then confirm again.')
    }
    if (error?.code === 'STOPPED') {
      render(true)
      return say('Deleting stopped, because you chose to keep the journal in another tab.')
    }
    if (['CONFLICT', 'VIEW_STALE'].includes(error?.code)) {
      render(true)
      return say('Nothing was deleted on this device, because the journal changed. Reopen it and check it first.')
    }
    render(true)
    say(info().erasing ? 'Deleting stopped. ' + reason(error) + ' What is already in Trash stays there.' :
      driveError(error, 'Could not delete. Check browser storage and try again.'))
  }

  // It began here and was interrupted.
  function unfinished() {
    const whole = info().erasingAccount
    const connected = Boolean(ctx.drive?.connection) && ctx.drive.connection.accountId === info().accountId
    panel.replaceChildren(element('strong', whole ? 'Deleting your account is not finished' : 'Deleting this journal is not finished'),
      element('p', 'Some of it can already be in Google Drive Trash. This device still has all your check-ins.'),
      ...whole ? [hint('Other journals of this account that already moved to Trash stay there if you keep this one.')] : [],
      ...connected ? [] : [hint('Connect Google Drive to go on.')],
      row(connected ? button(whole ? 'Finish deleting…' : 'Finish deleting', () => whole ? ask('account') : run('drive'), 'danger') : connect(),
        button('Keep my journal', async () => {
          await ctx.sync.stopErasing()
          if (signal.aborted) return
          render(true)
          say(info().enabled ? 'Kept. The next sync puts your journal back in Google Drive.' :
            'Kept on this device. Part of it can be in Google Drive Trash. Turn on Drive sync to save it there again.')
        }), ...whole ? [] : [later()]))
  }

  // Deleted on another device, or kept here after all.
  function erased({ erased: { at, unseen }, apart, unsaved, accountId }) {
    const counts = inventory(ctx.get())
    const parts = unseen && !apart ? [element('strong', 'Google Drive no longer shows this journal'),
      element('p', 'After you signed in again, Hair Stills found nothing of it there. It can be deleted, or Google no longer shows it to Hair Stills. This device still has a copy: ' + describe(counts) + '.')] :
      [element('strong', apart ? 'This journal is only in this browser' : 'This journal was deleted from Google Drive'),
      element('p', apart ? unseen ? 'Google Drive no longer showed it. You kept this copy.' : 'It was deleted from Google Drive' + (at ? ' on ' + day(at) : '') + '. You kept this copy.' :
        'It was deleted there' + (at ? ' on ' + day(at) : '') + '. This device still has a copy: ' + describe(counts) + '.')]
    if (!apart) {
      if (unsaved || counts.draft) parts.push(element('p', 'Your newest changes are only on this device.'))
      parts.push(hint('Nothing happens here until you choose. Other devices ask on their own.'))
    }
    const keep = without => button(without ? 'Keep it without them' : 'Keep it in this browser only', async () => {
      if (busy) return
      busy = panel.inert = true
      say('Keeping your journal…')
      let failure
      const result = await ctx.sync.keepHere(say, without).catch(error => { failure = error })
      busy = panel.inert = false
      if (signal.aborted) return
      render(true)
      if (!failure) return say('Kept. This journal is only in this browser now. Save a backup.' +
        (result.left ? ' ' + (result.left === 1 ? '1 full photo was' : result.left + ' full photos were') + ' no longer in Google Drive.' : ''))
      say(driveError(failure, 'Could not get your full photos from Google Drive.'))
      if (!without) panel.append(hint('Some full photos are only in Google Drive Trash. You can connect or try again, or go on without them.'),
        row(...ctx.drive?.connection ? [] : [connect()], keep(true)))
    }, without ? '' : 'primary')
    const remove = button(apart ? 'Delete it here…' : 'Delete it here too…', () => ask(), 'danger')
    const again = button('Save it in Google Drive again', async () => {
      if (busy) return
      busy = panel.inert = true
      const failure = await ctx.sync.configure(true).then(() => null, error => error)
      busy = panel.inert = false
      if (signal.aborted) return
      render(true)
      say(failure ? driveError(failure, 'Could not turn on Drive sync.') : 'Sync saves this journal in Google Drive again.')
    })
    if (apart) parts.push(hint('To save it in Google Drive again, turn on Drive sync.'),
      row(remove, button('Save a backup', backup), ...accountId ? [button('Open Drive sync', () => ctx.go('sync'), 'quiet')] : []))
    else parts.push(row(keep(false), ...unseen && ctx.drive?.connection ? [again] : [], remove))
    panel.replaceChildren(...parts)
  }

  const google = () => info().accountId ?? ctx.drive?.connection?.accountId
  function start() {
    const everything = button('Delete account and all data…', () => ask('account'), 'danger')
    if (!google()) return panel.replaceChildren(element('p', 'You have no online account with Hair Stills. This deletes this journal and everything that belongs to it from this browser. Other journals here stay.'), row(everything))
    panel.replaceChildren(element('p', 'Delete it only on this device, or here and in Google Drive.'),
      row(button('Delete this journal…', () => ask(), 'danger')),
      element('p', 'Or delete all your Hair Stills journals and end its access to your Google account.'), row(everything))
  }

  // The one confirmation for all of it.
  function ask(wish = '') {
    const { accountId = google(), erased, erasing, unsynced, saved, returning } = info()
    // Drive can be half empty. Only finishing or keeping makes sense then.
    if (erasing) wish = 'account'
    const linked = Boolean(accountId), drive = linked && !erased, complete = drive && saved && !returning
    const connection = ctx.drive?.connection?.accountId === accountId ? ctx.drive.connection : null
    const counts = inventory(ctx.get())
    shown = 'ask'
    only(true)
    say('')
    let mode = linked ? wish || (drive ? '' : 'here') : 'here', plan, failedPlan = false
    asked = { connection: ctx.drive?.connection ?? null, mode: () => mode }
    const box = element('div', '', 'stack hs-setting-confirm')
    const cancel = button('Cancel', () => {
      stepBack()
      render(true)
      panel.querySelector('button')?.focus()
    })
    const details = element('div', '', 'stack')
    const word = element('input')
    word.type = 'text'
    word.autocomplete = 'off'
    word.autocapitalize = 'none'
    word.spellcheck = false
    const typed = element('label', 'Type delete to confirm', 'stack')
    typed.append(word)
    const accept = button('Delete', () => { if (!accept.disabled) void run(mode, mode === 'account' ? { plan } : { alone: !linked }) }, 'danger')
    function update() {
      const all = mode === 'account'
      accept.disabled = !mode || all && !plan || word.value.trim().toLowerCase() !== 'delete'
      accept.textContent = all || !linked ? 'Delete account and all data' : mode === 'drive' ? 'Delete here and in Google Drive' : mode === 'later' ? 'Delete here now' : 'Delete on this device'
      typed.hidden = !mode || all && !plan
      shared.hidden = all || !shared.textContent
      const lines = []
      if (mode === 'here') {
        lines.push(erased ? 'Your other devices keep their copy.' : !complete ? (drive ? 'Google Drive does not have a complete copy. ' : '') + 'There is no other copy unless you have a backup or another device with this journal.' :
          'Google Drive and your other devices keep it. You can open it here again with your Google account and your password.')
        if (complete && (unsynced || counts.draft)) lines.push('Your newest changes are not in Google Drive yet. They would be lost.')
      }
      if (mode === 'drive') lines.push('The journal and its photos go to Google Drive Trash. Google keeps them there for up to 30 days, or until you empty the Trash. You cannot undo this in Hair Stills.',
        'Your other devices keep their copy until you decide on each of them.')
      if (mode === 'later') lines.push('Your journal stays in Google Drive for now, and your other devices still use it. To finish, open Hair Stills in this browser and continue with the same Google account.')
      if (all) lines.push(...accountLines())
      if (['drive', 'account'].includes(mode) && (unsynced || counts.draft || erased || !saved)) lines.push('The newest changes of this journal are only on this device. They will not be in Google Drive Trash.')
      lines.push('Saved chats, your AI key, drafts, device unlock and saved Drive access ' + (all ? 'of these journals' : 'of this journal') + ' are deleted here too. Downloaded backups and exported files stay.')
      details.replaceChildren(...lines.map(text => typeof text === 'string' ? element('p', text) : text))
    }
    // What else goes with the account. Nothing is confirmed before it is known.
    function accountLines() {
      if (!connection) return [ctx.drive?.connection ? 'A different Google account is connected. Connect the one this journal uses.' : 'Connect Google Drive first. Nothing can be deleted there without it.']
      if (failedPlan) return ['Could not check which journals are in this Google account.', row(button('Try again', look))]
      if (!plan) return ['Checking which journals are in this Google account…']
      const parts = ['This deletes every Hair Stills journal and photo of ' + connection.email + ' and ends the app’s access to that account. Your Google account itself stays.']
      const here = new Map(plan.local.map(item => [item.id, item]))
      const there = plan.drive
      const others = [...there, ...plan.local.filter(({ id }) => !there.some(item => item.id === id))]
      if (others.length) {
        const list = element('ul')
        for (const { id, at } of others) {
          const local = here.get(id)
          list.append(element('li', (there.some(item => item.id === id) ? (at ? 'Last saved in Google Drive on ' + day(at) : 'In Google Drive, partly damaged') + (local ? ', also in this browser' : '') : 'Only in this browser') +
            (local?.unsaved ? '. It has changes that are only here.' : '')))
        }
        parts.push(element('strong', (others.length === 1 ? '1 other journal is' : others.length + ' other journals are') + ' deleted too'), list,
          'Hair Stills cannot show what is in ' + (others.length === 1 ? 'it' : 'them') + ', because each journal is locked with its password. Open ' + (others.length === 1 ? 'it' : 'one') + ' first if you want to check it or save a backup.' + (plan.local.length ? ' Unfinished drafts go too.' : ''))
      } else parts.push('There is no other journal in this account.')
      if (plan.staying) parts.push('Journals that are only in this browser stay.')
      if (plan.damaged) parts.push(many(plan.damaged, 'damaged file') + ' in the folder OpenDoers / Hair Stills cannot be matched to a journal and ' + (plan.damaged === 1 ? 'stays.' : 'stay.'))
      parts.push('The files go to Google Drive Trash. Google keeps them there for up to 30 days, or until you empty the Trash. You cannot undo this in Hair Stills.',
        'Your other devices keep their copy, but lose access to Google Drive. After you sign in there again, they ask what to do with it. The small file “Hair Stills journal deleted” in My Drive tells them, so leave it there until then.')
      return parts
    }
    async function look() {
      failedPlan = false
      update()
      try { plan = await ctx.accountPlan() }
      catch { failedPlan = true }
      if (!signal.aborted && box.isConnected) update()
    }
    const choices = element('div', '', 'stack')
    choices.setAttribute('role', 'radiogroup')
    choices.setAttribute('aria-label', 'Where to delete')
    function choice(value, title, text) {
      const label = element('label', '', 'hs-delete-choice')
      const input = element('input')
      input.type = 'radio'
      input.name = 'delete-where'
      input.checked = mode === value
      input.onchange = () => {
        mode = value
        update()
        if (mode === 'account' && connection && !plan) void look()
      }
      const words = element('span')
      words.append(element('strong', title), element('small', text))
      label.append(input, words)
      choices.append(label)
    }
    if (drive && !erasing) {
      choice('here', 'Only on this device', complete ? 'Google Drive keeps the journal.' : 'What is in Google Drive stays there.')
      if (connection) choice('drive', 'On this device and in Google Drive', connection.email)
      else choice('later', 'On this device now, in Google Drive later', ctx.drive?.connection ? 'A different Google account is connected.' : 'Google Drive is not connected.')
    }
    if (linked) {
      if (!drive && !erasing) choice('here', 'Only on this device', 'This copy of the journal.')
      choice('account', 'Delete account and all data', 'All journals of ' + (connection?.email ?? 'your Google account') + ', and the app’s access to it')
    }
    const shared = hint('')
    if (drive && connection) void ctx.sync.otherJournals().then(({ journals }) => {
      const count = journals.filter(item => !item.erased).length
      if (!count) return
      shared.textContent = 'Your other ' + (count === 1 ? 'journal' : 'journals') + ' in this Google account ' + (count === 1 ? 'stays' : 'stay') +
        '. If you once merged journals, they can share photos. A journal that misses one asks before it saves it again.'
      update()
    }, () => {
      shared.textContent = 'If you once merged journals, another one can share photos with this one. It asks before it saves them again.'
      update()
    })
    box.append(element('strong', linked ? wish ? 'Delete account and all data?' : 'Delete this journal?' : 'Delete account and all data?'), element('p', (linked && wish ? 'This journal: ' : '') + describe(counts)), choices,
      ...linked && !connection ? [row(connect())] : [], details, shared, row(button('Save a backup first', backup, 'quiet')), typed, row(cancel, accept))
    word.oninput = update
    word.onkeydown = event => {
      if (event.key === 'Enter' && !accept.disabled) accept.click()
    }
    box.onkeydown = event => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      event.preventDefault()
      cancel.click()
    }
    update()
    panel.replaceChildren(box)
    stepBack(() => cancel.click())
    if (mode === 'account' && connection) void look()
    cancel.focus()
  }

  function render(force) {
    if (busy || signal.aborted) return
    const state = info()
    const kind = state.erasing ? 'unfinished:' + Boolean(ctx.drive?.connection) : state.erased ? 'erased:' + state.apart + state.unsaved + state.erased.unseen + Boolean(ctx.drive?.connection) : 'start:' + Boolean(google())
    // An open question stays open while sync reports its progress.
    // The question names the account, so it starts over when the connection changes.
    if (!force && shown === 'ask' && asked && asked.connection !== (ctx.drive?.connection ?? null)) return ask(asked.mode())
    if (!force && (shown === kind || ['ask', 'refused'].includes(shown))) return
    shown = kind
    only(Boolean(state.erasing || state.erased && !state.apart))
    if (state.erasing) unfinished()
    else if (state.erased) erased(state)
    else start()
  }
  if (ctx.sync) ctx.sync.subscribe(() => render(), signal)
  else render()
}

// What a finished deletion leaves behind, in plain words.
export function deletedText(mode, done, { linked, partly, passkey } = {}) {
  const parts = []
  if (mode === 'drive') {
    parts.push('This journal is no longer on this device. Its check-ins and photos are in Google Drive Trash. Google keeps them there for up to 30 days. To remove them now, delete them in the Trash.')
    parts.push('The folders OpenDoers / Hair Stills stay, because Hair Stills cannot see what else is in them.' +
      (done.others ? ' ' + many(done.others, 'photo') + ' there ' + (done.others === 1 ? 'does' : 'do') + ' not belong to this journal, or can no longer be matched to it, and ' + (done.others === 1 ? 'stays' : 'stay') + ' too.' : ''))
    parts.push('A device that still has a copy asks what to do with it. Update Hair Stills there first. The small file “Hair Stills journal deleted” in My Drive tells those devices, so leave it there until each has asked.')
  } else if (mode === 'later') parts.push('This journal is no longer on this device. ' + (partly ? 'Some of it can still be' : 'It is still') + ' in Google Drive. To finish, continue with the same Google account in this browser.')
  else parts.push('This journal is no longer on this device.' + (linked ? ' It is still in Google Drive. Continue with Google Drive to open it again.' : ''))
  if (passkey) parts.push('Your passkey for Hair Stills can still be in your password manager. You can delete it there.')
  return parts
}

// After sign-in: the rest of a journal that was deleted here without Drive.
export async function mountLeftover(root, { api, item, email, erase, done, signal }) {
  const heading = element('h1', 'Finish deleting your journal')
  const text = element('p', 'Checking Google Drive…')
  const status = element('p', '', 'hint')
  status.setAttribute('role', 'status')
  const actions = row()
  const account = element('p')
  account.append(element('strong', email))
  root.append(heading, account, text, status, actions)
  let files
  try { files = await api.journalFiles(item.journalId) }
  catch (error) {
    if (signal.aborted) return
    text.textContent = driveError(error, 'Could not check Google Drive.')
    actions.append(button('Go on without it', () => done(false)))
    return
  }
  if (signal.aborted) return
  const last = Math.max(0, ...files.versions.map(file => Date.parse(file.createdTime) || 0))
  text.textContent = 'You deleted a journal on this device on ' + day(item.at) + '. ' +
    (last ? 'It is still in this Google Drive and was last saved there on ' + day(last) : 'Its last files can still be in this Google Drive') + '.' + (last > item.at ? ' Another device still uses it.' : '')
  const remove = button('Delete it in Google Drive', async () => {
    remove.disabled = keep.disabled = true
    try {
      const result = await erase(line => { status.textContent = line })
      if (signal.aborted) return
      const left = result.refusedPhotos + result.refusedVersions
      text.textContent = left ? 'Google did not let Hair Stills move ' + many(left, 'file') + ' to Trash. You can delete the rest yourself in Google Drive, in the folder OpenDoers / Hair Stills.' :
        deletedText('drive', result)[0].replace('This journal is no longer on this device. Its', 'Its')
      if (!left && result.others) text.textContent += ' ' + many(result.others, 'photo') + ' there could not be matched to this journal and ' + (result.others === 1 ? 'stays.' : 'stay.')
      status.textContent = ''
      const link = element('a', 'Open Google Drive Trash')
      link.href = trashLink
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      actions.replaceChildren(button('Continue', () => done(!left), 'primary'), link)
    } catch (error) {
      if (signal.aborted) return
      status.textContent = reason(error) + ' What is already in Trash stays there.'
      remove.disabled = keep.disabled = false
      remove.textContent = 'Try again'
    }
  }, 'danger')
  const keep = button('Keep it in Google Drive', () => done(true))
  actions.append(remove, keep)
}
