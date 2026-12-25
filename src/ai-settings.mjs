import { EFFORTS, KEY_PATTERN, MODELS } from './ai-provider.mjs'
import { button, element, selectField } from './ai-ui.mjs'

// Only the unlocked journal owns this handle. Keep its contents out of JSON.
function makeSession(account, demo) {
  const state = { account, demo, model: 'gpt-6.2-sol', effort: 'medium', usage: [], events: new EventTarget() }
  return () => state
}

export function clearAISession(session) {
  const state = session?.readAI?.()
  if (!state) return
  state.disconnect?.()
  delete state.key
  delete state.chat
  state.usage.length = 0
  delete session.readAI
}

export function sessionFor(ctx) {
  const session = ctx.aiSession ??= {}
  const account = ctx.drive?.connection?.accountId
  const previous = session.readAI?.()
  if (!previous || previous.account !== account || previous.demo !== ctx.demo) {
    clearAISession(session)
    session.readAI = makeSession(account, ctx.demo)
  }
  return session.readAI()
}

function invalidateKey(state) {
  state.keyRevision = Symbol()
  delete state.key
  state.device = false
  state.stale = true
  state.events.dispatchEvent(new Event('change'))
}

// Load only on entry to AI or Settings. Opening the manual journal and
// capturing a photo never wait for optional device settings.
export async function prepareAI(ctx) {
  const data = ctx.privateData
  if (ctx.demo || !data?.aiKey) return
  const state = sessionFor(ctx)
  if (!state.disconnect) {
    const changed = () => {
      if (!state.key || state.device) invalidateKey(state)
    }
    data.events.addEventListener('ai-key', changed)
    state.disconnect = () => data.events.removeEventListener('ai-key', changed)
  }
  await state.saving
  await state.defaultsWrite
  if (!isCurrent(ctx, state)) return
  const ticket = state.keyRevision
  const [defaults, key] = await Promise.all([
    data.aiDefaults.read().catch(() => null),
    data.aiKey.read().catch(() => null),
  ])
  if (!isCurrent(ctx, state) || state.keyRevision !== ticket) return
  state.defaultsRevision = defaults?.revision
  if (defaults?.value) {
    const { model, effort } = defaults.value
    if (typeof model === 'string' && Object.hasOwn(MODELS, model)) state.model = model
    if (EFFORTS.includes(effort)) state.effort = effort
  }
  if (state.key && !state.device) {
    state.stale = !!key?.value || !!key?.damaged
    return
  }
  state.stale = false
  state.keyUnavailable = !key
  state.savedRevision = key?.revision
  state.keyDamaged = key?.damaged || (key?.value != null &&
    !(typeof key.value === 'string' && KEY_PATTERN.test(key.value)))
  state.device = !!key?.value && !state.keyDamaged
  state.keyRevision = Symbol()
  if (state.device) state.key = key.value
  else delete state.key
}

function requestCount(state) {
  const n = state.usage.length
  return (n === 20 ? '20+' : n) + (n === 1 ? ' request' : ' requests')
}

export function aiSummary(ctx) {
  const state = sessionFor(ctx)
  const status = state.stale || state.keyDamaged || state.keyUnavailable ? 'Check key' :
    state.device ? 'Key saved here' : state.key ? 'Session key' : 'No key'
  return { status, model: MODELS[state.model][0], usage: requestCount(state) }
}

export function isCurrent(ctx, state) {
  return !ctx.signal?.aborted && ctx.aiSession?.readAI?.() === state &&
    state.account === ctx.drive?.connection?.accountId && state.demo === ctx.demo
}

export function trackRequest(ctx, feature, model) {
  const state = sessionFor(ctx)
  const entry = { feature, model, usage: '' }
  state.usage.unshift(entry)
  state.usage.length = Math.min(state.usage.length, 20)
  return usage => { entry.usage = usage }
}

function pricing(model, limit) {
  const [, input, output, cached] = MODELS[model]
  return 'Reference USD per million tokens · $' + input.toFixed(2) + ' input · $' +
    cached.toFixed(2) + ' cached input · $' + output.toFixed(2) + ' output.' +
    (limit ? ' Up to $' + (limit * output / 1_000_000).toFixed(4) +
      ' for output at these rates, plus input. Images add input tokens.' : '')
}

function policies() {
  const links = element('p', '', 'ai-policy')
  for (const [title, href] of [
    ['API pricing', 'https://openai.com/api/pricing/'],
    ['API data policies', 'https://platform.openai.com/docs/guides/your-data'],
    ['Check usage', 'https://platform.openai.com/usage'],
  ]) {
    const link = element('a', title)
    Object.assign(link, { href, target: '_blank', rel: 'noopener noreferrer', referrerPolicy: 'no-referrer' })
    links.append(link)
  }
  return links
}

