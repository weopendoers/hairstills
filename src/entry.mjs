import {esc} from './shared.mjs'
import {rememberLabel,rememberHint} from './drive-choice.mjs'

const sample = '<button class="quiet" id="sample">Try a sample</button>'
const back = '<button class="quiet" id="back">Go back</button>'
const google = `<div class="stack" id="google-login">
  <label class="hm-remember" id="remember-choice">
    <input id="remember-drive" type="checkbox">
    <span>${rememberLabel}<small>${rememberHint}</small></span>
  </label>
  <button class="primary" id="google">Continue with Google</button></div>`

function welcome(configured, switcher) {
  return `<div class="hm-eyebrow">Personal photo journal</div>
    <h1>See your hair change over time.</h1>
    <p>Take photos from the same angle and compare them side by side.</p>
    ${configured ? `<label>Storage<select id="storage">
      <option value="drive">Google Drive</option>
      <option value="local">This browser only</option>
    </select></label>
    <div class="stack" id="drive-start">
      <p class="hint">Open a journal from Drive or sync an encrypted copy across devices.</p>
      ${google}
    </div>` : '<p class="hint">Google Drive is unavailable in this version.</p>'}
    <div class="stack" id="local-start" ${configured ? 'hidden' : ''}>
      <p class="hint">Keep your journal here without an account. Download backups to keep a copy.</p>
      <button class="primary" id="start">Start a journal</button>
    </div>
    <div class="row hm-start-links">${sample}<button class="quiet" id="restore">Restore a backup</button></div>
    ${switcher}`
}

function passwordForm(backup = false) {
  return `<form id="auth" class="stack">
    ${backup ? '<label>Backup file<input type="file" required id="file"></label>' : ''}
    <label>${backup ? 'Backup' : 'Journal'} password
      <input type="password" autocomplete="current-password" id="password" required minlength="6" maxlength="256" autocapitalize="off" spellcheck="false">
    </label>
    <p class="problem" role="alert" id="problem" hidden></p>
    <button class="primary">${backup ? 'Restore backup' : 'Unlock journal'}</button>
  </form>`
}

function photoRepair(source, configured) {
  const file = `<div class="stack">
    <label>Encrypted backup of this journal<input type="file" id="repair-file"></label>
    <button class="primary" id="repair-local">Repair from backup file</button>
  </div>`
  return `<section class="stack" id="repair" hidden>
    <h1 id="repair-title" tabindex="-1">Repair saved photos</h1>
    <p>A saved photo could not be verified.</p>
    <p class="hint">Keep your site data. Repair only replaces affected photos. Your notes and drafts stay here.</p>
    ${source ? `<p class="hint">Use a matching backup from ${esc(source.email)}. Repair makes no Drive changes. Sync resumes after unlock if enabled.</p>
      <button class="primary" id="repair-drive">Repair from Drive</button>` :
      configured ? `<p class="hint">Sign in with the same Google account and unlock again to repair from Drive.</p>
      <div id="repair-choice"></div>` : ''}
    ${source || configured ? `<details><summary>Use a backup file</summary>${file}</details>` : file}
    <p role="status" id="repair-status"></p>
    <button class="quiet" id="repair-back">Back to unlock</button>
  </section>`
}

function unlock({connection, configured, resumeSync, repairSource, number}, switcher) {
  const info = connection ? 'Google Drive · ' + esc(connection.email) :
    (number ? 'Journal ' + number : 'Saved in this browser') + ' · Available offline'
  const other = connection ? `
    <button id="drive-choose">Choose a journal from Drive</button>
    ${resumeSync ? '' : '<button id="drive-copy" hidden>Restore a separate copy from Drive</button>'}
    <button class="quiet" id="back">Disconnect and go back</button>` :
    (configured ? `<div id="login-choice">${google}</div>` : '') + switcher + sample
  return `<div class="stack" id="unlock-step">
    <h1>Unlock your journal</h1>
    <p class="hint" id="unlock-info">${info}</p>
    <button id="device" hidden>Unlock with Face ID or passkey</button>
    <p id="device-hint" class="hint" hidden>Your device may use a fingerprint, PIN or screen lock instead.</p>
    ${passwordForm()}
    <div class="hm-options">
      <details id="entry-options">
        <summary>${connection ? 'Drive options' : configured ? 'Google Drive &amp; other options' : 'Other options'}</summary>
        <div class="stack">${other}</div>
      </details>
      <details><summary>Forgot password?</summary>
        <p class="hint">On a device with Face ID or a passkey set up, unlock and go to Settings → Journal access → Change password.</p>
        <p class="hint">Choose <strong>Use Face ID or passkey instead</strong>, enter your new password twice, then choose <strong>Verify with Face ID or passkey</strong>.</p>
        <p class="hint">Keep your site data. Google and OpenDoers can’t reset your password. Earlier backups still need their original password.</p>
      </details>
    </div>
  </div>
  ${photoRepair(repairSource, configured)}`
}

function illustration() {
  const pair = view => [0,2].map(index => `<figure>
    <canvas aria-hidden="true" data-study="${view}" data-index="${index}"></canvas>
    <figcaption><strong>${view === 'front' ? 'Front' : 'Crown'}</strong><span>${index ? 'Jul 8' : 'Jan 8'}</span></figcaption>
  </figure>`).join('')
  return `<div class="hm-study">
    <div class="hm-heading"><strong>Same angle, two dates</strong><small>Illustration</small></div>
    <div class="hm-pair">${pair('front')}${pair('crown')}</div>
  </div>`
}

export function entryView(mode, options) {
  const {configured, slots, number, hasSlot} = options
  const switcher = slots.length || hasSlot ? `<div class="stack">
    ${slots.length > (number ? 1 : 0) ? '<div>Saved journals on this browser</div><div class="row" id="journals"></div>' : ''}
    ${hasSlot ? '<button id="original">Open browser-only storage</button>' : ''}
  </div>` : ''
  let content
  switch (mode) {
    case 'home':
      content = welcome(configured, switcher)
      break
    case 'create':
      content = `<h1>Create your journal</h1>
        <p>Your journal stays encrypted in this browser. Clearing site data can erase it. Download a backup after saving photos.</p>
        <div id="setup-password"></div>${back}`
      break
    case 'restore':
      content = `<h1>Restore your journal</h1>
        <p>Choose an encrypted backup and use its original password.</p>${passwordForm(true)}${back}`
      break
    case 'unlock':
      content = unlock(options, switcher)
      break
    default:
      throw Error('Unknown journal entry screen')
  }
  return mode === 'home' ?
    `<div class="hm-start hm-welcome"><div class="stack hm-auth">${content}</div>${illustration()}</div>` :
    `<div class="hm-start hm-access stack panel">${content}</div>`
}
