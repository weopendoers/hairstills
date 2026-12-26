import { button, checkbox, element } from './ai-ui.mjs'

export class ReviewError extends Error {}

export const reviewGroups = {
  text: 'Text chat',
  photos: 'Chat with photos',
  analysis: 'AI review and follow-ups',
}

// Only a random approval ID is stored. A reset followed by a new approval
// must not revive a send that was waiting on an older approval.
export function reviewChoice(ctx, group) {
  const id = ctx.vault?.storageId
  const key = !ctx.demo && id && 'hair-stills-review-v1-openai-' + group + '-' + id
  function read() {
    if (!key || ctx.signal?.aborted || ctx.vault.storageId !== id) return null
    try {
      const value = localStorage.getItem(key)
      return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value) ? value : null
    } catch { return null }
  }
  const approval = read()
  return {
    label: reviewGroups[group], available: !!key, skip: !!approval,
    current: () => !!approval && read() === approval,
    check() {
      if (!this.current()) throw new ReviewError('Review settings changed. Check this request before sending.')
    },
    remember() {
      if (!key || ctx.signal?.aborted || ctx.vault.storageId !== id) throw new ReviewError('Reopen your journal.')
      try {
        const value = crypto.randomUUID()
        localStorage.setItem(key, value)
        if (read() === value) return
      } catch { /* Keep the review open for a one-time send. */ }
      throw new ReviewError('Could not save your choice. Leave “Don’t ask again” unchecked to send once.')
    },
    restore() {
      if (!key || ctx.signal?.aborted || ctx.vault.storageId !== id) return false
      try {
        localStorage.removeItem(key)
        return localStorage.getItem(key) === null
      } catch { return false }
    },
  }
}

export function rememberReview(parent, choice, explanation) {
  if (!choice.available || choice.skip) return
  const field = checkbox('Don’t ask again for ' + choice.label.replace(/^[A-Z](?=[a-z])/, letter => letter.toLowerCase()), false, () => {})
  field.caption.append(element('small', explanation + ' Change this in Settings → AI → Review before sending.', 'hint'))
  parent.append(field.label)
  return field.input
}

// Keep the regular request builder, validation and recovery screen. Never
// resume a direct send after an interruption or a failed photo preparation.
export async function sendDirect(page, stage, current, send, stop) {
  const review = [...page.children]
  const status = element('p', 'Preparing request…', 'ai-status')
  status.setAttribute('role', 'status')
  const cancel = button('Stop waiting', stop)
  page.replaceChildren(status, cancel)
  cancel.focus()
  stage.reveal = () => {
    if (!current() || !page.contains(cancel)) return
    page.replaceChildren(...review)
    if (!stage.photoIssue.hidden) stage.photoIssue.focus()
    else {
      stage.status.tabIndex = -1
      stage.status.focus()
    }
  }
  const { signal } = stage.controller
  const hide = () => { if (current() && document.hidden && !stage.dispatched) stop() }
  document.addEventListener('visibilitychange', hide, { signal })
  await stage.ready
  if (!current()) return
  document.removeEventListener('visibilitychange', hide)
  if (document.hidden) return stop()
  status.textContent = 'Sending to OpenAI…'
  await send()
  stage.reveal()
}
