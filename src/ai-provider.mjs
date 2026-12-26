export const OPENAI_ENDPOINT = 'https://api.openai.com/v1/responses'
export const MODELS = {
  'gpt-6.2-sol': ['GPT 6.2 Sol', 2, 10, 0.1],
  'gpt-6.1-terra': ['GPT 6.1 Terra', 1, 5, 0.05],
  'gpt-6-luna': ['GPT 6 Luna', 0.1, 0.5, 0.01],
  'gpt-6.3-astra': ['GPT 6.3 Astra', 8, 40, 0.4],
  'gpt-6.2-astra': ['GPT 6.2 Astra', 8, 40, 0.4],
}
export const EFFORTS = ['low', 'medium', 'high']
export const KEY_PATTERN = /^sk-[a-zA-Z0-9_-]{20,450}$/

export class ReplyError extends Error {}

export function invalidReply() {
  return new ReplyError('OpenAI returned an incomplete or unsupported result. No report was saved. Check usage before trying again.')
}

// Accept one completed assistant message. Some responses omit item-level
// status, but an explicit failure always overrides the outer status.
export function structuredOutput(reply) {
  if (reply?.status !== 'completed' || reply.error != null || reply.incomplete_details != null ||
      !Array.isArray(reply.output) || reply.output.some(item =>
        !['message', 'reasoning'].includes(item?.type) ||
        (Object.hasOwn(item, 'status') && item.status !== 'completed'))) throw invalidReply()
  const messages = reply.output.filter(item => item.type === 'message')
  const message = messages[0]
  if (messages.length !== 1 || (Object.hasOwn(message, 'role') && message.role !== 'assistant') ||
      !Array.isArray(message.content) || message.content.length !== 1) throw invalidReply()
  const [part] = message.content
  if (part?.type === 'refusal') throw new ReplyError('The model declined this request. Check usage before trying again.')
  if (part?.type !== 'output_text') throw invalidReply()
  return parseUniqueJSON(part.text)
}

export function parseUniqueJSON(source) {
  if (typeof source !== 'string' || source.length > 40_000) throw invalidReply()
  // Native parsing accepts duplicate keys. Check decoded names in every object
  // so escaped spellings cannot override an earlier finding.
  try {
    const parsed = JSON.parse(source)
    const objects = []
    for (const [token, quoted, colon] of source.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}]/g)) {
      if (token === '{') objects.push(new Set())
      else if (token === '}') objects.pop()
      else if (colon) {
        const names = objects.at(-1)
        const key = JSON.parse(quoted)
        if (names.has(key)) throw invalidReply()
        names.add(key)
      }
    }
    return parsed
  } catch {
    throw invalidReply()
  }
}

export function hasKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

export function usageSummary(usage, model, maxOutput) {
  const { input_tokens: input, output_tokens: output, total_tokens: total } = usage ?? {}
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0
  if (![input, output, cached, input + output].every(value => Number.isSafeInteger(value) && value >= 0) ||
    cached > input || output > maxOutput || (total != null && total !== input + output)) return ''
  const [, inputRate, outputRate, cacheRate] = MODELS[model]
  const estimate = ((input - cached) * inputRate + cached * cacheRate + output * outputRate) / 1_000_000
  return input.toLocaleString('en-US') + ' input tokens and ' + output.toLocaleString('en-US') +
    ' output tokens · estimated $' + estimate.toFixed(4) + ' USD'
}

// People see the cost. The counts behind it stay in Settings, under Usage & cost.
export function costText(usage) {
  const cost = / · estimated (\$[\d.]+) USD$/.exec(usage)?.[1]
  return cost ? 'Cost about ' + cost : usage
}

// Keep the response body and transport exceptions out of the page and logs.
export class ProviderError extends Error {
  constructor(status) {
    const message = {
      401: 'Check your OpenAI project key. The key was rejected. Enter a different key to try again.',
      403: 'OpenAI denied access. Choose a model your project can use or check project permissions.',
      429: 'OpenAI reached a rate or quota limit. Check project usage and billing before trying again.',
      offline: 'No reply arrived from OpenAI. Check your connection and API usage before trying again.',
    }[status]
    super(message || 'OpenAI could not complete the request. Check model access and API usage before trying again.')
    this.keyRejected = status === 401
    this.reason = { 401: 'key', 403: 'access', 429: 'limit', offline: 'offline' }[status]
  }
}

