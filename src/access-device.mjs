import { mountPassword } from './access.mjs'
import { ensurePhotos, gettingText, leftText } from './photo-loader.mjs'
import { deviceAvailable } from './passkey.mjs'
import { mountPasswordSettings } from './password-settings.mjs'

// Mount only in Settings for the active personal vault. Opening this panel
// checks availability without starting a credential prompt.
export function mountDeviceSettings(container, ctx) {
  const { signal, vault, beginTask, assertCurrent, privateData } = ctx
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
  const title = element('h2', 'Face ID or passkey')
  const status = element('p', 'Checking this browser…')
  status.setAttribute('role', 'status')
  const details = element('p')
  const action = element('button')
  action.type = 'button'
  const form = element('form')
  form.className = 'stack'
  form.autocomplete = 'off'
  const label = element('label', 'Journal password')
  const input = element('input')
  input.type = 'password'
  input.required = true
  input.autocomplete = 'current-password'
  input.autocapitalize = 'off'
  input.spellcheck = false
  input.minLength = 6
  input.maxLength = 256
  label.append(input)
  const submit = element('button')
  submit.type = 'submit'
  const cancel = element('button', 'Cancel')
  cancel.type = 'button'
  form.append(label, submit, cancel)
  panel.append(title, status)
  container.className = 'stack'
  container.replaceChildren(panel)

  let copy, passwordPanel, setDevice
  if (ctx.changePassword) {
    passwordPanel = element('section')
    passwordPanel.className = 'panel stack'
    container.append(passwordPanel)
    setDevice = mountPasswordSettings(passwordPanel, ctx, {
      signal: operation, refreshDevice: () => refresh(),
      setBusy(busy) {
        panel.inert = busy
        if (copy) copy.inert = busy
        if (busy) input.value = ''
      },
    })
  }

  // Offer an offline copy with a new password without rewriting the
  // live journal or its backups, advancing Drive, or changing any passkey.
  if (vault.passwordCopy) {
    copy = element('details')
    const summary = element('summary', 'Save a copy with a new password')
    const info = element('p', 'This creates a separate encrypted journal. Your current password, Drive sync and earlier backups stay unchanged. The copy includes drafts and saved photos at their current quality. Get the full photos first if you need them.')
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
            const left = await ensurePhotos(null, pending, (done, total) => { result.textContent = gettingText(done, total) })
            if (left) {
              result.textContent = leftText(left) + ' Nothing was saved.'
              return
            }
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
            result.textContent = 'Download requested. In a fresh browser profile, choose More ways to open a journal, then Open a backup file, and use the new password. Check all photos and notes before retiring your original journal.'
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
      if (operation.aborted) return
      const available = enabled || await deviceAvailable()
      if (operation.aborted) return
      if (!available) {
        status.textContent = 'Face ID or passkey unlock is unavailable here. Use your journal password.'
        setDevice?.(false)
        return
      }
      status.textContent = enabled ? 'On in this browser.' : 'Off in this browser.'
      details.textContent = enabled
        ? 'Hair Stills prompts automatically when you open this journal. You can cancel and enter your password. Turning this off removes the shortcut here. The passkey may stay in your password manager.'
        : 'Set up a passkey for an automatic prompt when you open this journal. Anyone who can use this passkey with your screen lock can open the journal and change its password. Keep your password for manual unlock and backups.'
      action.textContent = enabled ? 'Turn off Face ID or passkey' : 'Set up Face ID or passkey'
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
        if (operation.aborted || submit.disabled || panel.inert) return
        const finish = beginTask?.()
        if (passwordPanel) passwordPanel.inert = true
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
            ? 'Check your password and try again.'
            : error?.code === 'CONFLICT' ? 'Settings changed. Reopen this journal.'
              : 'Couldn’t change device unlock. You can still use your password.'
        } finally {
          finish?.()
          if (passwordPanel) passwordPanel.inert = false
          input.value = ''
          submit.disabled = input.disabled = cancel.disabled = false
          if (!operation.aborted && form.isConnected) input.focus()
        }
      }
      panel.replaceChildren(title, status, details, action)
      setDevice?.(enabled)
      if (focus) action.focus()
    } catch {
      if (operation.aborted) return
      setDevice?.(false)
      status.textContent = 'Couldn’t check device unlock. Reopen your journal to try again.'
    }
  }
  void refresh()
  return cleanup
}
