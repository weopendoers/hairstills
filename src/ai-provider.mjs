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
  }
}

export async function postOpenAI(prepared, key, signal, request = fetch) {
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
  let reply
  try { reply = await response.json() } catch {
    signal?.throwIfAborted()
    throw invalidReply()
  }
  signal?.throwIfAborted()
  return reply
}
