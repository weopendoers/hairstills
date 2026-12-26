import { ReviewError, rememberReview, reviewChoice, sendDirect } from './ai-review.mjs'
import { button, checkbox, element, panel } from './ai-ui.mjs'
import { photoReview } from './ai-photos.mjs'
import { MODELS, OPENAI_ENDPOINT, streamOpenAI } from './ai-provider.mjs'
import { isCurrent, reviewControls, trackRequest } from './ai-settings.mjs'
import { answerNodes } from './chat-answer.mjs'
import { EVENT_NAMES } from './insights-data.mjs'
import { VIEWS } from './shared.mjs'
import { dateText } from './trends.mjs'
import { MAX_OUTPUT, checkInDetails, checkPhotos, costLimit, estimateCost, eventDetails, photoCost, prepareChat } from './chat-request.mjs'

class JournalChanged extends Error {}

const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')

// The words sent with the photos. Show each field as it leaves the device.
function detailText({ photos, hair, lengthCm, lengthsCm = [], notes }) {
  return [photos.join(' and '), hair && hair + ' hair', lengthCm !== undefined && lengthCm + ' cm long',
    ...lengthsCm.map(({ area, cm }) => cm + ' cm long · ' + (VIEWS[area] ?? 'Custom angle')), notes && 'Notes: ' + notes]
    .filter(Boolean).join(' · ')
}