export function modelFields(values, onChange) {
  const node = element('div', '', 'ai-settings')
  const model = selectField('Model', Object.entries(MODELS).map(([id, [name]]) => [id, name]),
    values.model, value => { values.model = value; onChange() })
  const effort = selectField('Reasoning', EFFORTS.map(value => [value, value[0].toUpperCase() + value.slice(1)]),
    values.effort, value => { values.effort = value; onChange() })
  node.append(model.label, effort.label)
  return node
}

function keyField() {
  const label = element('label', '', 'ai-field')
  const key = element('input')
  Object.assign(key, { type: 'password', placeholder: 'sk-…', autocomplete: 'off',
    autocapitalize: 'off', spellcheck: false, maxLength: 453 })
  label.append(element('span', 'OpenAI project key'), key)
  return { label, key }
}

export function mountAISettings(root, ctx) {
  if (ctx.signal?.aborted) return () => {}
  const section = element('section', '', 'ai-panel')
  if (ctx.demo) section.append(element('p', 'Sample replies and reports run on this device. No key or API charges.'))
  root.append(section)
  const state = sessionFor(ctx)
  const { label, key } = keyField()
  let active = true
  function cleanup() {
    active = false
    state.events.removeEventListener('change', refresh)
    key.value = ''
    section.remove()
    ctx.signal?.removeEventListener('abort', cleanup)
  }
  ctx.signal?.addEventListener('abort', cleanup, { once: true })
  if (ctx.demo) return cleanup

  const status = element('p', '', 'ai-status')
  status.setAttribute('role', 'status')
  const data = ctx.privateData
  const valid = () => active && isCurrent(ctx, state)
  const remember = button('Use until lock', () => add(false), 'primary')
  const save = button('Save on this device', () => add(true))
  const forget = button('Clear key', () => {
    if (!valid() || state.saving) return
    if (state.device || state.keyDamaged) return storeKey(null)
    setKey(null, false)
  })
  const warning = element('p',
    'Saving encrypts the key for this journal in this browser. Anyone who unlocks it here can use the key. It stays out of backups, exports and sync.', 'hint')
  function add(device) {
    if (!valid() || state.saving || state.device) return
    const value = state.key || key.value.trim()
    if (!KEY_PATTERN.test(value)) {
      status.textContent = 'Enter a dedicated OpenAI project key.'
      key.focus()
      return
    }
    if (device) storeKey(value)
    else setKey(value, false)
  }
  function setKey(value, device) {
    if (value) state.key = value
    else delete state.key
    state.device = device
    state.keyRevision = Symbol()
    key.value = ''
    state.events.dispatchEvent(new Event('change'))
    if (valid()) (value ? forget : key).focus()
  }
  function storeKey(value) {
    if (!data?.aiKey || state.stale || state.keyUnavailable) return
    const ticket = state.keyRevision
    const end = ctx.beginTask?.()
    state.saving = data.aiKey.save(state.savedRevision, value).then(revision => {
      if (ctx.aiSession.readAI?.() !== state || ticket !== state.keyRevision) return
      state.savedRevision = revision
      state.keyDamaged = false
      busy(false)
      setKey(value, !!value)
    }).catch(error => {
      if (error.code === 'CHANGED') invalidateKey(state)
      if (valid()) status.textContent = 'Key change failed. Reopen Provider & model and try again.'
    }).finally(() => {
      delete state.saving
      end?.()
      if (valid()) busy(false)
    })
    busy(true)
    status.textContent = value ? 'Saving key…' : 'Clearing key…'
  }
  function busy(value) {
    key.disabled = save.disabled = forget.disabled = remember.disabled = value
  }
  const reload = button('Check saved key', () => {
    if (valid()) ctx.go('settings', { section: 'ai' })
  })
  function refresh() {
    if (!valid()) return
    label.hidden = remember.hidden = !!state.key || !!state.keyDamaged
    warning.hidden = save.hidden = state.device || state.keyDamaged || !data?.aiKey || state.keyUnavailable || state.stale
    reload.hidden = !!state.key || !(state.stale || state.keyUnavailable)
    forget.hidden = !state.key && !state.keyDamaged
    status.textContent = state.stale && !state.key ? 'Key changed in another tab. Check the saved key before continuing.' :
      state.keyDamaged ? 'Saved key unreadable. Clear it before saving another.' :
      state.device ? 'Key saved here. Available each time you unlock this journal.' :
      state.key ? 'Key in memory until you lock, reload or switch accounts.' :
      state.keyUnavailable ? 'Could not check saved keys. Reopen Settings to try again.' :
      'No key added. You can also enter a key once during review.'
  }
  state.events.addEventListener('change', refresh)
  refresh()
  const saved = element('p', '', 'hint')
  saved.setAttribute('role', 'status')
  const fields = modelFields(state, () => {
    state.events.dispatchEvent(new Event('change'))
    if (!data?.aiDefaults) return
    const { model, effort } = state
    const end = ctx.beginTask?.()
    saved.textContent = 'Saving defaults…'
    const job = state.defaultsWrite = Promise.resolve(state.defaultsWrite).then(async () => {
      if (ctx.aiSession.readAI?.() !== state) return
      state.defaultsRevision = await data.aiDefaults.save(state.defaultsRevision, { model, effort })
      if (valid() && state.defaultsWrite === job) saved.textContent = 'Defaults saved in this browser.'
    }).catch(() => {
      if (valid()) saved.textContent = 'Could not save defaults. Reopen Settings and try again.'
    }).finally(() => end?.())
  })
  const actions = element('div', '', 'row ai-key-actions')
  actions.append(remember, save, forget)
  section.append(status, reload, label, warning, actions,
    element('p', 'Adding a key sends nothing. A compromised page or extension can read it while unlocked. OpenAI may charge for requests.', 'hint'),
    element('h3', 'Chat and photo defaults'), fields, saved)
  return cleanup
}

