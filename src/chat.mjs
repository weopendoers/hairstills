import { reviewChoice } from './ai-review.mjs'
import { bindSelection } from './ai-selection.mjs'
import { button, checkbox, element, selectField } from './ai-ui.mjs'
import { photoCaption } from './ai-photos.mjs'
import { showPhoto } from './photo-loader.mjs'
import { EFFORTS, MODELS, costText, usageSummary } from './ai-provider.mjs'
import { isCurrent, modelFields, sessionFor } from './ai-settings.mjs'
import { answerNodes, safetyNotes } from './chat-answer.mjs'
import {
  DEFAULT_EARLIER, EARLIER, MAX_IMAGES, MAX_OUTPUT, MAX_QUESTION, checkInDetails, costLimit, currentPhotos, earlierTurns, eventDetails,
  estimateCost, fitPhotos, photoChoices,
} from './chat-request.mjs'
import { openReview } from './chat-review.mjs'
import { sampleTurns } from './chat-sample.mjs'
import { messagePhotos, photoFinder, photoPicker, refOf } from './chat-photos.mjs'
import { showGallery } from './journal-gallery.mjs'
import { mountPrivateData } from './private-data.mjs'
import { followSwipe, sideDrawer } from './chat-swipe.mjs'

// Navigation options apply once. Refreshing the route must not repeat them.
const consumed = new WeakSet()
const DEFAULT_LIMIT = 20
const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')
const described = photo => photo.title + ' · ' + photo.viewName
const minute = () => Math.floor(Date.now() / 60000) * 60000

const emptyChat = (draft = '') => ({
  id: crypto.randomUUID(), draft, turns: [], notice: '', photos: [], refs: new Map(), lastRef: 0,
  details: false, temporary: undefined, stored: false, removed: [], saver: null, run: null,
  // The copies each question sent, by turn. Only in memory, never in a saved chat.
  sent: new Map(),
})

const icons = {
  history: 'M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3ZM9 4v16',
  plus: 'M12 5v14M5 12h14',
  context: 'M3 6h18M7 12h10M10 18h4',
  photo: 'M20 12v6q0 2-2 2H6q-2 0-2-2V6q0-2 2-2h7M4 17l5-5 4 4 3-3 4 4M18 3v6m-3-3h6M10 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  send: 'M12 20V4M5 11l7-7 7 7',
  stop: 'M7 7h10v10H7Z',
  temporary: 'M8 20.2 4 21l.9-3.9A9 9 0 1 1 8 20.2Z',
}

// Only static paths enter the SVG. Journal and message text always use textContent.
function icon(name) {
  const node = element('span', '', 'chat-symbol')
  node.innerHTML = '<svg class="hm-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[name] + '"/></svg>'
  return node
}

function tool(name, text, action, style = 'chat-tool') {
  const control = button('', action, style)
  control.append(icon(name), element('span', text))
  return control
}

function label(control, text) {
  control.title = text
  control.setAttribute('aria-label', text)
}

function sheet(title, done = 'Done', close) {
  const dialog = element('dialog', '', 'chat-sheet')
  dialog.setAttribute('aria-label', title)
  const head = element('div', '', 'hm-heading')
  head.append(element('h2', title), button(done, close ?? (() => dialog.close()), 'quiet'))
  dialog.append(head)
  return dialog
}

// How each photo was trimmed for Chat. A tighter crop is a privacy choice, so it
// applies in every chat and after a lock. Untouched photos are left out.
const CROP = ['top', 'bottom', 'left', 'right']
const MAX_CROPS = 200
const savedCrops = framing => [...framing].filter(([, { values, initial }]) => !initial || CROP.some(edge => values[edge] !== initial[edge]))
  .map(([id, { values }]) => [id, CROP.map(edge => values[edge])]).slice(-MAX_CROPS)
function restoreCrops(framing, crops) {
  for (const [id, crop] of Array.isArray(crops) ? crops : []) {
    if (framing.has(id) || !CROP.every((_, i) => Number.isInteger(crop?.[i]) && crop[i] >= 0 && crop[i] <= 45)) continue
    framing.set(id, { mode: 'crop', values: Object.fromEntries(CROP.map((edge, i) => [edge, crop[i]])) })
  }
}

const outcomes = {
  waiting: 'Waiting for a reply…',
  stopped: 'Stopped. This question won’t go along with your next one. OpenAI may still charge for it.',
  cut: 'This reply reached the length limit, so the end is missing.',
}
const failures = {
  key: 'OpenAI rejected the key. Check it in Settings → AI → AI key & model.',
  access: 'OpenAI denied access. Choose another model, or check what your OpenAI project may use.',
  limit: 'OpenAI reached a rate or quota limit. Check your OpenAI usage and billing before trying again.',
  offline: 'No reply arrived. Check your connection before trying again.',
  quiet: 'Nothing arrived for 3 minutes, so Chat stopped waiting.',
}
// The same words appear at once and after reopening a saved chat.
const outcomeText = ({ status, reason }) => status === 'failed'
  ? (failures[reason] ?? 'No complete reply arrived.') + ' OpenAI may still charge for this question.' : outcomes[status] ?? ''

