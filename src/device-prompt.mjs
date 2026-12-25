// Give a visible launch one chance to request verification. The password and
// navigation remain usable even if a browser delays or ignores cancellation.
export function mountDevicePrompt({
  signal, automatic, button, hint, password, problem, ready, eligible, unlock, onOpen,
  onAvailable = () => {}, blocked = () => false, page = document, host = window,
}) {
  let attempt, available = false
  const label = button.textContent
  function cancel() {
    automatic = false
    attempt?.abort()
    attempt = null
    button.disabled = false
    button.textContent = label
  }
  function current() {
    return !signal.aborted && !page.hidden && !blocked() && eligible()
  }
  async function start(recover = false) {
    automatic = false
    if (!available || attempt || !current()) return
    const request = new AbortController()
    attempt = request
    button.disabled = true
    button.textContent = 'Verifying…'
    problem.hidden = true
    try {
      const vault = await unlock(request.signal)
      if (request.signal.aborted || !current()) {
        vault.close()
        return
      }
      onOpen(vault, recover)
    } catch {
      if (request.signal.aborted || !current()) return
      onAvailable(false)
      problem.textContent = 'Device verification didn’t finish. Try again or enter your journal password.'
      problem.hidden = false
    } finally {
      if (attempt === request) cancel()
    }
  }
  function tryAutomatic() {
    if (!automatic || !available || page.hidden) return
    if (password.value || page.activeElement === password) return cancel()
    void start()
  }
  signal.addEventListener('abort', cancel, {once:true})
  password.addEventListener('focus', cancel, {signal})
  password.addEventListener('input', cancel, {signal})
  page.addEventListener('visibilitychange', () => {
    if (page.hidden) cancel()
    else tryAutomatic()
  }, {signal})
  host.addEventListener('storage', () => {
    if (!eligible()) {
      cancel()
      available = false
      button.hidden = hint.hidden = true
      onAvailable(false)
    }
  }, {signal})
  button.onclick = () => start()
  ready().then(enabled => {
    if (signal.aborted || !enabled || !eligible()) return
    available = true
    button.hidden = hint.hidden = false
    onAvailable(!password.value && page.activeElement !== password)
    tryAutomatic()
  }, () => {})
  return {cancel, recover: () => start(true), get busy() { return !!attempt }}
}
