// One setup form for browser-only and Drive journals. The host owns the
// lifetime and performs the storage operation only after explicit submission.
export function mountPassword(container, { signal, onReady, action = 'Create journal', disclosure, copy = false, failureMessage }) {
  if (signal?.aborted) return () => {}
  const element = (tag, text = '', className = '') => {
    const node = (container.ownerDocument ?? document).createElement(tag)
    node.className = className
    node.textContent = text
    return node
  }
  const form = element('form', '', 'stack')
  function passwordField(title, id) {
    const label = element('label', title)
    const input = element('input')
    input.type = 'password'
    input.id = id
    input.autocomplete = 'new-password'
    input.required = true
    input.minLength = 6
    input.maxLength = 256
    input.autocapitalize = 'off'
    input.spellcheck = false
    label.append(input)
    form.append(label)
    return input
  }
  const password = passwordField(copy ? 'Password for this copy' : 'Password', 'password')
  const repeat = passwordField('Confirm password', 'repeat')
  const hint = element('p', 'Use at least 6 characters. Save this password in a safe place. Hair Stills and Google can’t reset it.', 'hint')
  const status = element('p', '', 'problem')
  status.setAttribute('role', 'alert')
  status.hidden = true
  const submit = element('button', action, 'primary')
  submit.type = 'submit'
  form.append(hint)
  if (disclosure) form.append(element('p', disclosure, 'hint'))
  form.append(status, submit)
  container.replaceChildren(form)
  let closed = false

  function cleanup() {
    if (closed) return
    closed = true
    repeat.value = password.value = ''
    form.onsubmit = null
    form.remove()
    signal?.removeEventListener('abort', cleanup)
  }
  function problem(message, field) {
    status.textContent = message
    status.hidden = false
    field.focus?.()
  }
  signal?.addEventListener('abort', cleanup, { once: true })
  form.onsubmit = async event => {
    event.preventDefault()
    if (closed || submit.disabled) return
    if (password.value.length < 6 || password.value.length > 256 || !password.value.trim()) {
      return problem('Choose a password with 6 to 256 characters. Include a non-space character.', password)
    }
    if (password.value !== repeat.value) {
      repeat.value = ''
      return problem('Passwords do not match. Confirm your password again.', repeat)
    }
    status.hidden = true
    submit.textContent = copy ? 'Preparing encrypted copy…' : 'Creating journal…'
    submit.disabled = password.disabled = repeat.disabled = true
    try {
      await onReady(password.value)
      cleanup()
    } catch (error) {
      if (closed) return
      submit.disabled = password.disabled = repeat.disabled = false
      submit.textContent = action
      problem(failureMessage?.(error) || (copy ? 'Couldn’t prepare this copy. Reopen Settings and try again.'
        : 'Couldn’t create this journal. Check your storage and try again.'), password)
    }
  }
  return cleanup
}
