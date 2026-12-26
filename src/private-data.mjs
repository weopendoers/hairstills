import { actions, limits } from './private-data-store.mjs'
export { createPrivateData } from './private-data-store.mjs'

function node(tag, text, className) {
  const element = document.createElement(tag)
  if (text) element.textContent = text
  if (className) element.className = className
  return element
}

function button(label, click, className) {
  const control = node('button', label, className)
  control.type = 'button'
  control.onclick = click
  return control
}

function time(at) {
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function activityControls(body, data, { enabled, rows, revision, missed }, run) {
  const controls = node('div', '', 'row')
  controls.append(button(enabled ? 'Stop recording' : 'Keep an activity log', () =>
    run(() => data.setActivity(!enabled, revision), enabled ? 'Recording stopped. Earlier entries stay here.' : 'Recording new activity.')))
  if (rows.length) controls.append(button('Clear activity', () => {
    if (confirm('Delete all activity in this browser? This cannot be undone. Your recording choice will stay the same.'))
      return run(() => data.clearActivity(revision), 'Activity cleared.')
  }, 'danger'))
  body.append(node('p', enabled ? 'Recording is on.' : 'Recording is off.'), controls)
  if (missed) body.append(node('p', 'Some activity could not be saved. Check browser storage.', 'problem'))
  if (!rows.length) return body.append(node('p', 'No recorded activity.', 'hint'))
  const list = node('details')
  list.append(node('summary', 'Recent activity (' + rows.length + ')'))
  for (const row of rows) list.append(node('p', actions[row.action] + ' · ' + time(row.at)))
  body.append(list)
}

const saved = count => count + (count === 1 ? ' saved chat' : ' saved chats')

function historyControls(body, data, { limit, temporary, rows, revision }, run, { download, open, shown }) {
  if (rows.length) {
    const list = node('ul', '', 'chat-saved')
    for (const { id, at, turns, older } of rows) {
      const title = turns[0].question
      const row = node('li')
      const choose = button('', () => open(id), 'quiet chat-open')
      choose.append(node('span', title.length > 90 ? title.slice(0, 90) + '…' : title),
        node('small', time(at) + ' · ' + turns.length + (turns.length === 1 ? ' question' : ' questions') +
          (older ? ' · saved by an earlier version' : '')))
      const menu = node('details', '', 'chat-row-menu')
      const summary = node('summary', 'More')
      summary.setAttribute('aria-label', 'More for ' + title.slice(0, 60))
      const actions = node('div', '', 'row')
      actions.append(button('Download', () => {
        if (confirm('Download this chat as an unencrypted file? Anyone with the file can read it.'))
          return run(() => data.exportHistory(revision, download, id), 'Download requested. Check your downloads.', { download: true })
      }), button('Delete', () => {
        if (confirm('Delete this saved chat? This cannot be undone. Downloaded copies will remain.'))
          return run(() => data.deleteChat(id, revision), 'Chat deleted.')
      }, 'danger'))
      menu.append(summary, actions)
      row.append(choose, menu)
      list.append(row)
    }
    body.append(list)
  } else body.append(node('p', limit ? 'No saved chats yet.' : 'No saved chats. Saving is off. To keep a chat, turn off Temporary chat.', 'hint'))

  // Rarely needed, so the list comes first. Stays open while its choices apply.
  const options = node('details', '', 'chat-options')
  options.open = shown.options
  options.ontoggle = () => { shown.options = options.open }
  const more = node('div', '', 'stack')
  options.append(node('summary', 'Options'), more)
  body.append(options)
  const controls = node('div', '', 'row')
  if (limit) more.append(node('p', temporary ? 'New chats start temporary, because you last turned Temporary chat on.' : 'New chats are saved, unless you turn Temporary chat on.', 'hint'))
  const label = node('label', 'Saved chats ', 'chat-limit')
  const select = node('select')
  for (const count of limits) {
    const option = node('option', count ? 'Keep the latest ' + count : 'Off')
    option.value = String(count)
    select.append(option)
  }
  select.value = String(limit)
  label.append(select)
  const apply = button('Apply', () => {
    const count = Number(select.value)
    const removed = count ? rows.filter(row => !row.older).length - count : rows.length
    if (removed > 0 && !confirm((count ? 'Delete the ' + removed + ' oldest saved chats?' : 'Stop saving and delete ' + saved(rows.length) + '?') +
      ' This cannot be undone. Downloaded copies will remain.')) {
      select.value = String(limit)
      apply.disabled = true
      return
    }
    return run(() => data.setHistoryLimit(count, revision), count ? 'Saving new chats. Keeping the latest ' + count + '.' : 'Saving is off.')
  })
  apply.disabled = true
  select.onchange = () => { apply.disabled = Number(select.value) === limit }
  controls.append(label, apply)
  more.append(controls)
  const facts = node('p', 'Only text is saved, never photos. It is encrypted in this browser and left out of Drive sync and journal backups. Clearing browser data removes it. The oldest chat drops off when you reach your limit.', 'hint')
  if (!rows.length) return more.append(facts)
  const transfers = node('div', '', 'row')
  transfers.append(button('Download all chats', () => {
    if (confirm('Download all saved chats as an unencrypted file? Anyone with the file can read it. Keep it somewhere private.'))
      return run(() => data.exportHistory(revision, download), 'Download requested. Check your downloads.', { download: true })
  }), button('Delete all chats', () => {
    if (confirm('Delete ' + saved(rows.length) + '? This cannot be undone. Your saving choice and downloaded copies will remain.'))
      return run(() => data.clearHistory(revision), 'Saved chats deleted.')
  }, 'danger'))
  more.append(transfers, facts)
}

const lists = {
  activity: {
    title: 'Activity log', events: ['activity'], read: data => data.activity(), render: activityControls,
    description: 'See when this journal was unlocked here, plus Drive syncs, backups, exports and requests to OpenAI. It starts when you turn it on and cannot show anything earlier or wrong password attempts. It keeps the latest 50 with their time to the minute, and no names, photos or message text. A request can still fail after sending.',
  },
  chats: {
    title: 'Chat', events: ['conversations', 'chats'], read: data => data.history(), render: historyControls,
  },
}

export function mountPrivateData(root, ctx, kind) {
  const { title, description, events, read, render } = lists[kind]
  const data = ctx.privateData
  const view = node('div', '', 'stack')
  root.append(view)
  if (ctx.demo || !data || data.signal.aborted || ctx.signal.aborted) {
    view.append(node('p', 'This browser could not open private storage for this journal.'))
    return () => view.remove()
  }
  if (description) view.append(node('p', description),
    node('p', 'Optional. Encrypted in this browser and left out of Drive sync and journal backups. Clearing browser data removes it.', 'hint'))
  const controller = new AbortController()
  const { signal } = controller
  const urls = new Set()
  function cleanup() {
    controller.abort()
    view.replaceChildren()
    view.remove()
    for (const url of urls) URL.revokeObjectURL(url)
    urls.clear()
  }
  ctx.signal.addEventListener('abort', cleanup, { signal })
  data.signal.addEventListener('abort', cleanup, { signal })

  function download(file) {
    signal.throwIfAborted()
    const link = node('a')
    link.download = 'Hair-Stills-chat.json'
    link.href = URL.createObjectURL(file)
    urls.add(link.href)
    link.click()
    void data.record('chat-export')
    const url = link.href
    setTimeout(() => { if (urls.delete(url)) URL.revokeObjectURL(url) }, 30000)
  }

  const shown = { options: false }
  const status = node('p', '', 'hint')
  status.setAttribute('role', 'status')
  const body = node('div', '', 'stack')
  view.append(status, body)
  let version = 0, busy = false, displayed
  async function refresh({ message = '', focus = false, background = false, retry = true } = {}) {
    if (signal.aborted || busy) return
    const request = ++version
    if (!background) {
      displayed = undefined
      body.replaceChildren()
      status.hidden = false
      status.textContent = 'Checking…'
    }
    try {
      const state = await read(data)
      if (signal.aborted || version !== request) return
      // A focus check should not close an exchange or reset a pending choice.
      if (displayed && state.revision === displayed.revision && state.missed === displayed.missed) return
      body.replaceChildren()
      render(body, data, state, run, { download, open: ctx.openChat, shown })
      displayed = { revision: state.revision, missed: state.missed }
      status.textContent = message
      status.hidden = !message
    } catch (error) {
      if (signal.aborted || version !== request) return
      displayed = null
      body.replaceChildren()
      // A competing write can land during decryption. Only retry the read.
      if (error.code === 'CHANGED' && retry) return refresh({ focus, retry: false })
      status.hidden = false
      status.textContent = error.code === 'CHANGED' ? 'This list changed. Try again.' :
        'Could not read this list. Check browser storage and try again.'
      body.append(button('Try again', () => refresh({ focus: true })))
      if (error.code === 'DAMAGED') body.append(button('Delete unreadable list and turn off', () => {
        if (confirm('Delete this unreadable list and stop saving? This cannot be undone.'))
          return run(() => data.resetDamaged(error.kind ?? kind, error.revision), 'List deleted. Saving is off.')
      }, 'danger'))
    }
    if (focus && !status.hidden) {
      status.tabIndex = -1
      status.focus()
    }
  }
  async function run(work, success, { download = false } = {}) {
    if (signal.aborted || busy) return
    const finish = ctx.beginTask?.()
    busy = true
    version++
    displayed = undefined
    status.hidden = false
    status.textContent = 'Working…'
    body.replaceChildren()
    try {
      await ctx.assertCurrent?.({ finishOnNavigation: !download })
      // Confirmed changes belong to the unlock. Readable files require this view.
      if (download) signal.throwIfAborted()
      data.signal.throwIfAborted()
      await work()
    } catch (error) {
      success = error.code === 'CHANGED' ? 'This list changed. Review it and try again.' :
        'Could not finish. Check your journal and browser storage, then try again.'
    } finally {
      finish?.()
      busy = false
      await refresh({ message: success, focus: true })
      if (signal.aborted && !download && !data.signal.aborted) ctx.sessionNotice?.(title + ' · ' + success)
    }
  }
  for (const name of events) data.events.addEventListener(name, () => refresh(), { signal })
  window.addEventListener('focus', () => {
    // An error panel (null) can recover. Leave an initial or post-action read alone.
    if (displayed !== undefined) void refresh({ background: true })
  }, { signal })
  void refresh()
  return cleanup
}
