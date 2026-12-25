import { EFFORTS, KEY_PATTERN, MODELS } from './ai-provider.mjs'
import { button, element, panel, selectField } from './ai-ui.mjs'

// Only the unlocked journal owns this handle. Keep its contents out of JSON.
function makeSession(account, demo) {
  const state = { account, demo, model: 'gpt-6.2-sol', effort: 'medium', usage: [] }
  return () => state
}

export function clearAISession(session) {
  const state = session?.readAI?.()
  if (!state) return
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

function modelFields(values, onChange) {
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
  const section = panel('AI settings', ctx.demo
    ? 'Sample replies and reports run on this device. No key or API charges.'
    : 'Chat and photo analysis use OpenAI. These defaults last until you lock, reload or switch accounts. You can adjust each request before sending.')
  root.append(section)
  const state = sessionFor(ctx)
  const { label, key } = keyField()
  let active = true
  function cleanup() {
    active = false
    key.value = ''
    section.remove()
    ctx.signal?.removeEventListener('abort', cleanup)
  }
  ctx.signal?.addEventListener('abort', cleanup, { once: true })
  if (ctx.demo) return cleanup

  const rates = element('p', pricing(state.model), 'ai-cost hint')
  const status = element('p', '', 'ai-status')
  status.setAttribute('role', 'status')
  const remember = button('Use until lock', () => {
    if (!active || !isCurrent(ctx, state)) return
    if (!KEY_PATTERN.test(key.value.trim())) {
      status.textContent = 'Enter a dedicated OpenAI project key.'
      key.focus()
      return
    }
    state.key = key.value.trim()
    state.keyRevision = Symbol()
    key.value = ''
    refresh()
    forget.focus()
  })
  const forget = button('Clear key', () => {
    if (!active) return
    delete state.key
    state.keyRevision = Symbol()
    key.value = ''
    refresh()
    key.focus()
  })
  function refresh() {
    label.hidden = remember.hidden = !!state.key
    forget.hidden = !state.key
    status.textContent = state.key ? 'Key in memory for Chat and photo analysis.' : 'No session key. Enter a key during review or add one here.'
  }
  refresh()
  const usage = element('details', '', 'ai-details')
  usage.append(element('summary', 'Usage since unlocking · last 20 requests'))
  if (!state.usage.length) usage.append(element('p', 'No requests yet.'))
  for (const { feature, model, usage: summary } of state.usage)
    usage.append(element('p', feature + ' · ' + MODELS[model][0] + ' · ' + (summary || 'Usage unknown. Check OpenAI billing.'), 'hint'))
  section.append(modelFields(state, () => { rates.textContent = pricing(state.model) }), rates,
    element('h3', 'Optional session key'),
    element('p', 'Use a dedicated, revocable project key. A browser extension or compromised page could read it. Hair Stills keeps it in memory only. Adding a key sends nothing.', 'hint'),
    status, label, remember, forget, usage, policies())
  return cleanup
}

export function reviewControls(ctx, values, limit, change, keyChanged) {
  const node = element('div', '', 'ai-panel')
  const state = sessionFor(ctx)
  const { keyRevision } = state
  const sessionKey = !!state.key
  const { label, key } = keyField()
  const cost = element('p', pricing(values.model, limit), 'ai-cost hint')
  const refresh = () => {
    cost.textContent = pricing(values.model, limit)
    change(values)
  }
  key.addEventListener('input', keyChanged)
  if (!ctx.demo) {
    node.append(modelFields(values, refresh), cost,
      element('p', 'Hair Stills requests store: false. OpenAI may retain data under its API policies. Rates can change. Check billing even after a failed or stopped request.', 'hint'),
      policies())
    if (sessionKey) node.append(element('p', 'Using your session key. Clear it in AI settings or lock your journal.', 'hint'))
    else node.append(label, element('p', 'Use a dedicated project key once here. AI settings can keep it in memory until lock.', 'hint'))
  }
  const current = () => isCurrent(ctx, state) && state.keyRevision === keyRevision
  const clear = () => { key.value = '' }
  return {
    node, current, clear,
    ready: () => current() && KEY_PATTERN.test(state.key || key.value.trim()),
    take() {
      const value = state.key || key.value.trim()
      clear()
      return value
    },
    disable(value) { node.inert = value },
    focus() { if (!sessionKey) key.focus() },
  }
}
