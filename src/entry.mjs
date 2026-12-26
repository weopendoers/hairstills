import {esc,VIEWS} from './shared.mjs'
import {revealStyle} from './password-reveal.mjs'
import {rememberLabel,rememberHint} from './drive-choice.mjs'

const back = '<button class="quiet" id="back">Go back</button>'
const more = '<button class="quiet" id="more">More ways to open a journal</button>'

function welcome(configured) {
  const local = `<div class="entry-choice">
      <button ${configured ? '' : 'class="primary" '}id="start" aria-describedby="start-hint">Use this browser only</button>
      <p id="start-hint">No account. If you lose this browser’s data, you lose the journal unless you have a backup.</p>
    </div>`
  return `<h1>Open or start a journal</h1>
    ${configured ? `<div class="entry-choice">
      <button class="primary" id="google" aria-describedby="google-hint">Continue with Google Drive</button>
      <p id="google-hint">Your journal is kept in your own Drive. Photos are ordinary pictures there. Notes are encrypted.</p>
    </div>` : '<p>Google Drive is unavailable in this version.</p>'}
    ${local}
    <div class="entry-quiet">
      <button class="quiet" id="sample">Explore with sample photos</button>
      ${more}
    </div>`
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
    <button class="primary" id="submit-auth">${importing ? 'Restore backup' : 'Unlock'}</button>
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

function unlock({name, connection, configured, repairSource, loggedOut, addBackup, returnTo}) {
  const reconnect = configured && !connection ? `<div class="stack entry-reconnect" id="drive-reconnect" hidden>
      <p>Not connected to Google Drive. You can still unlock.</p>
      <div class="stack" id="google-login">
        <button id="google">Connect Google Drive</button>
        <label class="hm-remember">
          <input id="remember-drive" type="checkbox" aria-label="${rememberLabel}" aria-describedby="remember-hint">
          <span>${rememberLabel}<small id="remember-hint">${rememberHint}</small></span>
        </label>
      </div>
    </div>` : ''
  return `<div class="stack" id="unlock-step">
    <h1>${loggedOut && !connection ? 'You’re logged out' : 'Unlock your journal'}</h1>
    <p class="entry-account" id="account-name">${esc(name)}</p>
    <p id="account-detail"></p>
    <p id="unlock-info"></p>
    ${addBackup ? '<div id="backup-intent"><p>Unlock to review a backup. You’ll choose what to add.</p><button class="quiet" id="cancel-backup">Cancel</button></div>' : ''}
    <p class="problem" role="alert" id="problem" hidden></p>
    ${connection ? '<button id="drive-choose" hidden>Choose a journal from Drive</button>' : ''}
    ${passwordForm()}
    <button id="device" hidden>Unlock with Face ID or passkey</button>
    <p id="device-hint" hidden>Your device may use a fingerprint, PIN or screen lock instead.</p>
    ${reconnect}
    <div class="entry-quiet">
      ${configured ? `<div class="row account-actions" id="linked-actions" ${connection ? '' : 'hidden'}>
        <button class="quiet" id="switch-account">Switch Google account</button>
        <button class="quiet" id="logout-entry" ${connection ? 'disabled' : 'hidden'}>Log out</button>
      </div>` : ''}
      ${connection ? '<button class="quiet" id="back">Back to saved journal</button>' : returnTo ? '<button class="quiet" id="back">Back to the other journal</button>' : ''}
      ${more}
    </div>
  </div>
  ${photoRepair(repairSource, configured)}`
}

const row = (id, title, detail) => `<li><button class="entry-row" id="${id}">
    <span><strong>${title}</strong><small>${detail}</small></span>
  </button></li>`

// Every row says what happens next. Rows without a purpose here stay away.
function moreWays({journals, configured, connection, existing, canStartLocal, recovery}) {
  const saved = journals.map(({name, detail}, index) => row('journal-' + index, esc(name), esc(detail)))
  const ways = []
  if (connection) {
    ways.push(row('drive-choose', 'Choose a journal from Google Drive', esc(connection.email)))
    if (recovery) ways.push(row('drive-copy', recovery === 'saved' ? 'Open recovered copy' : 'Restore a separate copy from Drive',
      recovery === 'saved' ? 'Saved in this browser. Sync is off.' : 'Your other journals stay unchanged.'))
  } else if (configured && existing) {
    ways.push(row('drive-open', 'Open a journal from Google Drive', 'Choose a Google account. The journal here stays saved.'))
  }
  if (existing) ways.push(row('add-backup', 'Add check-ins from a backup file', 'Unlock this journal, then choose what to add.'))
  if (canStartLocal) {
    ways.push(row('restore', 'Open a backup file', 'Use the file you saved and its password.'))
    if (existing) ways.push(row('start', 'Start a journal in this browser', 'No account. Your other journals stay saved.'))
  }
  if (existing) ways.push(row('sample', 'Explore with sample photos', 'Fictional photos. Nothing is saved.'))
  return `<h1>More ways to open a journal</h1>
    ${saved.length ? `<h2>Also saved in this browser</h2><ul class="entry-rows">${saved.join('')}</ul>` : ''}
    ${ways.length ? `${saved.length ? '<h2>Other ways</h2>' : ''}<ul class="entry-rows">${ways.join('')}</ul>` : ''}
    ${canStartLocal ? '' : '<p>To open a whole backup separately, use another browser or device.</p>'}
    ${back}`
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
  let content
  switch (mode) {
    case 'home':
      content = welcome(options.configured)
      break
    case 'more':
      content = moreWays(options)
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
      content = unlock(options)
      break
    default:
      throw Error('Unknown journal entry screen')
  }
  return `<div class="stack">${content}</div>`
}