// One question and its reply. update() redraws the reply while it streams.
function exchange(turn, askAgain, photos) {
  const node = element('article', '', 'chat-exchange')
  node.tabIndex = -1
  const notes = element('div', '', 'chat-notes')
  const answer = element('div', '', 'chat-answer')
  const outcome = element('p', '', 'hint chat-outcome')
  const again = button('Edit and ask again', () => askAgain?.(turn), 'chat-again')
  const usage = element('p', '', 'hint chat-usage')
  const question = element('p', turn.question, 'chat-question')
  node.append(...(photos ? [photos] : []), question)
  node.append(element('h3', turn.demo ? 'Example reply' : 'Reply from OpenAI'), notes, answer, outcome, again, usage)
  function update() {
    notes.replaceChildren(...safetyNotes(turn.question, turn.answer).map(text => element('p', text, 'chat-caution')))
    answer.replaceChildren(...answerNodes(turn.answer))
    const waiting = turn.status === 'waiting'
    outcome.textContent = waiting ? (turn.answer ? 'Writing…' : outcomes.waiting) : outcomeText(turn)
    outcome.hidden = !outcome.textContent
    again.hidden = !askAgain || !['stopped', 'failed'].includes(turn.status)
    usage.textContent = turn.usage ? costText(turn.usage) : ''
    usage.hidden = !usage.textContent
  }
  update()
  return { node, question, update }
}

// Splits the photos of a message into the ones to show and the ones the
// conversation already shows as the same picture.
function splitPhotos(turns, sent, find) {
  const before = new Map(), result = new Map()
  for (const turn of turns) {
    const copies = sent.get(turn.id)
    const photos = [], again = []
    for (const [index, text] of turn.photos.entries()) {
      const copy = copies?.[index]?.copy, ref = refOf(text)
      if (before.get(ref) === (copy ?? text)) again.push(ref)
      else photos.push({ text, copy, photo: copy ? undefined : find(text) })
      before.set(ref, copy ?? text)
    }
    result.set(turn, { photos, again })
  }
  return result
}

