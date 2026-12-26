import { accountSlot, recoverySlot, matchesJournalSlot } from './accounts.mjs'
import * as vaultStore from './vault.mjs'
import { historySettled } from './back.mjs'

const origin = 'https://hairstills.weopendoers.org'
const callback = origin + '/oauth-return'
const pending = 'hair-stills:oauth:v2'
const valid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const validClient = value => typeof value === 'string' && /^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(value)
const validAccount = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value)
const validTicket = value => typeof value === 'string' && /^v1\.[\w-]{39,2797}$/.test(value)
const digest = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2,'0')).join('')
const proof = (verifier, remember) => digest((remember ? 'hair-stills:v3:remember:' : 'hair-stills:v2:') + verifier).then(hex)
export class ExportError extends Error {}

// Only the initiating tab can finish the exchange. A reconnect remembers which
// encrypted journal to unlock, never its password, contents or a Drive grant.
export async function sealSelection(vault, options) {
  if (!options.fileId && !options.dates) return null
  const fields = options.fileId ? {fileId:options.fileId} : {dates:options.dates,photoIds:options.photoIds}
  const blob = await vault.sealPrivate('drive-selection',fields)
  if (blob.size > 512*1024) throw new ExportError('Choose fewer photos or connect from Drive sync first.')
  return btoa(Array.from(new Uint8Array(await blob.arrayBuffer()),b=>String.fromCharCode(b)).join(''))
}

export async function openSelection(vault, selection) {
  if (!selection) return {}
  if (typeof selection !== 'string' || selection.length > 700000) throw Error()
  const blob = new Blob([Uint8Array.from(atob(selection),c=>c.charCodeAt(0))])
  return vault.openPrivate('drive-selection',blob)
}

export async function beginGoogle(client, signal, resume = null, win = window, selection = null, remember = false, fromEntry = false) {
  signal.throwIfAborted()
  if (win.location.origin !== origin || !validClient(client))
    throw new ExportError('Open Hair Stills on its official site to connect Google Drive.')
  if (win.navigator.onLine === false) throw new ExportError('Reconnect to the internet to sign in.')
  if (typeof remember !== 'boolean') throw new ExportError('Check your Google sign-in choice and try again.')
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)))
  const state = await proof(verifier, remember)
  const challenge = btoa(String.fromCharCode(...await digest(verifier)))
    .replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
  const query = new URLSearchParams({
    client_id: client, redirect_uri: callback, response_type: 'code',
    scope: 'https://www.googleapis.com/auth/drive.file', include_granted_scopes: 'false',
    prompt: remember ? 'select_account consent' : 'select_account', access_type: remember ? 'offline' : 'online', state,
    code_challenge: challenge, code_challenge_method: 'S256',
  })
  await historySettled()
  signal.throwIfAborted()
  try {
    win.sessionStorage.setItem(pending, JSON.stringify({client, state, verifier, resume, selection, remember, fromEntry, until:Date.now()+600000}))
    win.location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + query)
  } catch {
    try { win.sessionStorage.removeItem(pending) } catch {}
    throw new ExportError('Could not open Google. Allow storage in this tab and try again.')
  }
}

function exchange(send, signal, body) {
  signal.throwIfAborted()
  return send(origin+'/oauth/session',{
    method:'POST', headers:{'Content-Type':'application/json'},
    credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'origin',
    signal:AbortSignal.any([signal,AbortSignal.timeout(25000)]),
    body:JSON.stringify(body),
  })
}

// Keep the renewal credential out of the short-lived connection object passed
// to Drive, photo transfers and account selection.
const DAY = 86400000
const wrongClock = () => Object.assign(new ExportError('The date or time on this device looks wrong. Set it to automatic, then try again. Your photos are safe here.'),{clock:true})

// Count the lifetime from this device's own clock. It can be days off.
function countFromHere(value) {
  const {lifetime,expires} = value
  if (Number.isSafeInteger(lifetime) && lifetime>0 && lifetime<=86400) return {...value,expires:Date.now()+lifetime*1000}
  if (Number.isSafeInteger(expires) && Math.abs(expires-Date.now())>DAY) throw wrongClock()
  return value
}
// The answer names Google's time, so a clock that is far off can be told.
const clockIsOff = ({lifetime,expires}) => Number.isSafeInteger(lifetime) && Number.isSafeInteger(expires) &&
  Math.abs(expires-lifetime*1000-Date.now())>3600000

export function readConnection({token,expires,email,accountId}) {
  if (typeof token!=='string'|| !/^[!-~]{1,4096}$/.test(token) ||
      !Number.isSafeInteger(expires)||expires<=Date.now()||expires>Date.now()+86400000 ||
      typeof email!=='string'|| !/^[!-~]{1,320}$/.test(email) || !validAccount(accountId)) throw Error()
  return {token,expires,email,accountId}
}

