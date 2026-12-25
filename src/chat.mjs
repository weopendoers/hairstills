import { ReviewError, rememberReview, reviewChoice, sendDirect } from './ai-review.mjs'
import { bindSelection } from './ai-selection.mjs'
import { button, checkbox, element, panel } from './ai-ui.mjs'
import { photoCaption, photoReview } from './ai-photos.mjs'
import { MODELS, OPENAI_ENDPOINT, postOpenAI, ProviderError, usageSummary } from './ai-provider.mjs'
import { isCurrent, modelFields, reviewControls, sessionFor, trackRequest } from './ai-settings.mjs'
import {
  MAX_IMAGES, MAX_OUTPUT, MAX_PRIOR, MAX_QUESTION, checkPhotos, photoChoices, prepareChat, readChat,
} from './chat-request.mjs'

// A handoff applies to one visit. Refreshing the route must not reattach photos.
const consumed = new WeakSet()
const emptyChat = () => ({ draft: '', turns: [], notice: '' })
const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')

const icons = {
  history: 'M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3ZM9 4v16',
  plus: 'M12 5v14M5 12h14',
  context: 'M3 6h18M7 12h10M10 18h4',
  photo: 'M20 12v6q0 2-2 2H6q-2 0-2-2V6q0-2 2-2h7M4 17l5-5 4 4 3-3 4 4M18 3v6m-3-3h6M10 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  private: 'M2 12h20M5 12l2.7-8 4.3 1 4.3-1 2.7 8M9.5 17.5q2.5-2 5 0M3 17.5a3.2 3.2 0 1 0 6.4 0 3.2 3.2 0 1 0-6.4 0m11.6 0a3.2 3.2 0 1 0 6.4 0 3.2 3.2 0 1 0-6.4 0',
  review: 'M12 20V4M5 11l7-7 7 7',
}

function tool(name, label, action, style = 'quiet chat-icon') {
  const control = button('', action, style)
  control.setAttribute('aria-label', label)
  control.title = label
  if (name !== 'review') control.setAttribute('aria-haspopup', 'dialog')
  // Only static paths enter the SVG. Journal and message text always use textContent.
  control.innerHTML = '<svg class="hm-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[name] + '"/></svg>'
  return control
}