export function mountChat(root, ctx) {
  if (ctx.signal?.aborted) return () => {}
  if (ctx.demo) return mountSample(root, ctx)
  const session = sessionFor(ctx)
  let chat = session.chat ??= emptyChat()
  const page = element('div', '', 'stack chat-page')
  root.append(page)
  // Context choices are kept for this journal. A model chosen there gives way
  // when the default changes.
  const defaults = session.model + '/' + session.effort
  if (session.chatSettings?.defaults !== defaults) session.chatSettings = {
    defaults, model: session.model, effort: session.effort, earlier: session.chatSettings?.earlier ?? DEFAULT_EARLIER,
    framing: session.chatSettings?.framing ?? new Map(),
  }
  const settings = session.chatSettings
  const data = ctx.privateData?.history ? ctx.privateData : null
  const chosen = () => ({ defaults, model: settings.model, effort: settings.effort, earlier: settings.earlier,
    crops: savedCrops(settings.framing) })
  if (!settings.loaded) {
    const before = settings.saved = JSON.stringify(chosen())
    if (!data?.chatSettings) settings.loaded = true
    else void data.chatSettings.read().then(({ value }) => {
      if (!value) return
      const unchanged = before === JSON.stringify(chosen())
      restoreCrops(settings.framing, value.crops)
      if (!unchanged) return
      if (EARLIER.includes(value.earlier)) settings.earlier = value.earlier
      if (value.defaults === defaults && Object.hasOwn(MODELS, value.model) && EFFORTS.includes(value.effort))
        Object.assign(settings, { model: value.model, effort: value.effort })
      settings.saved = JSON.stringify(chosen())
    }).catch(() => {}).then(() => {
      settings.loaded = true
      keepSettings()
      view?.refresh()
    })
  }
  function keepSettings() {
    const value = chosen()
    if (!settings.loaded || !data?.chatSettings || settings.saved === JSON.stringify(value)) return
    settings.saved = JSON.stringify(value)
    settings.writing = (settings.writing ?? Promise.resolve()).then(async () =>
      data.chatSettings.save((await data.chatSettings.read()).revision, value)).catch(() => {})
  }
  const urls = new Map()
  // The list of saved chats: undefined until read, null if it cannot be read.
  let history
  let active = true
  let review = null
  let view = null
  let drawing = new AbortController()
  const current = () => active && isCurrent(ctx, session)

  function photoURL(photo) {
    if (!urls.has(photo.id)) urls.set(photo.id, URL.createObjectURL(photo.blob))
    return urls.get(photo.id)
  }
  function refFor(photo) {
    if (!chat.refs.has(photo.id)) {
      // In a reopened chat, a photo keeps the label its earlier messages use.
      const used = new Set(chat.refs.values())
      const before = chat.turns.flatMap(turn => turn.photos).findLast(text => text.replace(/^P\d+ · /, '') === described(photo))?.split(' ')[0]
      chat.refs.set(photo.id, before && !used.has(before) ? before : 'P' + ++chat.lastRef)
    }
    return chat.refs.get(photo.id)
  }
  function attached() {
    // Until the first question, number the photos by date.
    if (!chat.turns.length) {
      chat.photos.sort((a, b) => a.date.localeCompare(b.date))
      chat.refs.clear()
      chat.lastRef = 0
    }
    return chat.photos.map(photo => ({ ...photo, ref: refFor(photo) }))
  }

  // A follow-up makes no sense to a model that gets nothing from before it.
  function unseenNote(earlier) {
    if (earlier.length || !chat.turns.length) return ''
    return 'The AI will not see anything from earlier in this chat, so it won’t know what words like “that one” refer to. ' +
      (!settings.earlier && earlierTurns(chat.turns, 1).length ? 'To send earlier messages, cancel and change this under What to share.' :
        'Your stopped or failed questions are left out.')
  }

  // Everything a send would include. The composer estimate and review share it.
  function buildRequest(question) {
    const photos = attached()
    const earlier = earlierTurns(chat.turns, settings.earlier)
    return { question, photos, earlier, unseen: unseenNote(earlier),
      checkIns: chat.details ? checkInDetails(ctx.get(), photos) : [],
      events: chat.details ? eventDetails(ctx.get(), photos) : [] }
  }

  // Saving. Each chat follows the list's current consent through one saver.
  let reading
  async function loadHistory() {
    if (!data) return null
    try { return await data.history() } catch (error) { return error.code === 'CHANGED' ? loadHistory() : null }
  }
  // Overlapping reads all settle on the result of the newest one.
  function readHistory() {
    const job = loadHistory().then(state => job === reading ? history = state : reading)
    return reading = job
  }
  async function syncHistory() {
    const checked = chat
    // A chat saved during this read may be missing from it.
    const { stored } = checked
    const [state, draft] = await Promise.all([readHistory(), data?.chatDraft?.read().catch(() => null) ?? null])
    if (!active || chat !== checked) return
    chat.saver = null
    session.draftSaved = draft && JSON.stringify(draft)
    if (!session.draftLoaded) {
      session.draftLoaded = true
      if (draft && state) restoreDraft(draft, state)
    }
    if (chat.temporary === undefined) chat.temporary = !state?.limit || !!state.temporary
    else if (stored && chat.stored && state && !state.rows.some(row => row.id === chat.id)) {
      chat.stored = false
      chat.temporary = true
      chat.notice = 'This chat was deleted from your saved chats. What you see here clears when you lock or reload.'
      view?.showNotice()
    } else if (!chat.temporary && state && !state.limit) chat.temporary = true
    view?.refresh()
  }
  const ready = syncHistory()

  // After a refresh or a lock, an unfinished question returns to its chat.
  function restoreDraft({ id, text, photos }, state) {
    const row = state.rows.find(item => item.id === id)
    if (chat.draft || chat.turns.length || chat.run || !row && state.temporary) return
    const picked = chat.photos
    const choices = photoChoices(ctx.get())
    if (row) openSaved(id)
    chat.draft = text
    // The question of a failed reply came back to the box. Show it only there.
    const last = chat.turns.at(-1)
    if (last?.status === 'failed' && !last.answer && last.question === text) dropTurn(chat, last)
    chat.temporary = false
    chat.photos = picked.length ? picked : photos.map(source => choices.find(item => item.source === source)).filter(Boolean)
    compose()
  }
  // Follows the same choice as the chat itself. A temporary chat leaves nothing behind.
  let draftTimer
  function keepDraft() {
    if (!data?.chatDraft || !session.draftLoaded) return
    // Photos that stay after an answer are not a question. They can be attached again.
    const value = chat.temporary === false && (chat.draft.trim() || chat.photos.length && !chat.turns.length)
      ? { id: chat.id, text: chat.draft, photos: chat.photos.map(photo => photo.source) } : null
    const next = value && JSON.stringify(value)
    if (session.draftSaved === next) return
    session.draftSaved = next
    clearTimeout(draftTimer)
    // Leaving an address waits for nothing, so write soon after the last key.
    draftTimer = setTimeout(() => {
      if (data.signal?.aborted) return
      const end = ctx.beginTask?.()
      void data.chatDraft.save(value).then(() => true, () => false).then(saved => {
        end?.()
        if (session.draftFailed === !saved) return
        session.draftFailed = !saved
        view?.refresh()
      })
    }, value ? 150 : 0)
  }

  function persist(target) {
    if (target.temporary !== false || !data || !target.turns.length) return Promise.resolve(false)
    const turns = target.turns.map(turn => ({ ...turn, status: turn.status === 'waiting' ? 'stopped' : turn.status }))
    const removed = [...target.removed]
    target.saver ??= data.beginChat({ temporary: false, id: target.id, known: target.stored })
    const end = ctx.beginTask?.()
    return target.saver.then(save => save ? save({ turns, removed }) : false).catch(() => false).then(saved => {
      if (saved) target.stored = true
      else if (!data.signal?.aborted && target.temporary === false && session.chat === target)
        (ctx.sessionNotice ?? ctx.notify)?.('Could not save this chat. Check History before you lock.')
      return saved
    }).finally(() => end?.())
  }

  function adopt(next) {
    chat = session.chat = next
    page.scrollTop = 0
    compose('question')
    if (chat.temporary === undefined && history !== undefined) {
      chat.temporary = !history?.limit || !!history.temporary
      view?.refresh()
    }
  }

  function openSaved(id) {
    const row = history?.rows.find(item => item.id === id)
    if (!row) return false
    const next = emptyChat(chat.draft)
    // Photos picked for a chat that never began come along, like its draft.
    if (!chat.turns.length) next.photos = chat.photos
    next.id = row.id
    next.turns = row.turns.map(turn => ({ ...turn, photos: [...turn.photos] }))
    next.temporary = !history.limit
    next.stored = !row.older
    // Replies may mention P1 or P2. Give new photos the numbers after those.
    next.lastRef = Math.max(0, ...row.turns.flatMap(turn => turn.photos).map(text => Number(/^P(\d+) /.exec(text)?.[1] ?? 0)))
    adopt(next)
    return true
  }

  // Attach a selection from Compare or Trends, or open a chat from Settings.
  function receive(options) {
    if (!options || consumed.has(options)) return
    if (options.chatId) {
      consumed.add(options)
      if (chat.id === options.chatId) return
      if (chat.run) return void (chat.notice = 'Stop the current reply before opening another chat.')
      void ready.then(() => {
        if (!current()) return
        leaveChat(() => {
          if (!openSaved(options.chatId)) {
            chat.notice = 'That saved chat is no longer available.'
            view?.showNotice()
          }
        })
      })
      return
    }
    if (!('sessionIds' in options || 'views' in options || 'photoIds' in options)) return
    consumed.add(options)
    try {
      const journal = ctx.get()
      const selection = bindSelection(journal, options)
      const available = new Map(photoChoices(journal).filter(item => item.current).map(item => [item.id, item]))
      const { kept, left } = fitPhotos(selection.photoIds.map(id => available.get(id)))
      const replaced = chat.photos.filter(photo => !kept.some(item => item.id === photo.id)).length
      chat.photos = kept
      chat.notice = [
        left.length && 'You picked ' + selection.photoIds.length + ' photos and Chat takes ' + MAX_IMAGES + ' at a time. Left out: ' +
          [...Map.groupBy(left, photo => photo.viewName)].map(([name, group]) => name + (group.length > 1 ? ' (' + group.length + ' dates)' : ' ' + group[0].title)).join(', ') +
          '. Tap Photos to change this.',
        replaced && count(replaced, 'photo') + ' from before ' + (replaced === 1 ? 'was' : 'were') + ' replaced.',
        selection.gaps.length && 'No photo: ' + selection.gaps.join(', ') + '.',
      ].filter(Boolean).join(' ')
    } catch {
      chat.notice = 'Those photos changed, so none were added. Tap Photos to choose again.'
    }
  }

  let guard
  // Opening another chat drops an unsaved one, so ask first.
  function leaveChat(next) {
    if (chat.temporary === false || !chat.turns.length) return next()
    guard(next)
  }

  function dropTurn(target, turn) {
    target.turns = target.turns.filter(item => item !== turn)
    target.sent.delete(turn.id)
    target.removed.push(turn.id)
  }
  // Puts a question and its photos back in the box. It never sends anything.
  function takeBack(target, turn) {
    const sources = target.sent.get(turn.id)?.map(photo => photo.source) ?? []
    const choices = sources.length ? photoChoices(ctx.get()) : []
    const photos = sources.map(source => choices.find(photo => photo.source === source)).filter(Boolean)
    target.photos = [...photos, ...target.photos.filter(photo => !sources.includes(photo.source))].slice(0, MAX_IMAGES)
    // Keep a partial reply in the conversation. Otherwise the question moves back.
    if (!turn.answer.trim()) dropTurn(target, turn)
    target.draft = [turn.question, target.draft].filter(text => text.trim()).join('\n\n')
  }
  function askAgain(turn) {
    if (chat.run) return
    takeBack(chat, turn)
    compose('question')
  }

  // Sync can change the journal while a question waits. Follow each photo and
  // say so only when one is really gone.
  function followPhotos() {
    const before = chat.photos
    const { kept, changed } = currentPhotos(ctx.get(), before)
    for (const photo of kept) {
      const old = before.find(item => item.source === photo.source).id
      if (old === photo.id) continue
      for (const map of [chat.refs, settings.framing]) {
        if (map?.has(old) && !map.has(photo.id)) map.set(photo.id, map.get(old))
      }
    }
    chat.photos = kept
    if (changed.length) {
      chat.notice = [chat.notice, count(changed.length, 'photo') + ' changed in your journal and ' +
        (changed.length === 1 ? 'was' : 'were') + ' removed. Tap Photos to choose again.'].filter(Boolean).join(' ')
    }
    return changed.length
  }

  function compose(focus) {
    review?.close()
    review = null
    view = null
    if (!current()) {
      page.replaceChildren(element('p', 'Your account changed. Reopen Chat.'))
      return
    }
    followPhotos()
    drawing.abort()
    drawing = new AbortController()
    // Photos the conversation already holds. They go along as one quiet line.
    const find = photoFinder(ctx.get())
    const seen = new Set(chat.turns.flatMap(turn => (chat.sent.get(turn.id) ?? turn.photos.map(find)).flatMap(photo => photo?.source ?? [])))
    page.className = 'chat-page chat-composing' + (chat.turns.length ? ' chat-started' : '')

    const thread = element('div', '', 'chat-thread')
    thread.setAttribute('aria-label', 'Conversation')
    thread.setAttribute('role', 'region')
    thread.tabIndex = 0
    const items = new Map()
    const pictures = splitPhotos(chat.turns, chat.sent, find)
    for (const turn of chat.turns) {
      const item = exchange(turn, askAgain, turn.photos.length ? messagePhotos({ ...pictures.get(turn), url: photoURL, signal: drawing.signal,
        enlarge: (items, index) => showGallery(page, ctx, 'Photos in this message', items, index) }) : null)
      items.set(turn, item)
      thread.append(item.node)
    }
    const setup = element('section', '', 'chat-setup')
    const setupCost = element('p')
    const firstNote = element('p', 'This chat is temporary. It clears when you lock or reload. Tap the dashed speech bubble above to save it.', 'chat-first')
    firstNote.hidden = true
    if (!chat.turns.length) {
      const welcome = element('div', '', 'chat-welcome')
      const illustration = element('img')
      illustration.src = './chat-camera.png'
      illustration.alt = ''
      setup.append(element('h2', 'You need an OpenAI key to chat'),
        element('p', 'A key is like a password. It lets Hair Stills use your own OpenAI account to answer you.'), setupCost,
        button('Add a key', () => ctx.go('settings', { section: 'ai' }), 'primary'))
      welcome.append(illustration, element('h1', 'Ask about your hair photos'),
        element('p', 'An AI model from OpenAI answers. It can be wrong, and it can’t diagnose or recommend treatment.'), setup, firstNote)
      thread.append(welcome)
    }

    const historySheet = sheet('History', 'Close', () => drawer.close())
    historySheet.classList.add('chat-drawer')
    const saved = element('div')
    let closeSaved
    historySheet.append(saved)
    const drawer = sideDrawer(historySheet, () => {
      closeSaved = mountPrivateData(saved, { ...ctx, openChat(id) {
        drawer.close(() => {
          if (id === chat.id || !current()) return
          leaveChat(() => {
            void readHistory().then(() => {
              if (current() && !openSaved(id)) {
                chat.notice = 'That saved chat is no longer available.'
                view?.showNotice()
              }
            })
          })
        })
      } }, 'chats')
    })
    historySheet.addEventListener('close', () => {
      closeSaved?.()
      closeSaved = null
      saved.replaceChildren()
      // After a swipe there may be no earlier focus to return to.
      if (document.activeElement === document.body) openHistory.focus({ preventScroll: true })
    })
    const openHistory = tool('history', 'History', drawer.open)
    const restart = sheet('This chat isn’t saved', 'Cancel')
    let proceed
    const keep = button('Save it, then continue', async () => {
      restart.close()
      if (await setTemporary(false)) proceed()
    }, 'primary')
    const drop = button('Continue without saving', () => {
      restart.close()
      proceed()
    }, 'danger')
    restart.append(element('p', 'If you continue, its messages are cleared for good.'), keep, drop)
    guard = next => {
      proceed = next
      keep.hidden = !history
      restart.showModal()
    }
    const fresh = tool('plus', 'New chat', () => leaveChat(() => adopt(emptyChat(chat.draft))))
    const header = element('div', '', 'hm-heading chat-head')
    header.append(openHistory, fresh)

    // On keeps this chat out of storage and off saves it. New chats start the
    // way it was last set, so nothing is saved after someone chose temporary.
    const temporary = button('', () => { void setTemporary(chat.temporary === false) }, 'chat-temporary')
    temporary.append(icon('temporary'))
    temporary.setAttribute('aria-label', 'Temporary chat')
    header.append(temporary)
    // Only for something that needs attention.
    const problem = element('p', '', 'problem chat-problem')
    problem.setAttribute('role', 'status')

    async function setTemporary(value) {
      const target = chat
      if (!data || !history) return false
      temporary.disabled = true
      try {
        await ctx.assertCurrent()
        if (value) {
          if (target.stored) {
            if (!confirm('Make this chat temporary? Its saved copy is deleted from this device. Downloaded copies will remain.')) return false
            target.temporary = true
            target.stored = false
            const { revision, rows } = await data.history()
            if (rows.some(row => row.id === target.id)) await data.deleteChat(target.id, revision)
          }
          target.temporary = true
          target.saver = null
          const { revision, limit, temporary } = await data.history()
          if (limit && !temporary) await data.setNewChats({ temporary: true }, revision)
          ctx.notify?.('Temporary chat is on. This chat clears when you lock or reload.')
          return true
        }
        const { revision, limit, temporary: before } = await data.history()
        const first = !limit
        if (first) await data.setHistoryLimit(DEFAULT_LIMIT, revision)
        else if (before) await data.setNewChats({ temporary: false }, revision)
        target.temporary = false
        target.saver = null
        if (target.turns.length && !await persist(target)) return false
        if (first) {
          target.notice = 'Temporary chat is off. This chat and new ones are saved on this device, up to the latest ' + DEFAULT_LIMIT + '. Encrypted, text only, no photos.'
          view?.showNotice()
        } else ctx.notify?.('Temporary chat is off. This chat and new ones are saved on this device, without photos.')
        return true
      } catch {
        target.notice = 'Could not change this. Check browser storage and try again.'
        view?.showNotice()
        return false
      } finally {
        await readHistory()
        view?.refresh()
      }
    }

    const composer = element('section', '', 'chat-compose')
    composer.setAttribute('aria-label', 'Write a question')
    const strip = element('div', '', 'chat-strip')
    const stripNote = element('p', '', 'hint chat-strip-note')
    const input = element('textarea')
    Object.assign(input, { rows: 2, value: chat.draft, maxLength: MAX_QUESTION, autocomplete: 'off', placeholder: 'Ask about your photos…' })
    input.setAttribute('aria-label', 'Your question')
    const notice = element('p', '', 'ai-status chat-notice')
    notice.setAttribute('role', 'status')
    // Reads out the result of a reply without repeating every streamed word.
    const live = element('p', '', 'chat-live')
    live.setAttribute('role', 'status')
    const action = button('', () => chat.run ? chat.run.stop() : submit(direct()), 'primary chat-send')
    const preview = button('Preview', () => submit(), 'quiet')
    const addKey = button('Add a key', () => ctx.go('settings', { section: 'ai' }), 'quiet')
    const costs = element('p', '', 'hint chat-costs')
    function direct() {
      const choice = reviewChoice(ctx, chat.photos.length ? 'photos' : 'text')
      // Never send directly before the choices made earlier are known.
      return settings.loaded && choice.skip && session.key && !session.stale ? choice : null
    }
    function showNotice(text = chat.notice) {
      notice.textContent = chat.notice = text
    }
    function submit(approval) {
      if (chat.run || !page.contains(action)) return
      if (!current()) return compose()
      if (!input.value.trim()) return input.focus()
      if (rejectKey()) return
      if (input.value.length > MAX_QUESTION) return showNotice('Shorten your question to ' + MAX_QUESTION.toLocaleString('en-US') + ' characters.')
      chat.draft = input.value
      if (followPhotos()) return compose('question')
      send(approval)
    }
    function rejectKey() {
      if (!/sk-[a-zA-Z0-9_-]{20,}/.test(input.value)) return false
      input.value = chat.draft = ''
      showNotice('That looked like an OpenAI key, so it was removed. Add it in Settings → AI → AI key & model.')
      refresh()
      return true
    }
    input.addEventListener('input', () => {
      if (!page.contains(input) || rejectKey()) return
      chat.draft = input.value
      if (chat.notice && !chat.run) showNotice('')
      refresh()
    })

    const picker = photoPicker({ ctx, dialog: sheet('Photos'), look: session.photoLook ??= {}, url: photoURL,
      get: () => chat.photos, set(photos) { chat.photos = photos; showNotice(''); refresh() } })
    const context = contextSheet()
    const controls = element('div', '', 'chat-controls')
    controls.append(tool('photo', 'Photos', picker.open), tool('context', 'What to share', context.open), action)
    // One quiet line for photos the conversation already shows.
    const along = element('div', '', 'chat-along')
    const alongText = element('span')
    const alongSwitch = button('', () => {
      const going = chat.photos.filter(photo => seen.has(photo.source))
      chat.photos = going.length ? chat.photos.filter(photo => !going.includes(photo)) : earlierPhotos()
      refresh()
    }, 'quiet')
    along.append(icon('photo'), alongText, alongSwitch)
    // The photos of the latest question that had any, as the journal has them now.
    function earlierPhotos() {
      const turn = chat.turns.findLast(item => item.photos.length)
      if (!turn) return null
      const sent = chat.sent.get(turn.id)
      if (!sent) return turn.photos.map(find).filter(Boolean)
      const choices = photoChoices(ctx.get())
      return sent.map(({ source }) => choices.find(photo => photo.source === source)).filter(Boolean)
    }
    let shownStrip
    composer.append(strip, stripNote, along, input, controls)
    const footer = element('div', '', 'chat-note')
    footer.append(costs, preview, addKey)

    function refresh() {
      if (view?.refresh !== refresh) return
      keepDraft()
      const running = !!chat.run
      const kind = chat.photos.length
      const sending = direct()
      action.replaceChildren(icon(running ? 'stop' : 'send'))
      label(action, running ? 'Stop' : sending ? 'Send to OpenAI' : 'Review before sending')
      action.disabled = !running && !input.value.trim()
      openHistory.disabled = fresh.disabled = running
      openHistory.title = fresh.title = running ? 'Stop the reply first' : ''
      // Keep its place while typing and during a reply, so the send button stays put.
      preview.hidden = !sending
      preview.disabled = running || !input.value.trim()
      const request = buildRequest(input.value)
      const limit = costLimit(estimateCost(request, settings.model))
      setup.hidden = !!session.key || kind > 0
      // With photos attached the card would push them away.
      addKey.hidden = !!session.key || !setup.hidden && !chat.turns.length
      setupCost.textContent = 'OpenAI charges your account for each question. Each costs ' + limit + ' with ' + MODELS[settings.model][0] +
        '. Photos and long chats add a little. The rest of Hair Stills works without a key.'
      costs.textContent = (sending ? 'Goes straight to OpenAI. ' + (request.unseen && !running ? 'The AI won’t see earlier messages. ' : '') : 'You check it first. ') +
        'Costs ' + limit + ' (' + MODELS[settings.model][0] + ').' + (session.key ? '' : ' Needs an OpenAI key.')
      const added = attached().filter(photo => !seen.has(photo.source))
      const going = kind - added.length
      const earlier = kind ? null : earlierPhotos()
      along.hidden = !going && !earlier
      along.classList.toggle('chat-off', !going)
      const one = (going || earlier?.length) === 1
      alongText.textContent = going ? added.length ? count(going, 'earlier photo') + ' go' + (one ? 'es' : '') + ' along too' : 'Your ' + (one ? 'photo goes' : going + ' photos go') + ' along'
        : earlier?.length ? 'Your earlier ' + (one ? 'photo doesn’t' : 'photos don’t') + ' go along' : 'Earlier photos were not found in your journal'
      alongSwitch.hidden = !going && !earlier?.length
      alongSwitch.textContent = going ? 'Leave out' : one ? 'Send it along' : 'Send them along'
      strip.hidden = stripNote.hidden = !added.length
      // Typing refreshes the page often. Draw the pictures only when they change.
      const drawn = JSON.stringify(added.map(photo => [photo.id, photoCaption(photo)]))
      if (drawn !== shownStrip) strip.replaceChildren(...added.map(photo => {
        const item = element('figure')
        const image = element('img')
        image.src = photoURL(photo)
        image.alt = ''
        showPhoto(image, photo, drawing.signal)
        const remove = button('×', () => {
          chat.photos = chat.photos.filter(row => row.id !== photo.id)
          showNotice('')
          refresh()
          ;(strip.children[0]?.children[2] ?? input).focus()
        }, 'chat-remove')
        label(remove, 'Remove ' + photoCaption(photo))
        const caption = element('figcaption')
        caption.append(element('span', photo.ref + ' · ' + photo.viewName), element('span', photo.title, 'chat-taken'))
        item.append(image, caption, remove)
        return item
      }))
      shownStrip = drawn
      stripNote.textContent = 'Cropped copies are sent, also with your follow-up questions.' +
        (kind && !chat.details && (checkInDetails(ctx.get(), attached()).some(row => row.lengthCm !== undefined || row.lengthsCm || row.notes) || eventDetails(ctx.get(), attached()).length)
          ? ' Your recorded lengths, notes and events stay here. Tap What to share to include them.' : '')
      const on = chat.temporary !== false
      temporary.disabled = !data || !history
      temporary.setAttribute('aria-pressed', String(on))
      temporary.title = history === undefined ? 'Checking saved chats…' : on ? 'Temporary chat is on. This chat clears when you lock or reload.'
        : 'Temporary chat is off. This chat is saved on this device, without photos.'
      // Until someone has saved a chat, say what temporary means before they write.
      firstNote.hidden = !history || !!history.limit || !on
      problem.textContent = history === null ? 'This browser could not open saved chats, so this chat is temporary.' :
        chat.temporary === false && session.draftFailed ? 'Your messages are saved, but this unfinished question could not be. Send it or copy it before you leave.' : ''
      problem.hidden = !problem.textContent
    }

    function contextSheet() {
      const dialog = sheet('What to share')
      const body = element('div', '', 'stack')
      dialog.append(body)
      return { dialog, open() {
        const answered = chat.turns.filter(turn => turn.answer).length
        const { label: earlier } = selectField('Earlier messages to send', EARLIER.map(n => [String(n), n ? 'Latest ' + count(n, 'question') + ' and repl' + (n === 1 ? 'y' : 'ies') : 'None']),
          String(settings.earlier), value => {
            settings.earlier = Number(value)
            keepSettings()
            refresh()
          })
        const details = checkbox('Send check-in details', chat.details, value => {
          chat.details = value
          refresh()
        })
        details.caption.append(element('small', 'Dry or wet hair, hair length and notes of the photos you attach, plus haircuts, products and other events between their dates.', 'hint'))
        body.replaceChildren(element('p', 'What goes to OpenAI with your question, besides the photos you attach. The review shows all of it.', 'hint'),
          earlier, element('p', answered ? count(answered, 'reply').replace('replys', 'replies') + ' in this chat so far. Follow-up questions need earlier messages to make sense.'
            : 'Follow-up questions need earlier messages to make sense.', 'hint'),
          details.label, element('h3', 'Model for Chat'), modelFields(settings, () => {
            keepSettings()
            refresh()
          }),
          element('p', 'Kept for Chat on this device, like the number of earlier messages. Settings has the default model for all AI features.', 'hint'))
        dialog.showModal()
      } }
    }

    view = { refresh, showNotice, items, thread, live,
      get drawer() { return openHistory.disabled ? null : drawer } }
    page.replaceChildren(header, problem, thread, notice, live, composer, footer, historySheet, restart, picker.dialog, context.dialog)
    refresh()
    showNotice()
    // Focusing the field would raise a phone keyboard over the reply.
    if (focus === 'reply') items.get(chat.turns.at(-1)).node.focus({ preventScroll: true })
    else if (focus === 'question') input.focus()
    else if (focus === 'notice') {
      notice.tabIndex = -1
      notice.focus({ preventScroll: true })
    }
    if (chat.turns.length) thread.scrollTop = thread.scrollHeight
  }

  function send(approval) {
    const target = chat
    const request = buildRequest(target.draft)
    const controller = new AbortController()
    const turn = { id: crypto.randomUUID(), at: minute(), status: 'waiting', question: request.question, answer: '',
      photos: request.photos.map(photoCaption), usage: '' }
    // A reply belongs to the unlocked journal, so it can finish while the
    // person looks at another page. Locking or switching accounts ends it.
    const owned = () => !data?.signal?.aborted && ctx.aiSession?.readAI?.() === session && session.account === ctx.drive?.connection?.accountId
    let end, quiet
    // Reasoning can take a while before the first word.
    function watch() {
      clearTimeout(quiet)
      quiet = setTimeout(() => {
        controller.abort()
        settle('failed', 'quiet')
      }, 180_000)
    }
    function settle(status, reason) {
      if (target.run !== run) return
      target.run = null
      clearTimeout(quiet)
      end?.()
      data?.signal?.removeEventListener('abort', lock)
      if (!owned()) return
      turn.status = status
      if (reason) turn.reason = reason
      void persist(target)
      // Nothing arrived, so the question and its photos come back for another
      // try. A new draft in the box stays, and the message offers it instead.
      if (status === 'failed' && !turn.answer.trim() && !target.draft.trim()) {
        takeBack(target, turn)
        target.notice = outcomeText(turn) + ' Your question ' + (turn.photos.length ? 'and ' + (turn.photos.length === 1 ? 'photo' : 'photos') + ' are' : 'is') + ' back in the box.'
      }
      session.chatView?.(target, turn, true)
    }
    const lock = () => {
      controller.abort()
      settle('stopped')
    }
    const run = {
      signal: controller.signal,
      stop() {
        controller.abort()
        settle('stopped')
      },
      onText(text) {
        if (target.run !== run || !owned()) return
        watch()
        turn.answer = text
        session.chatView?.(target, turn)
      },
      onUsage(usage, model, complete) {
        turn.usage = usageSummary(usage, model, MAX_OUTPUT)
        if (owned()) complete(turn.usage)
      },
      onDone({ cut }) { settle(cut ? 'cut' : 'done') },
      onError(error) {
        settle('failed', error.reason)
      },
    }
    review = openReview({
      page, ctx, session, settings, request, framing: settings.framing, approval, saves: target.temporary === false, run,
      // A crop outlasts a refresh, like the question and photo it belongs to.
      onPrepared: keepSettings,
      onCancel(message) {
        review = null
        ctx.onBack?.(null)
        keepSettings()
        target.notice = message
        if (active) compose('question')
      },
      onStart(copies) {
        review = null
        ctx.onBack?.(null)
        keepSettings()
        target.run = run
        target.turns.push(turn)
        // The conversation shows these copies. One that went before is kept once.
        const before = [...target.sent.values()].flat()
        if (request.photos.length) target.sent.set(turn.id, request.photos.map(({ ref, source }) => {
          const copy = copies.get(ref)
          return { source, copy: before.find(item => item.copy === copy)?.copy ?? copy }
        }))
        target.draft = target.notice = ''
        watch()
        end = ctx.beginTask?.()
        data?.signal?.addEventListener('abort', lock, { once: true })
        // Keep the question even if the journal locks before a reply.
        void persist(target)
        if (active) compose('reply')
      },
    })
    view = null
    page.className = 'stack chat-page'
    if (review) ctx.onBack?.(() => review?.cancel())
  }

  // The latest mounted view draws replies, including one that began earlier.
  const draw = session.chatView = (target, turn, finished) => {
    if (!active || target !== chat || !view) return
    if (!chat.turns.includes(turn)) {
      // The question went back to the box. Wait for an open sheet first.
      const open = page.querySelector?.('dialog[open]')
      if (!open) return compose('notice')
      view.refresh()
      open.addEventListener('close', () => { if (active && target === chat && !chat.run && !review) compose('notice') }, { once: true })
      return
    }
    const { thread, items } = view
    const near = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80
    const item = items.get(turn)
    item?.update()
    // Follow the reply until its question reaches the top, so it reads from the start.
    // Where pictures would take much of the space, stop at the question instead.
    const start = item && (item.question.offsetTop - item.node.offsetTop > thread.clientHeight * 0.4 ? item.question : item.node)
    if (near && item) thread.scrollTop = Math.min(thread.scrollHeight, start.offsetTop - thread.offsetTop - 5)
    if (!finished) return
    view.live.textContent = turn.status === 'done' ? 'Reply finished.' : outcomeText(turn)
    view.refresh()
  }

  function escape(event) {
    if (event.key === 'Escape' && review) {
      event.preventDefault()
      review.cancel()
    }
  }
  function cleanup() {
    if (!active) return
    active = false
    drawing.abort()
    review?.close()
    if (session.chatView === draw) delete session.chatView
    listening.abort()
    for (const url of urls.values()) URL.revokeObjectURL(url)
    page.remove()
  }
  const listening = new AbortController()
  const { signal } = listening
  ctx.signal?.addEventListener('abort', cleanup, { signal })
  for (const name of ['conversations', 'chats']) data?.events?.addEventListener(name, syncHistory, { signal })
  document.addEventListener('keydown', escape, { signal })
  followSwipe(page, () => view?.drawer, signal)
  receive(ctx.options)
  compose()
  ctx.onJournalChange?.(() => {
    if (!view || !current()) return
    if (followPhotos()) view.showNotice()
    view.refresh()
  })
  return cleanup
}