export function mountAIUsage(root, ctx) {
  const state = sessionFor(ctx)
  const usage = element('details', '', 'ai-details')
  usage.append(element('summary', 'Usage · ' + requestCount(state) + ' since unlock'))
  if (state.usage.length === 20) usage.append(element('p', 'Showing the latest 20 requests.', 'hint'))
  if (!state.usage.length) usage.append(element('p', 'No requests yet.'))
  for (const { feature, model, usage: summary } of state.usage)
    usage.append(element('p', feature + ' · ' + MODELS[model][0] + ' · ' + (summary || 'Usage unknown. Check OpenAI billing.'), 'hint'))
  const rates = element('p', pricing(state.model), 'ai-cost hint')
  const billing = element('details', '', 'ai-details')
  billing.append(element('summary', 'Pricing and data policies'), rates, policies())
  root.append(element('p', 'OpenAI · ' + MODELS[state.model][0]),
    element('p', 'Estimates use reference rates. Check OpenAI billing for actual charges, including any failed or stopped requests.', 'hint'),
    usage, billing)
}

export function reviewControls(ctx, values, limit, change, keyChanged) {
  const node = element('div', '', 'ai-panel')
  const state = sessionFor(ctx)
  const { keyRevision } = state
  let sessionKey = !!state.key
  const { label, key } = keyField()
  const cost = element('p', pricing(values.model, limit), 'ai-cost hint')
  const refresh = () => {
    cost.textContent = pricing(values.model, limit)
    change(values)
  }
  const keyStatus = element('p', state.device ? 'Using the key saved in this browser.' : 'Using your session key.', 'hint')
  const alternate = button('Use another key once', changeKey)
  function changeKey() {
    if (!current()) return
    if (sessionKey) {
      sessionKey = false
      alternate.remove()
      keyStatus.textContent = 'Enter a key for this request only. Your other key stays unchanged.'
      node.append(label)
    }
    clear()
    keyChanged()
    key.focus()
  }
  key.addEventListener('input', keyChanged)
  if (!ctx.demo) {
    node.append(modelFields(values, refresh), cost,
      element('p', 'Hair Stills requests store: false. OpenAI may retain data under its API policies. Rates can change. Check billing even after a failed or stopped request.', 'hint'),
      policies())
    if (sessionKey) node.append(keyStatus, alternate)
    else {
      keyStatus.textContent = state.keyUnavailable || state.keyDamaged || state.stale ?
        'Could not load a saved key. Enter a key once or check AI settings.' :
        'This key is used once. Open Provider & model to keep a key.'
      node.append(label, keyStatus)
    }
  }
  const current = () => isCurrent(ctx, state) && state.keyRevision === keyRevision
  const clear = () => { key.value = '' }
  function checkRevision() {
    if (current()) return
    clear()
    key.disabled = alternate.disabled = true
    keyStatus.textContent = 'Key changed. Reopen this review before sending.'
    if (state.stale) keyChanged()
  }
  state.events.addEventListener('change', checkRevision)
  return {
    node, current, clear, changeKey,
    dispose() {
      state.events.removeEventListener('change', checkRevision)
      clear()
    },
    async dispatch(start) {
      if (!current()) throw Error('Review the AI settings again.')
      if (!sessionKey || !state.device) return start()
      let started = false
      try {
        return await ctx.privateData.dispatchWithKey(state.savedRevision, () => {
          if (!current()) throw Error()
          started = true
          return start()
        })
      } catch (error) {
        if (started) throw error
        if (current()) invalidateKey(state)
        throw Error('Could not verify the saved key. Reopen AI settings before sending.')
      }
    },
    ready: () => current() && KEY_PATTERN.test(sessionKey ? state.key : key.value.trim()),
    take() {
      if (!current()) return ''
      const value = sessionKey ? state.key : key.value.trim()
      clear()
      return value
    },
    disable(value) { node.inert = value },
    focus() { if (!sessionKey) key.focus() },
  }
}