async function send(prepared, key, signal, request) {
  if (!KEY_PATTERN.test(key)) throw Error('Enter a dedicated OpenAI project key.')
  signal?.throwIfAborted()
  let response
  try {
    response = await request(OPENAI_ENDPOINT, {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
      referrerPolicy: 'no-referrer', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: prepared.body, signal,
    })
  } catch {
    signal?.throwIfAborted()
    throw new ProviderError('offline')
  }
  signal?.throwIfAborted()
  if (!response.ok) throw new ProviderError(response.status)
  return response
}

export async function postOpenAI(prepared, key, signal, request = fetch) {
  const response = await send(prepared, key, signal, request)
  let reply
  try { reply = await response.json() } catch {
    signal?.throwIfAborted()
    throw invalidReply()
  }
  signal?.throwIfAborted()
  return reply
}

const MAX_REPLY = 40_000
const interrupted = () => new ReplyError('The reply stopped before it was finished. OpenAI may still charge for it.')

// Server-sent events. A blank line ends an event, which can span data lines.
async function* readEvents(body, signal) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = '', data = []
  try {
    for (;;) {
      const { value, done } = await reader.read()
      signal?.throwIfAborted()
      buffer += decoder.decode(value, { stream: !done })
      if (buffer.length > 2_000_000) throw interrupted()
      const lines = buffer.split('\n')
      buffer = done ? '' : lines.pop()
      if (done) lines.push('')
      for (const raw of lines) {
        const line = raw.replace(/\r$/, '')
        if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
        else if (!line && data.length) {
          const source = data.join('\n')
          data = []
          if (source !== '[DONE]') yield JSON.parse(source)
        }
      }
      if (done) return
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

const isCommentary = item => item?.phase === 'commentary'

// Text stays provisional until the response completes. onText gets everything
// so far, onUsage the counts of a finished, cut off or failed response.
export async function streamOpenAI(prepared, key, signal, { onText, onUsage }, request = fetch) {
  const response = await send(prepared, key, signal, request)
  if (!response.body) throw interrupted()
  const hidden = new Set()
  let text = ''
  function show(value) {
    if (value.length > MAX_REPLY) throw interrupted()
    if (value === text) return
    text = value
    onText(text)
  }
  try {
    for await (const event of readEvents(response.body, signal)) {
      const { type } = event ?? {}
      if (type === 'response.output_item.added') {
        if (isCommentary(event.item)) hidden.add(event.item.id)
      } else if (type === 'response.output_text.delta' || type === 'response.refusal.delta') {
        if (typeof event.delta === 'string' && !hidden.has(event.item_id)) show(text + event.delta)
      } else if (['response.completed', 'response.incomplete', 'response.failed'].includes(type)) {
        if (event.response?.usage) onUsage(event.response.usage)
        if (type === 'response.failed') throw failure(event.response?.error)
        const parts = (Array.isArray(event.response?.output) ? event.response.output : [])
          .filter(item => item?.type === 'message' && !isCommentary(item) && Array.isArray(item.content))
          .flatMap(item => item.content.map(part => part?.type === 'output_text' ? part.text : part?.type === 'refusal' ? part.refusal : ''))
        const final = parts.filter(part => typeof part === 'string' && part).join('\n\n')
        if (final) show(final)
        if (type === 'response.incomplete') {
          if (event.response?.incomplete_details?.reason === 'max_output_tokens' && text.trim()) return { text, cut: true }
          throw interrupted()
        }
        if (!text.trim()) throw interrupted()
        return { text, cut: false }
      } else if (type === 'error') throw failure(event)
    }
  } catch (error) {
    signal?.throwIfAborted()
    // Parsing and transport details stay out of the page.
    throw error instanceof ProviderError || error instanceof ReplyError ? error : interrupted()
  }
  throw interrupted()
}

const failure = error => ['rate_limit_exceeded', 'insufficient_quota'].includes(error?.code) ? new ProviderError(429) : interrupted()