function sheet(title, done = 'Close') {
  const dialog = element('dialog', '', 'chat-sheet')
  dialog.setAttribute('aria-label', title)
  const head = element('div', '', 'hm-heading')
  head.append(element('h2', title), button(done, () => dialog.close(), 'quiet'))
  dialog.append(head)
  return dialog
}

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
    page.className = 'chat-page chat-composing'
    const conversation = element('div', '', 'chat-thread')
    conversation.setAttribute('aria-label', 'Conversation')
    conversation.setAttribute('role', 'region')
    if (chat.turns.length) {
      conversation.tabIndex = 0
      for (const turn of chat.turns) conversation.append(exchange(turn))
    } else {
      const welcome = element('div', '', 'chat-welcome')
      const illustration = element('img')
      illustration.src = './chat-camera.png'
      illustration.alt = ''
      welcome.append(illustration, element('h1', 'What’s on your mind?'))
      conversation.append(welcome)
    }

    const header = element('div', '', 'hm-heading chat-head')
    const history = sheet('Chat history')
    history.append(element('p', ctx.demo
      ? 'Sample messages stay here until you start a new chat or exit the sample.'
      : 'This chat is temporary. Starting a new chat or locking the journal clears it. Find saved text in Settings → AI → Chat history.', 'hint'))
    chat.turns.forEach((turn, index) => {
      const answer = conversation.children[index]
      answer.tabIndex = -1
      history.append(button(turn.question, () => {
        history.close()
        answer.focus()
      }, 'quiet chat-jump'))
    })
    const restart = sheet('Start a new chat?', 'Cancel')
    restart.append(element('p', 'This clears your temporary messages, draft and selected context. Saved text stays in this browser.'),
      button('Start new chat', () => {
        if (!current() || !page.contains(restart)) return
        restart.close()
        chat = session.chat = emptyChat()
        resetContext()
        compose('question')
      }, 'danger'))
    const fresh = tool('plus', 'New chat', () => {
      if (!current()) return
      if (input.value || chat.turns.length || selected.size || incoming || blocked || chat.notice) restart.showModal()
      else input.focus()
    }, 'chat-new')
    fresh.append(element('span', 'New chat'))
    header.append(tool('history', 'Chat history', () => history.showModal()), fresh)

    const composer = element('section', '', 'chat-compose')
    const input = element('textarea')
    Object.assign(input, { rows: 2, value: chat.draft, maxLength: MAX_QUESTION, autocomplete: 'off', spellcheck: false,
      placeholder: 'Ask about your photos…' })
    input.setAttribute('aria-label', 'Your question')
    const choices = sheet('Context', 'Done')
    const summary = button('', () => choices.showModal(), 'quiet chat-summary')
    const chosen = element('ul', '', 'ai-list hint chat-selection')
    const status = element('p', [blocked, chat.notice].filter(Boolean).join(' '), 'ai-status')
    status.setAttribute('role', 'status')
    const limitNotice = element('p', '', 'ai-status')
    limitNotice.setAttribute('role', 'status')
    function rejectKey() {
      if (!/sk-[a-zA-Z0-9_-]{20,}/.test(input.value)) return false
      input.value = chat.draft = ''
      status.textContent = 'A project key was removed. Enter it only in the key field.'
      next.disabled = true
      return true
    }
    let direct
    const next = tool('review', 'Review before sending', () => submit(direct), 'primary chat-icon chat-review')
    const preview = button('Preview', () => submit(), 'quiet')
    const destination = element('span')
    const contextLink = button('Context', () => choices.showModal(), 'quiet')
    function submit(approval) {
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
      openReview(chat.draft, chat.turns.filter(turn => previous.has(turn)), photos, approval)
    }
    const reset = button('Remove context', () => {
      resetContext()
      compose('question')
    }, 'quiet')
    function showSelection() {
      const choice = reviewChoice(ctx, selected.size ? 'photos' : 'text')
      direct = choice.skip && session.key && !session.stale ? choice : null
      next.title = direct ? 'Send to OpenAI' : 'Review before sending'
      next.setAttribute('aria-label', next.title)
      destination.textContent = ctx.demo ? 'Offline sample. Nothing is sent.' : direct
        ? 'Sends to OpenAI · Fees may apply.' : 'Chat goes to OpenAI.'
      preview.hidden = !direct
      contextLink.hidden = !!direct

      summary.hidden = !selected.size && !previous.size
      summary.textContent = count(selected.size, 'photo') + ' · ' + count(previous.size, 'exchange')
      reset.textContent = blocked ? 'Choose new context' : 'Remove context'
      reset.hidden = !blocked && summary.hidden
      if (incoming) {
        chosen.replaceChildren(...[...selected].map(item => element('li', item.title + ' · ' + item.viewName)),
          ...incoming.gaps.map(gap => element('li', 'Missing · ' + gap)))
      }
    }
    input.addEventListener('input', () => {
      if (!current() || !page.contains(input) || rejectKey()) return
      chat.draft = input.value
      next.disabled = !!blocked || !input.value.trim()
    })
    choices.append(element('p', 'Only the photos and earlier text you select will accompany your question.', 'hint'))
    function option(text, item, set, limit) {
      const field = checkbox(text, set.has(item), checked => {
        limitNotice.textContent = ''
        if (checked && set.size >= limit) {
          field.input.checked = false
          limitNotice.textContent = 'Choose up to ' + limit + (set === selected ? ' photos.' : ' earlier exchanges.')
          return
        }
        if (checked) set.add(item)
        else set.delete(item)
        showSelection()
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
    const photoTitle = element('h3', 'Journal photos')
    photoTitle.tabIndex = -1
    choices.append(photoTitle, element('p', 'Choose up to eight versions. You can adjust each crop before sending.', 'hint'))
    const list = element('div', '', 'ai-choices chat-list')
    const photos = photoChoices(ctx.get())
    for (const photo of photos) {
      const item = [...selected].find(chosen => chosen.id === photo.id) ?? photo
      list.append(option(item.title + ' · ' + item.viewName, item, selected, MAX_IMAGES))
    }
    if (!photos.length) list.append(element('p', 'No saved check-ins. You can ask without photos.', 'hint'))
    choices.append(list, limitNotice)

    const controls = element('div', '', 'chat-controls')
    const context = tool('context', 'Context', () => choices.showModal())
    const add = tool('photo', 'Choose journal photos', () => {
      choices.showModal()
      photoTitle.focus()
    })
    context.disabled = add.disabled = !!blocked
    controls.append(context, add)
    const dialogs = [history, restart, choices]
    if (!ctx.demo) {
      const model = sheet('Chat model', 'Done')
      const change = button('', () => model.showModal(), 'chat-model')
      change.setAttribute('aria-haspopup', 'dialog')
      function labelModel() {
        change.textContent = MODELS[settings.model][0]
        change.title = 'Model and reasoning · ' + settings.effort
      }
      labelModel()
      model.append(modelFields(settings, labelModel), element('p', 'Applies until you leave Chat. Your defaults stay unchanged.', 'hint'))
      const privacy = sheet('Temporary chat')
      privacy.append(element('p', 'Your messages stay in memory until you start a new chat, lock or reload.'),
        element('p', 'To keep an exchange, turn on Settings → AI → Chat history, then select Save during review. Only text is saved.'),
        element('p', 'OpenAI may retain requests under its API policies.'))
      controls.append(change, tool('private', 'Temporary chat', () => privacy.showModal()))
      dialogs.push(model, privacy)
    }
    controls.append(next)
    const attachments = element('div', '', 'hm-heading chat-attachments')
    attachments.append(summary, reset)
    composer.append(attachments, chosen, input, controls)
    const footer = element('div', '', 'chat-note')
    footer.append(destination)
    if (!blocked) footer.append(preview, contextLink)
    page.replaceChildren(header, conversation, status, composer, footer, ...dialogs)
    showSelection()
    next.disabled = !!blocked || !input.value.trim()
    if (focus === 'answer') conversation.children[chat.turns.length - 1].focus()
    else {
      if (chat.turns.length) conversation.scrollTop = conversation.scrollHeight
      if (focus === 'question') input.focus()
    }
  }

  function openReview(question, prior, photos, approval) {
    page.className = 'stack chat-page'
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
    const status = stage.status = element('p', '', 'ai-status')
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
    const choice = reviewChoice(ctx, photos.length ? 'photos' : 'text')
    const remember = rememberReview(outgoing, choice, (photos.length
      ? 'Send selected crops and text directly to OpenAI. Use Preview to adjust crops.'
      : 'Send your question and any selected text directly to OpenAI.') + (session.key ? '' : ' Direct send requires a session or saved key.'))
    const send = button(ctx.demo ? 'View sample reply' : 'Send to OpenAI', () => dispatch(), 'primary')
    const back = button('Cancel', () => { if (live()) cancel() })
    const actions = element('div', '', 'row ai-actions')
    actions.append(back, send)
    const preparePhoto = photoReview(stage, live, refresh)
    for (const photo of photos) grid.append(preparePhoto(photo, framing, undefined, true))
    page.replaceChildren(title, element('p', 'Photo tips cannot diagnose conditions or recommend treatment.', 'hint'), context)
    if (photos.length) page.append(images)
    if (!ctx.demo) page.append(outgoing)
    page.append(status, stage.photoIssue)
    if (!ctx.demo) page.append(retry.label)
    page.append(actions)
    refresh()
    if (approval?.current()) void sendDirect(page, stage, live, () => dispatch(approval), () => { if (live()) cancel() })
    else title.focus()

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

    async function dispatch(direct) {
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
      const skip = remember?.checked
      if (remember) remember.disabled = true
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
          direct?.check()
          if (skip) choice.remember()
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
            if (owned()) report(stored ? 'Text saved in this browser. Manage it in Settings → AI → Chat history.' : 'Reply received. Text was not saved.')
          } catch {
            if (owned()) report('Reply received. Could not save text.')
          }
        }).finally(completed)
      } catch (error) {
        if (!live()) return
        if ((error instanceof ProviderError || error instanceof ReviewError) && current() && controls.current()) {
          // Keep the exact reviewed selection. A fresh tap is required for every request.
          stage.reveal?.()
          stage.waiting = stage.dispatched = images.inert = false
          if (remember) {
            remember.checked = false
            remember.disabled = false
            remember.parentNode.hidden = skip && !(error instanceof ReviewError)
          }
          controls.disable(false)
          if (stage.saveChoice) {
            keep = stage.saveChoice.checked = false
            stage.saveChoice.disabled = false
          }
          back.textContent = 'Cancel'
          status.textContent = stage.failure = (error instanceof ReviewError ? 'Nothing sent. ' : '') + error.message
          if (error.keyRejected) controls.changeKey()
          // With a retained key a second tap could immediately repeat a paid request.
          retry.label.hidden = error instanceof ReviewError || !controls.ready()
          refreshAction()
          if (!retry.label.hidden) retry.input.focus()
          else if (controls.ready()) send.focus()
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
