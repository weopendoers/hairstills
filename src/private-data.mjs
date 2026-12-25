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

function historyControls(body, data, { limit, rows, revision }, run, download) {
  const controls = node('div', '', 'row')
  const label = node('label', 'Save new exchanges ')
  const select = node('select')
  for (const count of limits) {
    const option = node('option', count ? 'Latest ' + count : 'Off')
    option.value = String(count)
    select.append(option)
  }
  select.value = String(limit)
  label.append(select)
  const apply = button('Apply', () => {
    const count = Number(select.value)
    const removed = rows.length - count
    if (removed > 0 && !confirm((count ? 'Delete the oldest ' + removed + ' saved exchanges?' : 'Stop saving and delete all saved exchanges?') +
      ' This cannot be undone. Downloaded copies will remain.')) {
      select.value = String(limit)
      apply.disabled = true
      return
    }
    return run(() => data.setHistoryLimit(count, revision), count ? 'Saving up to ' + count + ' exchanges.' : 'Chat history is off.')
  })
  apply.disabled = true
  select.onchange = () => { apply.disabled = Number(select.value) === limit }
  controls.append(label, apply)
  body.append(controls)
  if (!rows.length) return body.append(node('p', 'No saved exchanges.', 'hint'))

  const list = node('details')
  list.append(node('summary', 'Saved exchanges (' + rows.length + ')'))
  const content = node('div', '', 'stack')
  for (const { at, question, answer, id } of rows) {
    const row = node('details')
    row.append(node('summary', time(at) + ' · ' + question.slice(0, 65) + (question.length > 65 ? '…' : ''), 'hm-text'),
      node('h3', 'You'), node('p', question, 'hm-text'), node('h3', 'Assistant'), node('p', answer, 'hm-text'),
      button('Delete exchange', () => {
        if (confirm('Delete this saved exchange? This cannot be undone. Downloaded copies will remain.'))
          return run(() => data.deleteChat(id, revision), 'Exchange deleted.')
      }, 'danger'))
    content.append(row)
  }
  list.append(content)
  const transfers = node('div', '', 'row')
  transfers.append(button('Download readable JSON', () => {
    if (confirm('Download all saved questions and answers as an unencrypted file? Anyone with the file can read it. Keep it somewhere private.'))
      return run(() => data.exportHistory(revision, download), 'Download requested. Check your downloads.', { download: true })
  }), button('Clear chat history', () => {
    if (confirm('Delete all saved exchanges? This cannot be undone. Your saving choice and downloaded copies will remain.'))
      return run(() => data.clearHistory(revision), 'Chat history cleared.')
  }, 'danger'))
  body.append(list, transfers)
}

export function mountPrivateData(root, ctx) {
  const data = ctx.privateData
  const view = node('div', '', 'stack hm-settings')
  view.append(node('h1', 'Private data'))
  root.replaceChildren(view)
  if (ctx.demo || !data || data.signal.aborted || ctx.signal.aborted) {
    view.append(node('p', 'Open your own journal to manage private data.'))
    return () => view.remove()
  }
  view.append(node('p', 'Both lists start off. They stay encrypted in this browser, outside Drive sync and journal backups. Clearing browser data removes them.'))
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

  function panel(kind, title, description, read, render) {
    const section = node('section', '', 'panel stack')
    const status = node('p', '', 'hint')
    status.setAttribute('role', 'status')
    const body = node('div', '', 'stack')
    section.append(node('h2', title), node('p', description), status, body)
    view.append(section)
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
        const state = await read()
        if (signal.aborted || version !== request) return
        // A focus check should not close an exchange or reset a pending choice.
        if (displayed && state.revision === displayed.revision && state.missed === displayed.missed) return
        body.replaceChildren()
        render(body, data, state, run, download)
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
            return run(() => data.resetDamaged(kind, error.revision), 'List deleted. Saving is off.')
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
    data.events.addEventListener(kind, () => refresh(), { signal })
    window.addEventListener('focus', () => {
      // An error panel (null) can recover. Leave an initial or post-action read alone.
      if (displayed !== undefined) void refresh({ background: true })
    }, { signal })
    void refresh()
  }
  panel('activity', 'Local activity',
    'Keep up to 50 actions and their time to the minute, including Drive syncs, downloads and AI sends. Actions during startup may be skipped. No names, photos or message contents. A request can still fail after sending.',
    data.activity, activityControls)
  panel('chats', 'Chat history',
    'Choose a limit here, then check Save for each reply you want to keep. Clearing the temporary conversation leaves saved text here. Text can describe photos. Photos and temporary chats are excluded. Saved exchanges are never added to new requests automatically. The oldest exchange drops off when you reach your limit.',
    data.history, historyControls)
  return cleanup
}
