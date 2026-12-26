import { newPasswordFields } from './new-password-fields.mjs'
import { placeProblem } from './password-reveal.mjs'

// One setup form for browser-only and Drive journals. The host owns the
// lifetime and performs the storage operation only after explicit submission.
export function mountPassword(container, { signal, onReady, action = 'Create journal', disclosure, copy = false, failureMessage, offerCounts = false }) {
  if (signal?.aborted) return () => {}
  const element = (tag, text = '', className = '') => {
    const node = (container.ownerDocument ?? document).createElement(tag)
    node.className = className
    node.textContent = text
    return node
  }
  const form = element('form', '', 'stack')
  // The shared check explains every problem in the page.
  form.noValidate = true
  const submit = element('button', action, 'primary')
  submit.type = 'submit'
  const fields = newPasswordFields(container.ownerDocument ?? document, {
    id: 'password', title: copy ? 'Password for this copy' : 'Password', repeatId: 'repeat', repeatTitle: 'Confirm password', submit,
    restarted: () => { status.hidden = true },
  })
  const status = element('p', '', 'problem')
  status.setAttribute('role', 'alert')
  status.hidden = true
  form.append(...fields.nodes)
  if (disclosure) form.append(element('p', disclosure, 'hint'))
  let skip
  if (offerCounts && !copy) {
    const label = element('label', '', 'hm-remember')
    skip = element('input')
    skip.type = 'checkbox'
    skip.id = 'skip-counts'
    const description = element('span', 'Skip basic usage counts')
    description.append(element('small', 'In parts of the US, OpenDoers counts visits and feature use by default. No photos, journal details or IDs. Change this in Settings → Who can see your data.'))
    label.append(skip, description)
    form.append(label)
  }
  form.append(status, submit)
  container.replaceChildren(form)
  let closed = false

  function cleanup() {
    if (closed) return
    closed = true
    fields.clear()
    form.onsubmit = form.oninput = null
    form.remove()
    signal?.removeEventListener('abort', cleanup)
  }
  function problem(message, field) {
    status.textContent = message
    status.hidden = false
    placeProblem(status, field)
  }
  signal?.addEventListener('abort', cleanup, { once: true })
  form.oninput = () => { status.hidden = true }
  form.onsubmit = async event => {
    event.preventDefault()
    if (closed || submit.disabled) return
    const wrong = fields.check()
    if (wrong) return problem(wrong.message, wrong.input)
    status.hidden = true
    submit.textContent = copy ? 'Preparing encrypted copy…' : 'Creating journal…'
    submit.disabled = true
    fields.disable(true)
    if (skip) skip.disabled = true
    try {
      await onReady(fields.password.value, skip?.checked)
      cleanup()
    } catch (error) {
      if (closed) return
      submit.disabled = false
      fields.disable(false)
      if (skip) skip.disabled = false
      submit.textContent = action
      problem(failureMessage?.(error) || (copy ? 'Couldn’t prepare this copy. Reopen Settings and try again.'
        : 'Couldn’t create this journal. Check your storage and try again.'), fields.password)
    }
  }
  return cleanup
}
