import { bindSelection } from './ai-selection.mjs'
import { button, checkbox, element, panel } from './ai-ui.mjs'
import { photoCaption, photoReview } from './ai-photos.mjs'
import { OPENAI_ENDPOINT, postOpenAI, ProviderError, usageSummary } from './ai-provider.mjs'
import { isCurrent, reviewControls, sessionFor, trackRequest } from './ai-settings.mjs'
import {
  MAX_IMAGES, MAX_OUTPUT, MAX_PRIOR, MAX_QUESTION, checkPhotos, photoChoices, prepareChat, readChat,
} from './chat-request.mjs'

// A handoff applies to one visit. Refreshing the route must not reattach photos.
const consumed = new WeakSet()
const emptyChat = () => ({ draft: '', turns: [], notice: '' })
const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')

function exchange(turn) {
  const item = element('article', '', 'chat-exchange')
  item.append(element('p', turn.question, 'chat-question'))
  if (turn.sources.length) item.append(element('p', turn.sources.join('\n'), 'hint chat-text'))
  item.append(element('h3', turn.demo ? 'Sample reply' : 'Hair Stills · OpenAI'),
    element('p', turn.answer, 'chat-text'), element('p', turn.usage, 'hint'))
  return item
}

export function mountChat(root, ctx) {
  if (ctx.signal?.aborted) return () => {}
  const session = sessionFor(ctx)
  let chat = session.chat ??= emptyChat()
  const page = element('div', '', 'stack chat-page')
  root.append(page)
  const selected = new Set()
  const previous = new Set()
  const framing = new Map()
  const settings = { model: session.model, effort: session.effort }
  let active = true
  let review
  const current = () => active && isCurrent(ctx, session) && session.chat === chat

  let incoming
  let blocked = ''
  const options = ctx.options
  if (options && !consumed.has(options) && ('sessionIds' in options || 'views' in options || 'photoIds' in options)) {
    try {
      const journal = ctx.get()
      const selection = bindSelection(journal, options)
      if (selection.photoIds.length > MAX_IMAGES)
        throw Error('This selection has ' + selection.photoIds.length + ' photos. Choose up to ' + MAX_IMAGES + ' for Chat.')
      const available = new Map(photoChoices(journal).filter(item => item.current).map(item => [item.id, item]))
      for (const id of selection.photoIds) selected.add(available.get(id))
      incoming = selection
    } catch (error) {
      blocked = error.message + ' No context added.'
    }
  }

  function resetContext() {
    if (options && (incoming || blocked)) consumed.add(options)
    incoming = undefined
    blocked = ''
    selected.clear()
    previous.clear()
    framing.clear()
  }

  function closeReview() {
    if (!review) return
    review.controller.abort()
    review.controls.dispose()
    review.copies.clear()
    review.prepared = null
    review = null
  }

  function compose(focus) {
    closeReview()
    if (!current()) {
      resetContext()
      page.replaceChildren(element('p', 'Your account changed. Reopen Chat.'))
      return
    }
    try {
      const journal = ctx.get()
      incoming?.check(journal)
      checkPhotos(journal, [...selected])
    } catch {
      resetContext()
      blocked = 'The photo selection changed. Choose your context again.'
    }
    const header = element('header', '', 'ai-heading')
    header.append(element('h1', chat.turns.length ? 'Chat' : 'What’s on your mind?'), element('p', ctx.demo
      ? 'Try a fictional reply offline. Nothing leaves this device.'
      : 'Ask about photo quality, matching angles or preparing for a visit. Replies use a set of photo tips and cannot diagnose or recommend treatment.'))
    const conversation = element('div', '', 'stack chat-thread')
    for (const turn of chat.turns) conversation.append(exchange(turn))
    conversation.hidden = !chat.turns.length

    const composer = element('section', '', 'panel ai-panel')
    const label = element('label', '', 'ai-field')
    const input = element('textarea')
    Object.assign(input, { rows: 3, value: chat.draft, maxLength: MAX_QUESTION, autocomplete: 'off', spellcheck: false,
      placeholder: 'How can I repeat a crown photo?' })
    label.append(element('span', 'Your question'), input)
    const choices = element('details', '', 'ai-details')
    const summary = element('summary')
    const chosen = element('ul', '', 'ai-list hint')
    const status = element('p', [blocked, chat.notice].filter(Boolean).join(' '), 'ai-status')
    status.setAttribute('role', 'status')
    function rejectKey() {
      if (!/sk-[a-zA-Z0-9_-]{20,}/.test(input.value)) return false
      input.value = chat.draft = ''
      status.textContent = 'A project key was removed. Enter it only in the key field.'
      update()
      return true
    }
    const next = button('Review before sending', () => {
      if (!page.contains(next) || blocked) return
      if (!current()) return compose()
      if (!input.value.trim()) { input.focus(); return }
      if (rejectKey()) return
      chat.draft = input.value
      const photos = [...selected].map((photo, index) => ({ ...photo, ref: 'p' + (index + 1) }))
      try {
        const journal = ctx.get()
        incoming?.check(journal)
        checkPhotos(journal, photos)
      } catch {
        resetContext()
        blocked = 'A photo changed. Select your context again.'
        compose('question')
        return
      }
      openReview(chat.draft, chat.turns.filter(turn => previous.has(turn)), photos)
    }, 'primary')
    const reset = button('Remove context', () => {
      resetContext()
      compose('question')
    })
    const suggestions = element('div', '', 'row chat-suggestions')
    for (const [title, prompt] of [
      ['Match angles', 'How can I match my camera angle to my last check-in?'],
      ['Check lighting', 'How can I make my lighting more consistent?'],
      ['Photograph the crown', 'How can I repeat a crown photo on my own?'],
    ]) {
      suggestions.append(button(title, () => {
        if (!current() || input.value) return
        input.value = chat.draft = prompt
        update()
        input.focus()
      }))
    }
    function update() {
      suggestions.hidden = !!(chat.turns.length || input.value || blocked)
      summary.textContent = selected.size || previous.size
        ? 'Context · ' + count(selected.size, 'photo') + ' · ' + count(previous.size, 'exchange')
        : 'Add context · No photos or earlier messages'
      reset.textContent = blocked ? 'Choose new context' : 'Remove context'
      reset.hidden = !blocked && !selected.size && !previous.size
      next.disabled = !!blocked || !input.value.trim()
    }
    input.addEventListener('input', () => {
      if (!current() || !page.contains(input) || rejectKey()) return
      chat.draft = input.value
      update()
    })
    choices.append(summary)
    function option(text, item, set, limit) {
      const field = checkbox(text, set.has(item), checked => {
        if (checked && set.size >= limit) {
          field.input.checked = false
          status.textContent = 'Choose up to ' + limit + (set === selected ? ' photos.' : ' earlier exchanges.')
          return
        }
        if (checked) set.add(item)
        else set.delete(item)
        if (incoming && set === selected) showSelection()
        update()
      })
      return field.label
    }
    if (chat.turns.length) {
      choices.append(element('h3', 'Earlier exchanges'), element('p',
        'Choose up to three. Each includes your question and reply text only. The text may mention earlier photos.', 'hint'))
      const list = element('div', '', 'chat-list')
      for (const [index, turn] of chat.turns.entries())
        list.append(option((index + 1) + ' · ' + turn.question, turn, previous, MAX_PRIOR))
      choices.append(list)
    }
    choices.append(element('h3', 'Journal photos'), element('p', 'Choose up to eight versions. You can adjust each crop before sending.', 'hint'))
    const list = element('div', '', 'ai-choices chat-list')
    const photos = photoChoices(ctx.get())
    for (const photo of photos) {
      const item = [...selected].find(chosen => chosen.id === photo.id) ?? photo
      list.append(option(item.title + ' · ' + item.viewName, item, selected, MAX_IMAGES))
    }
    if (!photos.length) list.append(element('p', 'No saved check-ins. You can ask without photos.', 'hint'))
    choices.append(list)
    const actions = element('div', '', 'row ai-actions')
    actions.append(next, reset)
    const clear = button('Clear chat', () => {
      if (!current() || !page.contains(clear)) return
      if (clear.textContent === 'Clear chat') {
        clear.textContent = 'Confirm clear chat and draft'
        return
      }
      chat = session.chat = emptyChat()
      resetContext()
      compose('question')
    }, 'quiet')
    clear.addEventListener('blur', () => { clear.textContent = 'Clear chat' })
    const footer = element('div', '', 'hm-heading')
    footer.append(element('p', ctx.demo ? 'This sample stays in memory until you exit.' :
      'Chat is temporary by default. Only selected context goes with your question. Manage saved text in Privacy center.', 'hint'), clear)
    composer.append(label)
    function showSelection() {
      chosen.replaceChildren(...[...selected].map(item => element('li', item.title + ' · ' + item.viewName)),
        ...incoming.gaps.map(gap => element('li', 'Missing · ' + gap)))
    }
    if (incoming) {
      composer.append(element('h3', 'Selected photos'), chosen)
      showSelection()
    }
    choices.hidden = !!blocked
    composer.append(choices, status, actions, suggestions)
    page.replaceChildren(header, conversation, composer, footer)
    update()
    if (focus === 'answer') {
      const answer = conversation.children[chat.turns.length - 1]
      answer.tabIndex = -1
      answer.focus()
    } else if (focus === 'question') input.focus()
  }

  function openReview(question, prior, photos) {
    const stage = review = { controller: new AbortController(), prepared: null, waiting: false }
    const live = () => active && review === stage
    const title = element('h1', ctx.demo ? 'Review sample' : 'Review before sending')
    title.tabIndex = -1
    const context = panel('Your question')
    context.append(element('p', question, 'chat-question'))
    if (prior.length) {
      context.append(element('h3', 'Earlier text included'))
      for (const turn of prior) context.append(element('p', turn.question, 'chat-question'), element('p', turn.answer, 'chat-text'))
    } else context.append(element('p', 'No earlier messages.', 'hint'))
    const images = panel('Cropped copies', 'Check for faces and identifying details. Adjust the edges to keep only the area you want to share. The original stays in your journal.')
    const grid = element('div', '', 'ai-grid')
    images.append(grid)
    const status = element('p', '', 'ai-status')
    status.setAttribute('role', 'status')
    const details = element('details', '', 'ai-details')
    const protocol = element('pre')
    details.append(element('summary', 'Exact request text and format'), protocol)
    const outgoing = panel('Send directly to OpenAI', [
      'Your question',
      prior.length ? count(prior.length, 'earlier exchange') + ' (text only)' : 'No earlier messages',
      photos.length ? count(photos.length, 'JPEG crop') + ' with dates and angles. Custom names become temporary codes.' : 'No photos',
    ].join(' · '))
    const retry = checkbox('I agree to another request and any additional API charges.', false, refreshAction)
    retry.label.hidden = true
    const controls = stage.controls = reviewControls(ctx, settings, MAX_OUTPUT, refresh, () => {
      retry.input.checked = false
      refreshAction()
    })
    outgoing.append(controls.node, details, element('p', 'Sending authorizes one request and any API charges. Stopping may still incur a charge.'))
    let keep = false
    if (ctx.privateData && !ctx.demo) {
      const choice = checkbox('Save this question and answer as encrypted text on this browser. No photos.', false,
        checked => { keep = checked })
      ctx.privateData.history().then(state => {
        if (live() && !stage.waiting && state.limit) outgoing.append(choice.label)
      }).catch(() => {})
      stage.saveChoice = choice.input
    }
    const send = button(ctx.demo ? 'View sample reply' : 'Send to OpenAI', dispatch, 'primary')
    const back = button('Cancel', () => { if (live()) cancel() })
    const actions = element('div', '', 'row ai-actions')
    actions.append(back, send)
    const preparePhoto = photoReview(stage, live, refresh)
    for (const photo of photos) grid.append(preparePhoto(photo, framing, undefined, true))
    page.replaceChildren(title, context)
    if (photos.length) page.append(images)
    if (!ctx.demo) page.append(outgoing)
    page.append(status, stage.photoIssue)
    if (!ctx.demo) page.append(retry.label)
    page.append(actions)
    refresh()
    title.focus()

    function refresh() {
      if (!live()) return
      retry.input.checked = false
      stage.prepared = null
      send.disabled = true
      if (stage.copies.size !== photos.length) {
        protocol.textContent = 'Waiting for your crops.'
        return
      }
      if (!ctx.demo) {
        try { stage.prepared = prepareChat(question, prior, photos, stage.copies, settings) } catch {
          status.textContent = 'Check your question, settings and photos.'
          return
        }
        protocol.textContent = OPENAI_ENDPOINT + '\n' + stage.prepared.preview
      }
      refreshAction()
    }

    document.addEventListener('visibilitychange', () => {
      if (!live() || stage.dispatched) return
      if (document.hidden) {
        if (stage.waiting) return cancel()
        controls.clear()
        retry.input.checked = false
      }
      refreshAction()
    }, { signal: stage.controller.signal })

    function refreshAction() {
      const needsConfirmation = !retry.label.hidden && !retry.input.checked
      send.disabled = !!document.hidden || stage.waiting || stage.copies.size !== photos.length ||
        (!ctx.demo && (!stage.prepared || !controls.ready() || needsConfirmation))
    }

    function finish(answer, usage) {
      chat.turns.push({ question, answer, usage, sources: photos.map(photoCaption), demo: ctx.demo })
      chat.notice = chat.draft = ''
      resetContext()
      compose('answer')
    }

    async function dispatch() {
      if (!live() || send.disabled || stage.waiting) return
      if (document.hidden) return cancel()
      if (!current() || !controls.current()) return cancel('Your settings or account changed. Reopen Chat.')
      if (ctx.demo) {
        try {
          incoming?.check(ctx.get())
          checkPhotos(ctx.get(), photos)
        } catch { return cancel('A selected photo changed. Choose the versions again.') }
        finish('Try repeating the same angle in soft light. Center the area and match the camera distance and head tilt.', 'Fictional example · No API request')
        return
      }
      if (!controls.ready() || !stage.prepared) return
      if (stage.saveChoice) stage.saveChoice.disabled = true
      const saveText = keep ? ctx.privateData.beginChat({ temporary: false }).catch(() => null) : null
      const prepared = stage.prepared
      const model = settings.model
      const key = controls.take()
      const timeout = AbortSignal.timeout(100_000)
      const signal = AbortSignal.any([stage.controller.signal, timeout])
      // The journal checks and a stalled transport may not observe an abort.
      function timedOut() {
        if (live()) cancel(stage.dispatched
          ? 'The request timed out. Check OpenAI usage before trying again.'
          : 'Nothing sent. The selection check timed out. Review your draft and try again.')
      }
      timeout.addEventListener('abort', timedOut, { once: true, signal: stage.controller.signal })
      retry.input.checked = false
      retry.label.hidden = true
      stage.waiting = send.disabled = images.inert = true
      controls.disable(true)
      back.textContent = 'Stop waiting'
      back.focus()
      status.textContent = 'Checking your selection…'
      function verify() {
        signal.throwIfAborted()
        if (!live() || !current() || !controls.current() || stage.prepared !== prepared) throw Error()
        const journal = ctx.get()
        incoming?.check(journal)
        checkPhotos(journal, photos)
      }
      try {
        await ctx.assertCurrent()
        signal.throwIfAborted()
        let complete
        const reply = await controls.dispatch(() => {
          verify()
          if (document.hidden) throw Error()
          status.textContent = 'Waiting for OpenAI…'
          complete = trackRequest(ctx, 'Chat', model)
          stage.dispatched = true
          return postOpenAI(prepared, key, signal)
        })
        const usage = usageSummary(reply?.usage, model, MAX_OUTPUT)
        if (live() && current() && controls.current()) complete(usage)
        verify()
        await ctx.assertCurrent()
        verify()
        const answer = readChat(reply, photos)
        finish(answer, usage || 'Usage unavailable. Check OpenAI billing.')
        const completed = saveText && ctx.beginTask?.()
        if (saveText) void saveText.then(async save => {
          // A completed exchange belongs to this unlock, even if the user
          // immediately visits another tab in the app. Never cross accounts.
          const owned = () => !ctx.privateData.signal?.aborted && ctx.aiSession?.readAI?.() === session &&
            session.account === ctx.drive?.connection?.accountId
          if (!owned()) return
          const report = ctx.sessionNotice ?? ctx.notify
          try {
            const stored = save && await save({ question, answer })
            if (owned()) report(stored ? 'Text saved in this browser. Manage it in Privacy.' : 'Reply received. Text was not saved.')
          } catch {
            if (owned()) report('Reply received. Could not save text.')
          }
        }).finally(completed)
      } catch (error) {
        if (!live()) return
        if (error instanceof ProviderError && current() && controls.current()) {
          // Keep the exact reviewed selection. A fresh tap is required for every request.
          stage.waiting = stage.dispatched = images.inert = false
          controls.disable(false)
          if (stage.saveChoice) {
            keep = stage.saveChoice.checked = false
            stage.saveChoice.disabled = false
          }
          back.textContent = 'Cancel'
          status.textContent = stage.failure = error.message
          if (error.keyRejected) controls.changeKey()
          // With a retained key a second tap could immediately repeat a paid request.
          retry.label.hidden = !controls.ready()
          refreshAction()
          if (!retry.label.hidden) retry.input.focus()
          else controls.focus()
          return
        }
        cancel(stage.dispatched
          ? 'No usable reply. Check OpenAI usage before sending again.'
          : 'Nothing sent. Check your AI settings, account and photo selection.')
      } finally {
        timeout.removeEventListener('abort', timedOut)
      }
    }
  }

  function cancel(message) {
    if (!review) return
    chat.notice = message ?? (review.dispatched
      ? 'Stopped waiting. Check OpenAI usage before sending again.' : review.failure ?? 'Nothing sent. Your draft is here.')
    compose('question')
  }
  function escape(event) {
    if (event.key === 'Escape' && review) {
      event.preventDefault()
      cancel()
    }
  }
  function cleanup() {
    if (!active) return
    active = false
    if (review?.dispatched) chat.notice = 'Request interrupted. Check OpenAI usage before sending again.'
    else if (review?.failure) chat.notice = review.failure
    closeReview()
    resetContext()
    document.removeEventListener('keydown', escape)
    ctx.signal?.removeEventListener('abort', cleanup)
    page.remove()
  }
  ctx.signal?.addEventListener('abort', cleanup, { once: true })
  document.addEventListener('keydown', escape)
  compose()
  return cleanup
}