// Shows one request exactly as it will be sent. onStart runs once it is on its
// way and gets {signal} control from the caller. onCancel returns to the draft.
export function openReview({ page, ctx, session, settings, request, framing, approval, saves, run, onPrepared, onStart, onCancel }) {
  const { question, earlier, photos, checkIns, events = [], unseen } = request
  const stage = { controller: new AbortController(), prepared: null, waiting: false, dispatched: false }
  let open = true
  const live = () => open
  function close() {
    if (!open) return
    open = false
    stage.controller.abort()
    controls.dispose()
    stage.copies.clear()
    stage.prepared = null
  }
  function cancel(message) {
    if (!open) return
    close()
    onCancel(message ?? 'Nothing sent. Your question is here.')
  }

  const title = element('h1', 'Review before sending')
  title.tabIndex = -1
  const context = panel('Your question')
  context.append(element('p', question, 'chat-question'))
  if (earlier.length) {
    const list = element('details', '', 'ai-details')
    const summary = element('summary', 'Earlier messages sent with it (' + earlier.length + ')')
    const latest = earlier.at(-1).question
    summary.append(element('small', 'Latest: ' + (latest.length > 70 ? latest.slice(0, 70) + '…' : latest)))
    list.append(summary)
    for (const turn of earlier) {
      const answer = element('div', '', 'chat-answer')
      answer.append(...answerNodes(turn.answer))
      list.append(element('p', turn.question, 'chat-question'), answer)
    }
    context.append(list)
  }
  if (unseen) context.append(element('p', unseen, 'chat-caution'))
  if (checkIns.length) {
    context.append(element('h3', 'Check-in details sent with it'))
    for (const row of checkIns) context.append(element('p', detailText(row), 'chat-text'))
  }
  if (events.length) {
    context.append(element('h3', 'Events sent with it'))
    for (const { date, type, note } of events)
      context.append(element('p', [dateText(date), EVENT_NAMES[type], note].filter(Boolean).join(' · '), 'chat-text'))
  }
  const images = panel('Cropped copies', 'Most copies start without their bottom quarter, where a face often shows. Photos of the back and hair ends keep it, so the length stays visible. Use Adjust photo to change that. At least one edge is always trimmed. Check for faces and other identifying details. The originals stay in your journal.')
  const grid = element('div', '', 'ai-grid')
  images.append(grid)
  const status = stage.status = element('p', '', 'ai-status')
  status.setAttribute('role', 'status')
  const details = element('details', '', 'ai-details')
  const protocol = element('pre')
  details.append(element('summary', 'Exactly what is sent'), protocol)
  const outgoing = panel('Send to OpenAI', [
    'Your question',
    earlier.length ? count(earlier.length, 'earlier exchange') : 'No earlier messages',
    photos.length ? count(photos.length, 'cropped photo') + ' with dates and angles' : 'No photos',
    ...(checkIns.length ? ['Check-in details'] : []),
    ...(events.length ? [count(events.length, 'event')] : []),
  ].join(' · ') + '. Hair Stills adds its own fixed instructions.')
  const photoShare = element('p', '', 'hint')
  if (photos.length) outgoing.append(photoShare)
  const cost = element('p', '', 'hint chat-cost')
  const controls = reviewControls(ctx, settings, MAX_OUTPUT, refresh, refreshAction)
  // A key typed here is used once unless the person asks to keep it in memory.
  const keep = session.key || session.stale || session.keyDamaged ? null : checkbox('Keep this key until I lock instead', false, () => {})
  outgoing.append(controls.node, ...(keep ? [keep.label] : []), details)
  const choice = reviewChoice(ctx, photos.length ? 'photos' : 'text')
  const remember = rememberReview(outgoing, choice, (photos.length
    ? 'Your next questions with photos, including the crops and earlier messages, go to OpenAI as soon as you tap send. Preview stays available.'
    : 'Your next text questions and earlier messages go to OpenAI as soon as you tap send. Preview stays available.') +
    (session.key ? '' : ' This needs a key kept until you lock or saved on this device.'))
  outgoing.append(element('p', (saves ? 'This chat is saved on this device, text only. ' : 'Temporary chat. Hair Stills does not save it. ') +
    'Stopping a reply may still cost money.', 'hint'))
  const send = button('Send to OpenAI', () => dispatch(), 'primary')
  const back = button('Cancel', () => cancel())
  const actions = element('div', '', 'row ai-actions chat-review-bar')
  const preparePhoto = photoReview(stage, live, refresh)
  for (const photo of photos) grid.append(preparePhoto(photo, framing, undefined, true))
  page.replaceChildren(title, context)
  if (photos.length) page.append(images)
  actions.append(status, stage.photoIssue, cost, back, send)
  page.append(outgoing, actions)
  refresh()
  if (approval?.current()) void sendDirect(page, stage, live, () => dispatch(approval), () => cancel())
  else title.focus()

  function refresh() {
    if (!open) return
    stage.prepared = null
    send.disabled = true
    if (stage.copies.size !== photos.length) {
      protocol.textContent = cost.textContent = 'Preparing your cropped photos…'
      return
    }
    try { stage.prepared = prepareChat(request, stage.copies, settings) } catch {
      status.textContent = 'Check your question, settings and photos.'
      return
    }
    onPrepared?.()
    photoShare.textContent = 'The ' + (photos.length === 1 ? 'photo' : photos.length + ' photos') + ' can add ' + photoCost(photos, settings.model) + ' to the cost. Fewer photos cost less.'
    protocol.textContent = OPENAI_ENDPOINT + '\n' + stage.prepared.preview
    refreshAction()
  }

  // A key can be copied from another app while this stays open, but nothing
  // leaves from a hidden page.
  document.addEventListener('visibilitychange', () => {
    if (!open || stage.dispatched) return
    if (document.hidden) {
      if (stage.waiting) return cancel()
      controls.clear()
    }
    refreshAction()
  }, { signal: stage.controller.signal })

  function refreshAction() {
    send.disabled = !!document.hidden || stage.waiting || stage.copies.size !== photos.length ||
      !stage.prepared || !controls.ready()
    if (stage.prepared) cost.textContent = 'Costs ' + costLimit(estimateCost(request, settings.model)) + ' with ' + MODELS[settings.model][0] + ' on your OpenAI account.' +
      (stage.waiting || controls.ready() ? '' : ' Enter an OpenAI key above to send.')
  }

  async function dispatch(direct) {
    if (!open || send.disabled || stage.waiting) return
    if (document.hidden) return cancel()
    if (!isCurrent(ctx, session) || !controls.current()) return cancel('Nothing sent. Your settings or account changed.')
    const skip = remember?.checked
    if (remember) remember.disabled = true
    if (keep) keep.input.disabled = true
    const { prepared } = stage
    const { model } = settings
    const key = controls.take()
    stage.waiting = send.disabled = images.inert = true
    controls.disable(true)
    back.focus()
    status.textContent = 'Checking your selection…'
    const timeout = setTimeout(() => { if (!stage.dispatched) cancel('Nothing sent. The check took too long. Try again.') }, 30_000)
    function verify() {
      if (!open || document.hidden || !isCurrent(ctx, session) || !controls.current() || stage.prepared !== prepared) throw Error()
      try { checkPhotos(ctx.get(), photos) } catch { throw new JournalChanged() }
      if (checkIns.length && JSON.stringify(checkInDetails(ctx.get(), photos)) !== JSON.stringify(checkIns)) throw new JournalChanged()
      if (events.length && JSON.stringify(eventDetails(ctx.get(), photos)) !== JSON.stringify(events)) throw new JournalChanged()
    }
    try {
      await ctx.assertCurrent()
      const reply = await controls.dispatch(() => {
        verify()
        direct?.check()
        if (skip) choice.remember()
        const complete = trackRequest(ctx, 'Chat', model, estimateCost(request, model))
        stage.dispatched = true
        clearTimeout(timeout)
        const pending = streamOpenAI(prepared, key, run.signal, {
          onText: text => run.onText(text),
          onUsage: usage => run.onUsage(usage, model, complete),
        })
        // Starting the conversation closes this review. It shows what was sent.
        const copies = new Map(stage.copies)
        close()
        if (keep?.input.checked) {
          Object.assign(session, { key, device: false, keyRevision: Symbol() })
          session.events.dispatchEvent(new Event('change'))
        }
        onStart(copies)
        return pending
      })
      run.onDone(reply)
    } catch (error) {
      if (stage.dispatched) return run.onError(error)
      if (!open) return
      if (error instanceof JournalChanged) return cancel('Nothing sent. Your journal changed while this was open. Check the photos and details, then send again.')
      if (!(error instanceof ReviewError)) return cancel('Nothing sent. Check your key, account and photos, then try again.')
      stage.reveal?.()
      stage.waiting = images.inert = false
      if (remember) remember.checked = remember.disabled = false
      if (keep) keep.input.disabled = false
      controls.disable(false)
      status.textContent = 'Nothing sent. ' + error.message
      refreshAction()
      if (controls.ready()) send.focus()
      else controls.focus()
    } finally { clearTimeout(timeout) }
  }

  return { close, cancel }
}
