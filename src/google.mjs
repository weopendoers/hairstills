import { accountSlot, recoverySlot, matchesJournalSlot } from './accounts.mjs'
import * as vaultStore from './vault.mjs'

const origin = 'https://hairstills.weopendoers.org'
const callback = origin + '/oauth-return'
const pending = 'hair-stills:oauth:v2'
const valid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const digest = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2,'0')).join('')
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

export async function beginGoogle(client, signal, resume = null, win = window, selection = null) {
  signal.throwIfAborted()
  if (win.location.origin !== origin || !/^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(client))
    throw new ExportError('Open Hair Stills on its official site to connect Google Drive.')
  if (win.navigator.onLine === false) throw new ExportError('Reconnect to the internet to sign in.')
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)))
  const state = hex(await digest('hair-stills:v2:' + verifier))
  const challenge = btoa(String.fromCharCode(...await digest(verifier)))
    .replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
  const query = new URLSearchParams({
    client_id: client, redirect_uri: callback, response_type: 'code',
    scope: 'https://www.googleapis.com/auth/drive.file', include_granted_scopes: 'false',
    prompt: 'select_account', access_type: 'online', state,
    code_challenge: challenge, code_challenge_method: 'S256',
  })
  signal.throwIfAborted()
  try {
    win.sessionStorage.setItem(pending, JSON.stringify({client, state, verifier, resume, selection, until:Date.now()+600000}))
    win.location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + query)
  } catch {
    try { win.sessionStorage.removeItem(pending) } catch {}
    throw new ExportError('Could not open Google. Allow storage in this tab and try again.')
  }
}

export async function returnGoogle(client, win = window, send = fetch, originalId = vaultStore.originalId) {
  if (win.location?.origin !== origin) return {}
  const fragment = win.location.hash
  if (!fragment?.startsWith('#hsreturn=')) {
    try { win.sessionStorage.removeItem(pending) } catch {}
    return {}
  }
  const retry = {error:'Google sign-in was canceled or expired. Please try again.'}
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
    if (!client || params.size !== 2 || !code || !/^[!-~]{1,4096}$/.test(code) ||
        !valid(state) || flow?.state !== state || flow.client !== client || !valid(flow.verifier) ||
        !Number.isSafeInteger(flow.until) || flow.until <= Date.now() || flow.until > Date.now()+600000 ||
        !(flow.resume === null || flow.resume === 'browser' || valid(flow.resume))) return retry
    const response = await send(origin+'/oauth/session',{
      method:'POST', headers:{'Content-Type':'application/json'},
      credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'origin',
      signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(25000)]),
      body:JSON.stringify({client,code,state,verifier:flow.verifier}),
    })
    if (response.status===401) return retry
    if (response.status===403) return {error:'Google Drive permission is needed. Please sign in again.'}
    if (!response.ok) throw Error()
    const {token,expires,email,accountId} = await response.json()
    if (typeof token!=='string'|| !/^[!-~]{1,4096}$/.test(token) ||
        !Number.isSafeInteger(expires)||expires<=Date.now()||expires>Date.now()+86400000 ||
        typeof email!=='string'|| !/^[!-~]{1,320}$/.test(email) ||
        typeof accountId!=='string'|| !/^[\w-]{1,128}$/.test(accountId)) throw Error()
    if (valid(flow.resume) && await accountSlot(accountId)!==flow.resume && await recoverySlot(accountId)!==flow.resume &&
        !await matchesJournalSlot(accountId, flow.resume, originalId))
      return {error:'Choose the Google account linked to this journal.'}
    ctrl.signal.throwIfAborted()
    return {connection:{token,expires,email,accountId},resume:flow.resume,selection:flow.selection}
  } catch {
    return {error:'Could not finish Google sign-in. Check your connection and try again.'}
  } finally {
    win.removeEventListener('pagehide',stop)
  }
}