export async function renewGoogle(client, ticket, accountId, signal, win = window, send = fetch) {
  let permanent = false
  try {
    if (win.location.origin!==origin || !validClient(client) || !validAccount(accountId) ||
        !validTicket(ticket) || win.navigator.onLine===false) throw Error()
    const response = await exchange(send, signal, {client,ticket,accountId})
    if (!response.ok) {
      permanent = [401,403].includes(response.status) && response.headers.get('X-Hair-Stills-Renewal')==='rejected'
      throw Error()
    }
    const value = await response.json()
    const connection = readConnection(countFromHere(value))
    if (connection.accountId!==accountId || !validTicket(value.ticket)) throw Error()
    signal.throwIfAborted()
    return {connection,ticket:value.ticket}
  } catch (error) {
    signal.throwIfAborted()
    if (error?.clock) throw error
    if (permanent) throw Object.assign(new ExportError('Reconnect Google Drive to resume sync.'),{permanent:true})
    throw new ExportError('Could not reconnect Google Drive. Try again later.')
  }
}

// False if Google did not confirm it. Then the person has to look there.
export async function revokeGoogle(client, token, signal, win = window, send = fetch) {
  try {
    if (win.location.origin!==origin || !validClient(client)) return false
    const response = await exchange(send, signal, {client,revoke:token})
    return response.ok && (await response.json())?.revoked === true
  } catch { return false }
}

export const wrongAccount = email => 'You chose ' + email + ', but this journal belongs to another Google account. ' +
  'Your photos are safe here. Connect again and choose the account you used before.'

export async function returnGoogle(client, win = window, send = fetch, originalId = vaultStore.originalId) {
  if (win.location?.origin !== origin) return {}
  const fragment = win.location.hash
  if (!fragment?.startsWith('#hsreturn=')) {
    try { win.sessionStorage.removeItem(pending) } catch {}
    return {}
  }
  const retry = {error:'Google sign-in was canceled or took too long. Nothing was changed. You can try again.'}
  const ctrl = new AbortController()
  const stop = () => ctrl.abort()
  win.addEventListener('pagehide',stop,{once:true})
  try {
    win.history.replaceState(null,'','/')
    const raw = win.sessionStorage.getItem(pending)
    win.sessionStorage.removeItem(pending)
    const flow = JSON.parse(raw)
    const params = new URLSearchParams(fragment.slice(1))
    const code = params.get('code')
    const state = params.get('hsreturn')
    if (!validClient(client) || params.size !== 2 || !code || !/^[!-~]{1,4096}$/.test(code) ||
        !valid(state) || flow?.state !== state || flow.client !== client || !valid(flow.verifier) ||
        !Number.isSafeInteger(flow.until) || flow.until <= Date.now() || flow.until > Date.now()+600000 ||
        !(flow.resume === null || flow.resume === 'browser' || valid(flow.resume))) return retry
    const remember = flow.remember === true
    if (state !== await proof(flow.verifier,remember)) return retry
    const input = {client,code,state,verifier:flow.verifier}
    if (remember) input.remember = true
    const response = await exchange(send,ctrl.signal,input)
    if (response.status===401) return retry
    if (response.status===403) return {error:'Google did not get your permission. Connect again. On the Google page, tick the box about Google Drive files before you choose Continue. Hair Stills then sees only its own files.'}
    if (!response.ok) throw Error()
    const value = await response.json()
    const connection = readConnection(countFromHere(value))
    const {accountId} = connection
    if (valid(flow.resume) && await accountSlot(accountId)!==flow.resume && await recoverySlot(accountId)!==flow.resume &&
        !await matchesJournalSlot(accountId, flow.resume, originalId)) {
      const known = await Promise.resolve().then(()=>originalId({slot:flow.resume})).catch(()=>null)
      return {error:known ? wrongAccount(connection.email) :
        'Could not check which Google account this journal uses. Nothing was changed. Reload the page and try again.'}
    }
    ctrl.signal.throwIfAborted()
    const result = {connection,resume:flow.resume,selection:flow.selection}
    if (clockIsOff(value)) result.clock = true
    if (flow.fromEntry === true && flow.resume) result.fromEntry = true
    if (remember) result.ticket = validTicket(value.ticket) ? value.ticket : null
    return result
  } catch (error) {
    return {error:error?.clock ? error.message : 'Could not finish Google sign-in. Check your internet connection and try again.'}
  } finally {
    win.removeEventListener('pagehide',stop)
  }
}
