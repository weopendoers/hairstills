import { pictures } from './linked-photos.mjs'
import { isAbsent } from './photo-copies.mjs'
import { NEW_PASSWORD_MIN } from './new-password.mjs'
import { newPasswordFields } from './new-password-fields.mjs'
import { placeProblem } from './password-reveal.mjs'

const safeErrors = new Set(['PASSWORD_CHANGE', 'AUTH', 'PASSWORD', 'DEVICE', 'DEVICE_CANCELED', 'CONFLICT'])

// Another tab may have changed the password without this one knowing yet.
export const UNFINISHED = 'You didn’t finish changing your password here. Keep using your current one, unless you changed it in another tab.'
export const changedText = result => (result.pending ? 'Password changed here. Retry Drive sync before switching devices.' :
  result.synced ? 'Password updated here and in Drive.' : 'Password updated in this browser.') +
  ' Download a new encrypted backup.' + (result.deviceRemoved ? ' Set up Face ID or your passkey again.' : '')

// The host checks the active vault and Drive version. Only submit invokes
// verification, so choosing a method never triggers a passkey prompt.
export function mountPasswordSettings(root, ctx, { signal, refreshDevice, setBusy }) {
  function element(tag, text = '', style = '') {
    const node = root.ownerDocument.createElement(tag)
    node.textContent = text
    node.className = style
    return node
  }
  function button(text, action) {
    const node = element('button', text)
    node.type = 'button'
    node.onclick = action
    return node
  }
  // Passwords already in use keep the original limits.
  function field(text) {
    const label = element('label', text)
    const input = element('input')
    input.type = 'password'
    input.required = true
    input.minLength = 6
    input.maxLength = 256
    input.autocomplete = 'current-password'
    input.autocapitalize = 'off'
    input.spellcheck = false
    label.append(input)
    return { label, input }
  }

  const title = element('h2', 'Journal password')
  const hint = element('p', '', 'hint')
  const status = element('p', '', 'hs-setting-status')
  status.setAttribute('role', 'status')
  const change = button('Change password', () => edit(false))
  const latest = button('Use latest Drive password', () => edit(true))
  const reconnect = button('Open Drive sync', () => ctx.go('sync'))
  const form = element('form', '', 'stack')
  form.noValidate = true
  const proof = button('', toggleProof)
  const current = field('Current journal password')
  const submit = element('button', '', 'primary')
  submit.type = 'submit'
  const next = newPasswordFields(root.ownerDocument, {
    id: 'new-password', title: 'New journal password', repeatId: 'confirm-new-password', repeatTitle: 'Confirm new password', submit,
    restarted: () => tell(''),
  })
  const chosen = element('div', '', 'stack')
  chosen.append(...next.nodes)
  const drive = field('Latest Drive journal password')
  const notice = element('p', '', 'hint')
  const cancel = button('Cancel', () => {
    const opener = adoptDrive ? latest : change
    reset()
    tell('')
    opener.focus()
  })
  form.append(proof, current.label, chosen, drive.label, notice, submit, cancel)
  const backup = button('Open Backups & export', () => ctx.go('settings', { section: 'backups' }))
  backup.hidden = true
  root.append(title, hint, change, latest, reconnect, form, status, backup)
  let enrolled = false, useDevice = false, adoptDrive = false, busy = false, changed = '', scope, connection
  let recovering = !!ctx.options?.recoverPassword

  function clear() {
    current.input.value = drive.input.value = ''
    next.clear()
  }
  const canChange = () => scope === 'drive' || scope === 'local'
  function reset() {
    clear()
    form.hidden = true
    current.input.disabled = drive.input.disabled = true
    next.disable(true)
    change.hidden = !canChange()
    latest.hidden = scope !== 'drive'
    reconnect.hidden = scope !== 'blocked' || !ctx.go
  }
  function update() {
    if (busy || signal.aborted) return
    const { enabled, paused, stale, result } = ctx.sync.read()
    const account = ctx.drive.connection
    const loading = result?.kind === 'loading'
    const blocked = paused || (!enabled && result?.kind === 'error') ||
      (enabled && (!account || account.expires <= Date.now() || result?.kind === 'reconnect'))
    const mode = stale ? 'stale' : loading ? 'loading' : blocked ? 'blocked' : enabled ? 'drive' : 'local'
    // Renewed access to the same account must not discard a password in progress.
    if (scope === mode && connection?.accountId === account?.accountId) {
      connection = account
      return
    }
    const interrupted = !form.hidden && scope !== undefined
    scope = mode
    connection = account
    reset()
    // Being out of date outranks anything said earlier about the password.
    if (stale) tell(changed ? changed + ' This journal has changed in another tab since. If you changed the password again there, use that one.' :
      'This journal changed in another tab. If you changed the password there, use the new one.')
    else if (interrupted) tell(UNFINISHED)
    hint.textContent = stale ? 'Reopen this journal before changing its password.' :
      loading ? 'Checking sync settings…' : blocked ? 'Reconnect the linked account and turn on journal sync before updating this password.' :
      enabled ? 'Sync all devices before changing your password. Already changed it elsewhere? Use the latest password from your Drive journal.' :
        'This changes the journal in this browser only.'
    if (canChange()) hint.textContent += ` New passwords need at least ${NEW_PASSWORD_MIN} characters. A shorter one you already use keeps working, but changing it protects your backups and Drive copies better.`
    const absent = canChange() && ctx.get ? [...pictures(ctx.get())].filter(({ photo }) => isAbsent(photo)).length : 0
    if (absent) hint.textContent += ' ' + (absent === 1 ? '1 photo is' : absent + ' photos are') + ' only in your Google Drive. As ordinary pictures there, they are safe and do not need the password.'
    if (recovering && enrolled) edit(false, true)
  }
  function renderProof() {
    proof.hidden = !enrolled
    proof.textContent = useDevice ? 'Use current password instead' : 'Use Face ID or passkey instead'
    current.label.hidden = useDevice
    current.input.disabled = useDevice || form.hidden
    submit.textContent = useDevice ? 'Verify with Face ID or passkey' : adoptDrive ? 'Update this device' : 'Save new password'
    notice.textContent = (adoptDrive ? 'This device will use the latest Drive journal password.' :
      scope === 'drive' ? 'The new password will apply here and to your synced journal.' : 'Only this browser will change.') +
      ' Keep the old password for earlier backups' + (scope === 'drive' ? ' and Drive versions.' : '.') +
      (enrolled ? ' Set up Face ID or your passkey again after this change.' : '')
  }
  function toggleProof() {
    if (!enrolled || busy) return
    useDevice = !useDevice
    current.input.value = ''
    renderProof()
    if (useDevice) (adoptDrive ? drive.input : next.password).focus()
    else current.input.focus()
  }
  function edit(adopt, device = false) {
    if (busy || signal.aborted || !canChange() || (adopt && scope !== 'drive')) return
    recovering = false
    if (ctx.savingPassword?.()) return tell('Your earlier password change is still being saved. Wait for it to finish.')
    changed = ''
    clear()
    adoptDrive = adopt
    useDevice = device
    change.hidden = latest.hidden = true
    form.hidden = false
    drive.label.hidden = drive.input.disabled = !adopt
    chosen.hidden = adopt
    next.disable(adopt)
    tell('')
    renderProof()
    if (useDevice) {
      root.scrollIntoView({ block: 'start' })
      next.password.focus()
    } else current.input.focus()
  }
  function tell(message) {
    // An error may have moved it into the form, which can be hidden by now.
    if (form.contains(status)) form.after(status)
    status.className = 'hs-setting-status'
    status.textContent = message
    backup.hidden = true
  }
  function problem(message, input) {
    tell(message)
    status.className = 'problem'
    if (input) placeProblem(status, input)
  }
  form.oninput = () => tell('')
  form.onsubmit = async event => {
    event.preventDefault()
    if (busy || root.inert || signal.aborted || form.hidden) return
    update()
    if (form.hidden) return
    if (!useDevice && !current.input.value) return problem('Enter your current journal password.', current.input)
    // The latest Drive password already exists. The vault checks it against Drive.
    if (adoptDrive && !drive.input.value) return problem('Enter the latest Drive journal password.', drive.input)
    const wrong = adoptDrive ? null : next.check()
    if (wrong) return problem(wrong.message, wrong.input)
    const password = adoptDrive ? drive.input : next.password
    if (!useDevice && !adoptDrive && password.value === current.input.value) {
      return problem('This is the same as the current password you entered. Choose a different one.', password)
    }
    let keep = false
    const finish = ctx.beginTask?.()
    busy = form.inert = submit.disabled = true
    setBusy(true)
    next.disable(true)
    tell('Verifying and updating your journal…')
    try {
      const work = ctx.changePassword({
        currentPassword: useDevice ? '' : current.input.value, useDevice, newPassword: password.value, adoptDrive, signal,
      })
      // A wrong current password must not cost the new one, which may be a
      // suggestion the person has just saved.
      current.input.value = drive.input.value = ''
      const result = await work
      if (signal.aborted) return
      reset()
      changed = changedText(result)
      tell(changed)
      backup.hidden = !ctx.go
      if (result.deviceRemoved) refreshDevice()
      change.focus()
      status.scrollIntoView({ block: 'center' })
    } catch (error) {
      if (signal.aborted) return
      if (error?.code === 'AUTH' && !adoptDrive && !useDevice) {
        keep = true
        return
      }
      problem(safeErrors.has(error?.code) ? error.message : 'Couldn’t verify the change. Keep both passwords and check your journal before retrying.')
    } finally {
      if (!keep) clear()
      finish?.()
      if (!signal.aborted) {
        busy = form.inert = submit.disabled = false
        setBusy(false)
        if (!form.hidden) next.disable(adoptDrive)
        update()
        if (keep && !form.hidden) problem('That isn’t your current password. Your new password is still filled in.', current.input)
      }
    }
  }
  signal.addEventListener('abort', () => {
    // The host reports a change that was already being saved.
    if (!form.hidden && !busy && (next.password.value || drive.input.value)) ctx.passwordInterrupted?.()
    clear()
    form.onsubmit = form.oninput = null
    root.remove()
  }, { once: true })
  update()
  ctx.sync.subscribe?.(update, signal)
  if (recovering) {
    title.tabIndex = -1
    title.onblur = () => { recovering = false }
    title.focus()
    title.scrollIntoView({ block: 'start' })
  }
  return enabled => {
    if (signal.aborted) return
    enrolled = enabled
    if (!enabled) useDevice = false
    renderProof()
    if (!recovering) return
    // The device panel above us has just finished rendering.
    if (!enabled || !canChange()) title.scrollIntoView({ block: 'start' })
    if (enabled) return edit(false, true)
    recovering = false
    problem('Face ID or passkey recovery is unavailable here. Try a device where you set it up.')
  }
}
