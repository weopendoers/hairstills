import { EFFORTS, KEY_PATTERN, MODELS } from './ai-provider.mjs'
import { button, element, selectField } from './ai-ui.mjs'
import { usageMonth } from './private-data-store.mjs'

// Only the unlocked journal owns this handle. Keep its contents out of JSON.
function makeSession(account, demo) {
  const state = { account, demo, model: 'gpt-6.2-sol', effort: 'medium', usage: [], unsaved: [], events: new EventTarget() }
  return () => state
}

export function clearAISession(session) {
  const state = session?.readAI?.()
  if (!state) return
  state.disconnect?.()
  delete state.key
  delete state.chat
  state.unsaved.length = 0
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

// Writes run one after another, so the last choice wins. Resolves to false on failure.
export function saveDefaults(ctx, state) {
  const defaults = ctx.privateData?.aiDefaults
  if (ctx.demo || !defaults) return
  const { model, effort } = state
  const end = ctx.beginTask?.()
  return state.defaultsWrite = Promise.resolve(state.defaultsWrite).then(async () => {
    if (ctx.aiSession.readAI?.() !== state) return false
    state.defaultsRevision = await defaults.save(state.defaultsRevision, { model, effort })
    return true
  }).catch(() => false).finally(() => end?.())
}

export function aiSummary(ctx) {
  const state = sessionFor(ctx)
  const status = state.stale || state.keyDamaged || state.keyUnavailable ? 'Check key' :
    state.device ? 'Key saved here' : state.key ? 'Key until you lock' : 'No key'
  return { status, model: MODELS[state.model][0] }
}

export function isCurrent(ctx, state) {
  return !ctx.signal?.aborted && ctx.aiSession?.readAI?.() === state &&
    state.account === ctx.drive?.connection?.accountId && state.demo === ctx.demo
}

const summaryPattern = /^([\d,]+) input tokens and ([\d,]+) output tokens · estimated \$(\d+\.\d{4}) USD$/

// Convert the validated provider summary to counts and millionths of a dollar.
function readSummary(text) {
  const match = summaryPattern.exec(text ?? '')
  if (!match) return null
  const [input, output] = match.slice(1, 3).map(value => Number(value.replaceAll(',', '')))
  return { input, output, cost: Math.round(Number(match[3]) * 1_000_000) }
}

// The session copy covers browsers that cannot open private storage.
// Pass a limit in dollars when the most a request can cost is known.
export function trackRequest(ctx, feature, model, limit) {
  const state = sessionFor(ctx)
  const cap = Number.isFinite(limit) ? Math.ceil(limit * 1_000_000) : undefined
  const entry = { feature, model, usage: '', ...(cap === undefined ? {} : { limit: cap }) }
  state.usage.unshift(entry)
  state.usage.length = Math.min(state.usage.length, 20)
  const log = ctx.demo ? null : ctx.privateData?.usage
  const id = log?.begin(feature, model, cap)
  return usage => {
    entry.usage = usage
    const spent = readSummary(usage)
    if (id && spent) void log.complete(id, spent)
  }
}

function pricing(model, limit) {
  const [name, input, output, cached] = MODELS[model]
  return 'OpenAI charges for what you send and for the reply. With ' + name + ', about 750,000 words cost $' +
    input.toFixed(2) + ' to send ($' + cached.toFixed(2) + ' if sent again soon after) and $' + output.toFixed(2) +
    ' in replies. OpenAI’s price list calls that amount a million tokens. A photo counts like about 900 words.' +
    (limit ? ' The reply to this request can cost up to $' + (limit * output / 1_000_000).toFixed(4) +
      ', plus what you send.' : '')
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

// Where a model's list price stands among the others. The amounts are in pricing().
const prices = [...new Set(Object.values(MODELS).map(([, , output]) => output))].sort((a, b) => a - b)
export function priceLevel(model) {
  const place = prices.indexOf(MODELS[model][2])
  return place === 0 ? 'lowest price' : place === prices.length - 1 ? 'highest price' : place === 1 ? 'low price' : 'medium price'
}
// The names people see for how much a model works on a reply.
export const EFFORT_NAMES = { low: 'Short', medium: 'Medium', high: 'Long' }

export function modelFields(values, onChange) {
  const node = element('div', '', 'ai-settings')
  const model = selectField('Model', Object.entries(MODELS).map(([id, [name]]) => [id, name + ' · ' + priceLevel(id)]),
    values.model, value => { values.model = value; onChange() })
  const effort = selectField('Thinking time (longer can cost more)', EFFORTS.map(value => [value, EFFORT_NAMES[value]]),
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
      if (valid()) status.textContent = 'Key change failed. Reopen AI key & model and try again.'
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
  const getKey = element('p', '', 'ai-policy')
  const keyLink = element('a', 'Create a key on OpenAI’s website')
  Object.assign(keyLink, { href: 'https://platform.openai.com/api-keys', target: '_blank', rel: 'noopener noreferrer', referrerPolicy: 'no-referrer' })
  getKey.append(keyLink)
  const reload = button('Check saved key', () => {
    if (valid()) ctx.go('settings', { section: 'ai' })
  })
  function refresh() {
    if (!valid()) return
    label.hidden = getKey.hidden = remember.hidden = !!state.key || !!state.keyDamaged
    warning.hidden = save.hidden = state.device || state.keyDamaged || !data?.aiKey || state.keyUnavailable || state.stale
    reload.hidden = !!state.key || !(state.stale || state.keyUnavailable)
    forget.hidden = !state.key && !state.keyDamaged
    status.textContent = state.stale && !state.key ? 'Key changed in another tab. Check the saved key before continuing.' :
      state.keyDamaged ? 'Saved key unreadable. Clear it before saving another.' :
      state.device ? 'Key saved here. Available each time you unlock this journal. Clear it to turn AI off.' :
      state.key ? 'Key in memory until you lock, reload or switch accounts. Clear it to turn AI off.' :
      state.keyUnavailable ? 'Could not check saved keys. Reopen Settings to try again.' :
      'AI is off. Nothing is sent unless you add a key here or enter one during a review.'
  }
  state.events.addEventListener('change', refresh)
  refresh()
  const saved = element('p', '', 'hint')
  saved.setAttribute('role', 'status')
  const fields = modelFields(state, () => {
    state.events.dispatchEvent(new Event('change'))
    const job = saveDefaults(ctx, state)
    if (!job) return
    saved.textContent = 'Saving defaults…'
    void job.then(done => {
      if (!valid() || done && state.defaultsWrite !== job) return
      saved.textContent = done ? 'Defaults saved in this browser.' : 'Could not save defaults. Reopen Settings and try again.'
    })
  })
  const actions = element('div', '', 'row ai-key-actions')
  actions.append(remember, save, forget)
  section.append(element('p', 'Chat and AI review are optional and use your own OpenAI account. A key is like a password that lets Hair Stills use that account. OpenAI bills you for each request. Everything else works without one.'),
    status, reload, label, getKey, warning, actions,
    element('p', 'Adding a key sends nothing. A compromised page or extension can read it while unlocked. OpenAI may charge for requests.', 'hint'),
    element('h3', 'Chat and photo defaults'), fields, saved)
  return cleanup
}

const plural = (n, word) => n.toLocaleString('en-US') + ' ' + word + (n === 1 ? '' : 's')
const dollars = cost => '$' + (cost / 1_000_000).toFixed(cost < 995_000 ? 4 : 2)
const usedText = (spent, usage) => spent ? dollars(spent.cost) + ' · ' + plural(spent.input, 'token') + ' sent, ' +
  spent.output.toLocaleString('en-US') + ' in the reply' : usage
const modelName = model => MODELS[model]?.[0] ?? model
const monthName = month => new Date(month + '-01T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

function total(months) {
  const sum = { requests: 0, priced: 0, input: 0, output: 0, cost: 0 }
  for (const month of months) for (const name of Object.keys(sum)) sum[name] += month[name]
  return sum
}

// A missing cost is unknown, never zero.
const upTo = limit => limit === undefined ? '' : ', up to about ' + dollars(limit)
function costText({ requests, priced, cost }, limit) {
  if (!requests) return 'No requests · $0'
  const unknown = requests - priced
  return plural(requests, 'request') + ' · ' + (priced ? 'about ' + dollars(cost) : 'cost unknown' + upTo(limit)) +
    (priced && unknown ? ' plus ' + unknown + ' with unknown cost' + upTo(limit) : '')
}

// The most the unknown costs can add up to, only if every one has a limit.
function unknownLimit(sum, rows) {
  const open = rows.filter(row => row.cost === undefined)
  return open.length && open.length === sum.requests - sum.priced && open.every(row => row.limit !== undefined)
    ? open.reduce((total, row) => total + row.limit, 0) : undefined
}

function usageTotal(title, sum, rows) {
  const node = element('p', '', 'ai-usage-total')
  node.append(element('strong', title), element('span', costText(sum, unknownLimit(sum, rows))))
  return node
}

export function usageLabel({ months }) {
  const sum = total(months.filter(item => item.month === usageMonth(Date.now())))
  return sum.requests ? sum.requests + ' this month' : ''
}

export function mountAIUsage(root, ctx) {
  const state = sessionFor(ctx)
  const log = ctx.privateData?.usage
  const controller = new AbortController()
  const { signal } = controller
  const live = () => !signal.aborted && isCurrent(ctx, state)
  const body = element('div', '', 'stack')
  const status = element('p', '', 'hint')
  status.setAttribute('role', 'status')
  const billing = element('details', '', 'ai-details')
  billing.append(element('summary', 'Pricing and data policies'),
    element('p', pricing(state.model), 'ai-cost hint'), policies())
  const scope = element('p', '', 'hint')
  root.append(scope, body, status, billing)

  function sessionList() {
    scope.textContent = 'Requests since you unlocked, up to 20. This browser could not open saved usage, so locking clears this list.'
    body.replaceChildren(...(state.usage.length ? state.usage.map(({ feature, model, usage, limit }) =>
      element('p', feature + ' · ' + modelName(model) + ' · ' + (usage && usedText(readSummary(usage), usage) || 'Cost unknown' + upTo(limit) + '. Check OpenAI billing.'), 'hint')) :
      [element('p', 'No requests yet.')]))
  }

  function clearButton(label, revision, question) {
    return button(label, async () => {
      if (!live() || !confirm(question)) return
      try {
        await log.clear(revision)
        if (live()) status.textContent = 'Usage history cleared.'
      } catch (error) {
        if (!live()) return
        status.textContent = error.code === 'CHANGED' ? 'A new request was added. Review the list and try again.' :
          'Could not clear usage. Check browser storage and try again.'
        void refresh()
      }
    }, 'danger')
  }

  let version = 0
  async function refresh() {
    const request = ++version
    let saved
    try { saved = await log.read() } catch (error) {
      if (!live() || request !== version) return
      // Another tab can finish a request during decryption. Its notice repeats the read.
      if (error.code === 'CHANGED') return refresh()
      if (error.code !== 'DAMAGED') return sessionList()
      body.replaceChildren(element('p', 'Saved usage is unreadable, so new requests are not being added.', 'problem'),
        clearButton('Clear and start again', error.revision, 'Clear unreadable usage and start again? This cannot be undone.'))
      return
    }
    if (!live() || request !== version) return
    const { rows, months, revision, missed } = saved
    const month = usageMonth(Date.now())
    const inMonth = name => rows.filter(row => usageMonth(row.at) === name)
    body.replaceChildren(usageTotal('This month', total(months.filter(item => item.month === month)), inMonth(month)),
      usageTotal('All time', total(months), rows))
    if (missed) body.append(element('p', 'Some requests could not be saved here. Check OpenAI billing for the full amount.', 'problem'))
    if (!rows.length) return
    const earlier = months.filter(item => item.month !== month)
    if (earlier.length) {
      const list = element('details', '', 'ai-details')
      list.append(element('summary', 'Earlier months'), ...earlier.map(item => usageTotal(monthName(item.month), item, inMonth(item.month))))
      body.append(list)
    }
    const recent = element('details', '', 'ai-details')
    recent.append(element('summary', 'Recent requests (' + rows.length + ')'),
      ...rows.map(row => element('p', new Date(row.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) +
        ' · ' + (row.feature === 'Chat' ? 'Chat' : 'AI review') + ' · ' + modelName(row.model) + ' · ' +
        (row.cost === undefined ? 'Cost unknown' : usedText(row)) + upTo(row.limit), 'hint')))
    body.append(recent, clearButton('Clear usage history', revision,
      'Clear the totals and request list in this browser? This cannot be undone. OpenAI billing stays the same.'))
  }

  if (log) {
    scope.textContent = 'Requests from this journal in this browser. The history is encrypted and stays after you lock. Costs are estimates from list prices. Check OpenAI billing for actual charges, including failed or stopped requests.'
    log.watch(() => { if (live()) void refresh() }, signal)
    void refresh()
  } else sessionList()
  return () => controller.abort()
}

// once: a model chosen here ends with this review. Chat keeps its own choice.
export function reviewControls(ctx, values, limit, change, keyChanged, { once = false } = {}) {
  const node = element('div', '', 'ai-panel')
  const state = sessionFor(ctx)
  const { keyRevision } = state
  let sessionKey = !!state.key
  const { label, key } = keyField()
  const cost = element('p', pricing(values.model, limit), 'ai-cost hint')
  let name
  const refresh = () => {
    name?.()
    cost.textContent = pricing(values.model, limit)
    change(values)
  }
  const keyStatus = element('p', state.device ? 'Using the key saved in this browser.' : 'Using the key you entered. It clears when you lock.', 'hint')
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
  const scopeNote = element('p', '', 'hint')
  scopeNote.setAttribute('role', 'status')
  const makeDefault = button('Make this my default', () => {
    if (!current()) return
    Object.assign(state, { model: values.model, effort: values.effort })
    void saveDefaults(ctx, state)
    scope('Saved as your default for AI review and Chat.')
  }, 'quiet')
  function scope(text) {
    const changed = once && (values.model !== state.model || values.effort !== state.effort)
    makeDefault.hidden = !changed
    scopeNote.textContent = text ?? (!once ? 'Kept for Chat on this device.' : changed ? 'For this review only. Your default stays ' + MODELS[state.model][0] + ' · ' + EFFORT_NAMES[state.effort] + '.' :
      'Your default from Settings. A change here is for this review only.')
  }
  scope()
  if (!ctx.demo) {
    // The most this request can cost stands beside the send button.
    const more = element('details', '', 'ai-details')
    const chosen = element('summary')
    name = () => { chosen.textContent = 'Model and prices · ' + MODELS[values.model][0] }
    name()
    // A model that differs from the default must not hide its note.
    more.open = once && (values.model !== state.model || values.effort !== state.effort)
    more.append(chosen, modelFields(values, () => { scope(); refresh() }), scopeNote, makeDefault, cost, policies())
    node.append(more,
      element('p', 'Hair Stills asks OpenAI not to store this request. OpenAI may still keep data under its API policies. Prices can change. Check billing even after a failed or stopped request.', 'hint'))
    if (sessionKey) node.append(keyStatus, alternate)
    else {
      keyStatus.textContent = state.keyUnavailable || state.keyDamaged || state.stale ?
        'Could not load a saved key. Enter a key once or check AI settings.' :
        'This key is used once. Open AI key & model in Settings to keep a key.'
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
