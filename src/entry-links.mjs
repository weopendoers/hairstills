import { APP_VERSION } from './update.mjs'

export function bindEntryLinks({ byId, message, checkUpdate, updateNow, getUpdates, whatsNew }) {
  byId('about-entry').onclick = () => {
    message('About Hair Stills', `
      <p>Hair Stills ${APP_VERSION} by <a href="https://weopendoers.org/" target="_blank" rel="noopener noreferrer">OpenDoers</a></p>
      <p>Keep a private photo journal and compare the same angle over time. You can take photos, add notes and compare check-ins without an account or AI.</p>
      <div class="row"><a href="./privacy.html" target="_blank" rel="noopener noreferrer">Privacy policy</a>
        <button id="entry-notes">What’s new</button></div>`)
    byId('entry-notes').onclick = whatsNew
  }

  byId('feedback-entry').onclick = () => {
    message('Send feedback', `
      <p>Tell OpenDoers what worked or where you got stuck. Please leave out photos, journal details, passwords and API keys.</p>
      <p>Email <a href="mailto:weopendoers@gmail.com?subject=Hair%20Stills%20feedback">weopendoers@gmail.com</a></p>
      <p class="hint">The link opens a draft in your email app. Hair Stills adds only the subject. You decide whether to send it.</p>`)
  }

  byId('install-entry').onclick = function install() {
    // Entry and Settings are mutually exclusive. Share the controls that
    // renderUpdates refreshes when a background check or download finishes.
    message('Install & updates', `
      <p><strong>Phone or tablet</strong><br>Open Share or the browser menu and choose <strong>Add to Home Screen</strong> or <strong>Install app</strong>.</p>
      <p><strong>Computer</strong><br>Look for <strong>Install</strong> in the address bar or browser menu.</p>
      <p class="hint">You can keep using this browser. The installed app may have separate storage. Back up your journal before clearing browser data.</p>
      <strong>Hair Stills ${APP_VERSION}</strong>
      <p id="update-settings-status" role="status"></p>
      <div class="row"><button id="update-check">Check for updates</button>
        <button class="primary" id="settings-update-now" hidden>Update now</button></div>`)
    const check = byId('update-check')
    const now = byId('settings-update-now')
    const status = byId('update-settings-status')
    function refresh() {
      const state = getUpdates()
      check.hidden = state.supported === false
      check.disabled = !!(state.checking || state.applying)
      now.hidden = !state.ready
      status.textContent = check.hidden ? 'This browser does not support app updates.' : state.status || ''
    }
    refresh()
    check.onclick = async () => {
      check.disabled = true
      status.textContent = 'Checking for updates…'
      try {
        await checkUpdate()
        refresh()
      } catch {
        check.disabled = false
        status.textContent = 'Could not check for updates. Check your connection and try again.'
      }
    }
    now.onclick = () => {
      // The update guard treats an open dialog as unfinished work.
      byId('message').close()
      updateNow()
      // A skipped or deferred update has no visible banner for a block reason.
      const state = getUpdates()
      if (!state.applying && !state.visible && state.status) install()
    }
  }
}
