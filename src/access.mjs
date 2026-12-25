import { generateRecoveryKey } from './recovery.mjs'

// Mount in an empty container outside another form. The owner handles navigation
// and aborts its signal on exit. No storage is touched until onReady runs.
export function mountRecovery(container, { signal, onReady }) {
  if (signal?.aborted) return () => {}
  const element = (tag, text = '', className = '') => {
    const node = container.ownerDocument.createElement(tag)
    node.className = className
    node.textContent = text
    return node
  }
  const form = element('form', '', 'stack')
  form.autocomplete = 'off'
  const title = element('h2', 'Save your recovery key')
  const instructions = element('p', 'Keep an offline copy separate from your backups. You’ll need this key on a new device. Hair Stills and Google can’t reset it.')
  let pending = generateRecoveryKey()
  const key = element('p', pending, 'recovery-key')
  key.dir = 'ltr'
  const saved = element('input')
  saved.type = 'checkbox'
  const confirm = element('label')
  confirm.append(saved, ' I saved a separate offline copy.')
  const entry = element('input')
  entry.type = 'password'
  entry.autocomplete = 'off'
  entry.dir = 'ltr'
  entry.autocapitalize = 'off'
  entry.spellcheck = false
  const label = element('label', 'Recovery key')
  label.append(entry)
  const status = element('p', '', 'hint')
  status.setAttribute('role', 'status')
  const next = element('button', 'Hide key and verify', 'primary')
  next.type = 'submit'
  form.append(title, instructions, key, confirm, status, next)
  container.replaceChildren(form)
  let verifying = false
  let busy = false

  function cleanup() {
    pending = null
    key.textContent = entry.value = ''
    form.onsubmit = null
    form.remove()
    signal?.removeEventListener('abort', cleanup)
  }

  signal?.addEventListener('abort', cleanup, { once: true })
  form.onsubmit = async event => {
    event.preventDefault()
    if (!pending || busy) return
    if (!verifying) {
      if (!saved.checked) {
        status.textContent = 'Save the key first, then check the box.'
        saved.focus()
        return
      }
      verifying = true
      key.textContent = entry.value = status.textContent = ''
      title.textContent = 'Check your saved copy'
      instructions.textContent = 'Enter all eight groups exactly as shown, including capitals and hyphens.'
      next.textContent = 'Verify and continue'
      form.replaceChildren(title, instructions, label, status, next)
      entry.focus()
      return
    }
    const matches = entry.value === pending
    entry.value = ''
    if (!matches) {
      status.textContent = 'That copy doesn’t match. Check every group or go back and start again.'
      entry.focus()
      return
    }
    busy = next.disabled = entry.disabled = true
    status.textContent = 'Key verified. Please wait…'
    try {
      await onReady(pending)
      cleanup()
    } catch {
      if (!pending) return
      busy = next.disabled = entry.disabled = false
      status.textContent = 'Setup couldn’t finish. Check for a saved journal before trying again.'
      entry.focus()
    }
  }
  return cleanup
}