// The sample has no provider. It plays a fixed conversation instead of
// pretending to answer whatever someone types.
function mountSample(root, ctx) {
  const page = element('div', '', 'chat-page chat-composing')
  root.append(page)
  let shown = 0
  const urls = new Map()
  const photoURL = photo => {
    if (!urls.has(photo.id)) urls.set(photo.id, URL.createObjectURL(photo.blob))
    return urls.get(photo.id)
  }
  const pictures = splitPhotos(sampleTurns, new Map(), photoFinder(ctx.get()))
  function draw() {
    const thread = element('div', '', 'chat-thread')
    thread.setAttribute('role', 'region')
    thread.setAttribute('aria-label', 'Example conversation')
    thread.tabIndex = 0
    for (const turn of sampleTurns.slice(0, shown)) thread.append(exchange({ ...turn, status: 'done', demo: true }, null,
      turn.photos.length ? messagePhotos({ ...pictures.get(turn), sample: true, url: photoURL, signal: ctx.signal,
        enlarge: (items, index) => showGallery(page, ctx, 'Photos in this message', items, index) }) : null).node)
    if (!shown) {
      const welcome = element('div', '', 'chat-welcome')
      const illustration = element('img')
      illustration.src = './chat-camera.png'
      illustration.alt = ''
      welcome.append(illustration, element('h1', 'See how Chat works'),
        element('p', 'In your own journal you can ask anything about your photos. This example shows a conversation written in advance. Nothing is sent.'))
      thread.append(welcome)
    }
    const next = sampleTurns[shown]
    const actions = element('div', '', 'chat-example')
    actions.append(element('p', next ? (shown ? 'Follow up' : 'Tap a question to see an example reply') : 'That’s the whole example.', 'hint'),
      button(next ? next.question : 'Start over', () => {
        shown = next ? shown + 1 : 0
        draw()
      }, next ? 'primary' : ''))
    page.replaceChildren(thread, actions, element('p',
      'In your own journal, Chat needs an OpenAI key. It works like a password for your OpenAI account, which OpenAI charges for each question.', 'hint chat-example-note'))
    if (!shown) return
    const last = thread.children[shown - 1]
    last.focus({ preventScroll: true })
    thread.scrollTop = last.offsetTop - thread.offsetTop
  }
  function cleanup() {
    ctx.signal?.removeEventListener('abort', cleanup)
    for (const url of urls.values()) URL.revokeObjectURL(url)
    page.remove()
  }
  ctx.signal?.addEventListener('abort', cleanup, { once: true })
  draw()
  return cleanup
}
