import {esc,VIEWS} from './shared.mjs'
import {revealStyle} from './password-reveal.mjs'
import {rememberLabel,rememberHint} from './drive-choice.mjs'

const sample = '<button id="sample">Explore with sample photos</button>'
const back = '<button class="quiet" id="back">Go back</button>'
const switchAccount = '<button class="quiet" id="switch-account">Switch Google account</button>'

function google(fresh) {
  return `<div class="stack" id="google-login">
    <label class="hm-remember" id="remember-choice">
      <input id="remember-drive" type="checkbox" aria-label="${rememberLabel}" aria-describedby="remember-hint">
      <span>${rememberLabel}<small id="remember-hint">${rememberHint}</small></span>
    </label>
    <button ${fresh ? 'class="primary"' : ''} id="google">Connect Google Drive</button>
  </div>`
}

function backup(existing) {
  return `<details id="restore-options"><summary>Restore a local backup</summary>
    <div class="stack">${existing ? `
      <p>Unlock to review and add selected records from a backup of this journal made with your current password.</p>
      <button id="add-backup">Unlock to review backup</button>
      <p>For a separate copy, use a fresh browser profile or another device and the original backup password. Keep this browser’s data.</p>` : `
      <p>Use your encrypted backup file and its original password.</p>
      <button id="restore">Choose a backup</button>`}
    </div>
  </details>`
}

function welcome(configured, switcher) {
  return `<h1>Open or start a journal</h1>
    <p>Compare photos of your hair from the same angle over time.</p>
    ${configured ? `<label>Storage<select id="storage">
      <option value="drive">Google Drive</option>
      <option value="local">This browser only</option>
    </select></label>
    <div class="stack" id="drive-start">
      <p>Already use Hair Stills? Connect the same Google account to open your journal here. New? Your journal is saved in your own Google Drive. Your photos are ordinary pictures there. Your notes are encrypted.</p>
      ${google(true)}
    </div>` : '<p>Google Drive is unavailable in this version.</p>'}
    <div class="stack" id="local-start" ${configured ? 'hidden' : ''}>
      <p>No account needed. Keep a backup in case you lose browser data.</p>
      <button class="primary" id="start">Start a journal</button>
    </div>
    ${sample}
    <div class="hm-options">${backup(false)}${switcher}</div>`
}

function passwordForm(importing = false) {
  return `<form id="auth" class="stack">
    ${importing ? '<label>Backup file<input type="file" required id="file"></label>' : ''}
    <label>${importing ? 'Backup password' : 'Password'}
      <input type="password" autocomplete="current-password" id="password" required minlength="6" maxlength="256" autocapitalize="off" spellcheck="false">
    </label>
    <p id="password-visible" style="${revealStyle}" hidden></p>
    <div class="row account-actions">
      <button type="button" class="quiet" id="show-password" hidden>Show password</button>
      ${importing ? '' : '<button type="button" class="quiet" id="forgot">Forgot password?</button>'}
    </div>
    <button class="primary" id="submit-auth">${importing ? 'Restore backup' : 'Unlock <span aria-hidden="true">→</span>'}</button>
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

function unlock({connection, configured, resumeSync, repairSource, number, loggedOut}, switcher) {
  const saved = (number ? 'Journal ' + number + ' · ' : '') + 'Saved in this browser'
  const account = connection ? `
    <div class="row account-actions">${switchAccount}<button class="quiet" id="logout-entry" disabled>Log out</button></div>
    <button class="quiet" id="back">Back to saved journal</button>` :
    configured ? `<div id="drive-reconnect" hidden></div>
      <div id="linked-actions" class="row account-actions" hidden>${switchAccount}
        <button class="quiet" id="logout-entry" hidden>Log out</button>
      </div>` : ''
  const localDrive = configured && !connection ? `
    <details id="local-drive"><summary>Open a Google Drive journal</summary>
      <div class="stack" id="login-choice"><p>Choose a Google account to open a synced journal. To sync this local journal, unlock and open Drive sync.</p>${google(false)}</div>
    </details>` : ''
  const others = connection ? `
    <details id="entry-options"><summary>Other Drive journals</summary>
      <div class="stack"><button id="drive-choose">Choose a journal from Drive</button>
      ${resumeSync ? '' : '<button id="drive-copy" hidden>Restore a separate copy from Drive</button>'}</div>
    </details>` : switcher
  return `<div class="stack" id="unlock-step">
    <h1>${loggedOut && !connection ? 'You’re logged out' : 'Unlock your journal'}</h1>
    <div class="storage-summary">Storage<strong id="storage-current">${connection ? 'Google Drive · ' + esc(connection.email) : 'This browser'}</strong></div>
    <p id="unlock-info">${saved}</p>
    ${account}
    <div class="stack" id="unlock-actions">
      <div id="backup-intent" hidden><p>Unlock to review a backup. You’ll choose what to add.</p><button class="quiet" id="cancel-backup">Cancel</button></div>
      <button class="primary" id="device" hidden>Unlock with Face ID or passkey</button>
      <p id="device-hint" hidden>Your device may use a fingerprint, PIN or screen lock instead.</p>
      <button class="quiet" id="use-password" hidden>Use password</button>
      <p class="problem" role="alert" id="problem" hidden></p>
      ${passwordForm()}
    </div>
    ${sample}
    <div class="hm-options">${localDrive}${backup(true)}${others}</div>
  </div>
  ${photoRepair(repairSource, configured)}`
}

// Only these angles have approved example photos.
const illustrated = ['front', 'top', 'crown', 'back']

export function angleExamples(chosen = []) {
  const shown = chosen.filter(view => illustrated.includes(view)).slice(0, 2)
  const pair = view => `<figure>
      <div class="capture-examples" data-angle="${view}" role="img" aria-label="${VIEWS[view]} examples with long and short hair">
        <div class="capture-example capture-example-long"></div><div class="capture-example capture-example-short"></div>
      </div>
      <figcaption>${VIEWS[view]}</figcaption>
    </figure>`
  return `<div class="hm-study">
    <div class="hm-heading"><strong>Photo angles</strong><small>Fictional examples</small></div>
    ${(shown.length ? shown : ['top', 'back']).map(pair).join('')}
  </div>`
}

export function entryView(mode, options) {
  const {configured, slots, number, hasSlot} = options
  const alternatives = slots.length > (number ? 1 : 0)
  const switcher = alternatives || hasSlot ? `<details id="entry-options">
    <summary>Other saved journals</summary><div class="stack">
      ${alternatives ? '<div class="row" id="journals"></div>' : ''}
      ${hasSlot ? '<button id="original">Open browser-only storage</button>' : ''}
    </div></details>` : ''
  let content
  switch (mode) {
    case 'home':
      content = welcome(configured, switcher)
      break
    case 'create':
      content = `<h1>Create your journal</h1>
        <p>Your journal stays encrypted in this browser. Clearing browser data can erase it. Keep a backup.</p>
        <div id="setup-password"></div>${back}`
      break
    case 'restore':
      content = `<h1>Restore your journal</h1>
        <p>Choose an encrypted backup and use its original password.</p>
        <p class="problem" role="alert" id="problem" hidden></p>${passwordForm(true)}${back}`
      break
    case 'unlock':
      content = unlock(options, switcher)
      break
    default:
      throw Error('Unknown journal entry screen')
  }
  return `<div class="stack">${content}</div>`
}
