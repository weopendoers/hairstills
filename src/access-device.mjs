import { mountPassword } from './access.mjs'
import { deviceAvailable } from './passkey.mjs'

// Mount only in Settings for the active personal vault. No credential prompt
// until the user explicitly submits the form with their current secret.
export function mountDeviceSettings(container, { signal, vault, beginTask, assertCurrent, privateData }) {
  if (signal?.aborted) return () => {}
  const controller = new AbortController()
  const operation = controller.signal
  const element = (tag, text = '') => {
    const node = container.ownerDocument.createElement(tag)
    node.textContent = text
    return node
  }
  const panel = element('section')
  panel.className = 'panel stack'
  const title = element('h2', 'Device unlock')
  const status = element('p', 'Checking device unlock…')
  status.setAttribute('role', 'status')
  const details = element('p')
  const action = element('button')
  action.type = 'button'
  const form = element('form')
  form.className = 'stack'
  form.autocomplete = 'off'
  const label = element('label', 'Password or earlier recovery key')
  const input = element('input')
  input.type = 'password'
  input.required = true
  input.autocomplete = 'current-password'
  input.maxLength = 256
  label.append(input)
  const submit = element('button')
  submit.type = 'submit'
  const cancel = element('button', 'Cancel')
  cancel.type = 'button'
  form.append(label, submit, cancel)
  panel.append(title, status)
  container.replaceChildren(panel)

  // Offer a separate, offline path out of a legacy key without rewriting the
  // live journal or its backups, advancing Drive, or changing any passkey.
  let copy
  if (vault.passwordCopy) {
    copy = element('details')
    const summary = element('summary', 'Save a copy with a new password')
    const info = element('p', 'This creates a separate encrypted journal. Your current password or recovery key, Drive sync and earlier backups stay unchanged. The copy includes drafts and saved photos at their current quality. Get HD first if you need full photos.')
    const setup = element('div')
    const result = element('p')
    result.setAttribute('role', 'status')
    copy.append(summary, info, setup, result)
    container.append(copy)
    let stop
    copy.ontoggle = () => {
      stop?.abort()
      if (!copy.open || operation.aborted) return
      stop = new AbortController()
      const pending = AbortSignal.any([operation, stop.signal])
      result.textContent = ''
      mountPassword(setup, {
        signal: pending, copy: true, action: 'Download encrypted copy',
        async onReady(password) {
          const finish = beginTask?.()
          try {
            await assertCurrent()
            const blob = await vault.passwordCopy(password, { signal: pending })
            await assertCurrent()
            pending.throwIfAborted()
            const link = element('a')
            link.download = 'Hair-Stills-copy-' + new Date().toISOString().slice(0,10) + '.enc'
            link.href = URL.createObjectURL(blob)
            const release = () => {
              clearTimeout(timer)
              URL.revokeObjectURL(link.href)
              operation.removeEventListener('abort', release)
            }
            const timer = setTimeout(release, 60000)
            operation.addEventListener('abort', release, { once: true })
            link.click()
            void privateData?.record('backup')
            result.textContent = 'Download requested. In a fresh browser profile, choose Restore an encrypted backup and use the new password. Check all photos and notes before retiring your original journal.'
          } finally {
            finish?.()
          }
        },
      })
    }
  }

  function cleanup() {
    input.value = ''
    form.onsubmit = action.onclick = cancel.onclick = null
    controller.abort()
    panel.remove()
    copy?.remove()
    signal?.removeEventListener('abort', cleanup)
  }
  signal?.addEventListener('abort', cleanup, { once: true })

  async function refresh(focus = false) {
    panel.replaceChildren(title, status)
    try {
      const enabled = await vault.hasDeviceUnlock()
      const available = enabled || await deviceAvailable()
      if (operation.aborted) return
      if (!available) {
        status.textContent = 'Device unlock is unavailable here. Use your password or earlier recovery key.'
        return
      }
      status.textContent = enabled ? 'On in this browser.' : 'Off in this browser.'
      details.textContent = enabled
        ? 'Turning this off removes the protected key here. Your passkey may remain in your password manager. Other devices and open sessions stay unchanged.'
        : 'Only use a private device. A passkey protects a local copy of your journal key. Anyone who can use that passkey and verify with your screen lock may open this journal. Keep your password or earlier recovery key.'
      action.textContent = enabled ? 'Turn off device unlock' : 'Set up device unlock'
      submit.textContent = enabled ? 'Confirm and turn off' : 'Create and verify a passkey'
      action.onclick = () => {
        panel.replaceChildren(title, details, form, status)
        input.focus()
      }
      cancel.onclick = () => {
        input.value = ''
        void refresh(true)
      }
      form.onsubmit = async event => {
        event.preventDefault()
        if (operation.aborted || submit.disabled) return
        const finish = beginTask?.()
        submit.disabled = input.disabled = cancel.disabled = true
        status.textContent = enabled ? 'Removing device unlock…' : 'Verifying device unlock…'
        try {
          const change = enabled ? vault.revokeDeviceUnlock : vault.enableDeviceUnlock
          const work = change.call(vault, input.value, { signal: operation })
          input.value = ''
          await work
          if (!operation.aborted) await refresh(true)
        } catch (error) {
          if (operation.aborted) return
          status.textContent = ['PASSWORD', 'AUTH'].includes(error?.code)
            ? 'Check your password or earlier recovery key and try again.'
            : error?.code === 'CONFLICT' ? 'Settings changed. Reopen this journal.'
              : 'Couldn’t change device unlock. You can still use your password or earlier recovery key.'
        } finally {
          finish?.()
          input.value = ''
          submit.disabled = input.disabled = cancel.disabled = false
          if (!operation.aborted && form.isConnected) input.focus()
        }
      }
      panel.replaceChildren(title, status, details, action)
      if (focus) action.focus()
    } catch {
      if (!operation.aborted) status.textContent = 'Couldn’t check device unlock. Reopen your journal to try again.'
    }
  }
  void refresh()
  return cleanup
}
