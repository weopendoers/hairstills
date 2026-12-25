import * as config from './config.mjs'
import { createRenewal } from './renewal.mjs'

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_URL = 'https://accounts.google.com/gsi/client';
const API = 'https://www.googleapis.com/drive/v3';
export class ExportError extends Error {}

const validAccountId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

async function driveRequest(url, token, signal, options = {}, request = fetch) {
  signal.throwIfAborted();
  try {
    const response = await request(url, {
      ...options,
      headers: { ...options.headers, Authorization: 'Bearer ' + token },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
    });
    if (response.status === 401) {
      const error = new ExportError('Google Drive access expired. Choose your Google account again.');
      error.reconnect = true;
      throw error;
    }
    if (!response.ok) {
      throw new ExportError('Google Drive could not complete the request. Check your connection, access and available storage, then try again.');
    }
    return await response.json();
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ExportError) throw error;
    throw new ExportError('Could not confirm the Google Drive request. Check Drive and try again to skip copies already there.');
  }
}

function oauth(win) {
  const api = win.google?.accounts?.oauth2;
  return typeof api?.initTokenClient === 'function' ? api : null;
}

export function loadGoogle(signal, win) {
  signal.throwIfAborted();
  if (oauth(win)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = win.document.createElement('script');
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
    const finish = error => {
      deadline.removeEventListener('abort', failed);
      script.onload = null;
      script.onerror = null;
      script.remove();
      if (error) reject(error);
      else resolve();
    };
    const failed = () => finish(new ExportError('Google sign-in could not load. Check your connection and try again.'));
    deadline.addEventListener('abort', failed, { once: true });
    script.src = GIS_URL;
    script.referrerPolicy = 'strict-origin-when-cross-origin';
    script.onload = () => oauth(win) ? finish() : failed();
    script.onerror = failed;
    win.document.head.append(script);
  });
}

function requestGoogleToken(clientId, signal, win) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const api = oauth(win);
    if (!api) {
      reject(new ExportError('Enable Google sign-in before choosing your account.'));
      return;
    }
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(120000)]);
    const finish = (error, connection) => {
      if (settled) return;
      settled = true;
      deadline.removeEventListener('abort', canceled);
      if (error) reject(error);
      else resolve(connection);
    };
    const canceled = () => finish(new ExportError('Google sign-in ended before access was granted.'));
    let settled = false;
    deadline.addEventListener('abort', canceled, { once: true });
    try {
      api.initTokenClient({
        client_id: clientId, scope: SCOPE, include_granted_scopes: false,
        callback(response) {
          const seconds = Number(response?.expires_in);
          if (!response?.access_token || !Number.isFinite(seconds) || seconds <= 0 ||
              !api.hasGrantedAllScopes(response, SCOPE)) {
            finish(new ExportError('Google Drive access was not granted.'));
            return;
          }
          finish(null, { token: response.access_token, expires: Date.now() + seconds * 1000 });
        },
        error_callback(error) {
          if (error?.type === 'popup_closed') {
            finish(Object.assign(new ExportError('Google sign-in canceled.'), { canceled: true }));
          } else finish(new ExportError('Your browser blocked the Google window. Continue below to try again.'));
        },
      }).requestAccessToken({ prompt: 'select_account' });
    } catch {
      finish(new ExportError('Google sign-in could not open. Check the setup and try again.'));
    }
  });
}

export async function signIn(clientId, signal, win) {
  const grant = await requestGoogleToken(clientId, signal, win);
  const profile = await driveRequest(API + '/about?fields=user(emailAddress,permissionId)', grant.token, signal);
  signal.throwIfAborted();
  const email = profile?.user?.emailAddress;
  const accountId = profile?.user?.permissionId;
  if (typeof email !== 'string' || !email || !validAccountId(accountId)) {
    throw new ExportError('Could not verify the Google account. Try again.');
  }
  return { ...grant, email, accountId };
}

// Use an unguessable channel for one login. Never put the access token in a URL,
// local storage, the journal or a message addressed to an arbitrary window.
export function connectWindow(client, signal, host=window) {
  signal.throwIfAborted()
  if (!client || !host.BroadcastChannel) throw new ExportError('Use a browser with support for sign-in windows.')
  const nonce=crypto.randomUUID()
  const channel=new host.BroadcastChannel('hair-stills-login-'+nonce)
  return new Promise((resolve,reject)=>{
    let timeout, settled=false
    const finish=(error,result)=>{
      if(settled)return
      settled=true
      channel.onmessage=null
      signal.removeEventListener('abort',cancel)
      clearTimeout(timeout)
      channel.postMessage({type:'close'})
      channel.close()
      if(error)reject(error)
      else resolve(result)
    }
    const cancel=()=>finish(Object.assign(new ExportError('Google sign-in canceled.'),{canceled:true}))
    const expire=()=>finish(new ExportError('Could not connect. Allow pop-ups for this site and try again.'))
    signal.addEventListener('abort',cancel,{once:true})
    channel.onmessage=({data})=>{
      if(data?.type==='ready'){
        clearTimeout(timeout)
        timeout=setTimeout(expire,150000)
        channel.postMessage({type:'start'})
      }else if(data?.type==='connected'){
        const {token,expires,email,accountId}=data
        if(typeof token!=='string'||!token||typeof email!=='string'||!email||
           !validAccountId(accountId)||!Number.isFinite(expires)||expires<=Date.now())return expire()
        finish(null,{token,expires,email,accountId})
      }else if(data?.type==='cancel')cancel()
    }
    timeout=setTimeout(expire,16000)
    try {host.open('./signin.html#'+nonce,'_blank','noopener,noreferrer,popup,width=490,height=680')}
    catch {expire()}
  })
}

// Only a configured production build can use the fixed callback. Connecting
// from inside an unlocked journal still uses the isolated window so drafts,
// pending writes and photo selections never have to cross a page navigation.
export async function beginGoogle(clientId, signal, win = window, enabled = config.GOOGLE_SAME_TAB) {
  signal.throwIfAborted()
  const auth = createRenewal({ enabled, clientId, win })
  if (!auth.available) return connectWindow(clientId, signal, win)
  const stop = () => auth.close()
  signal.addEventListener('abort', stop, { once: true })
  try {
    await auth.begin({ renewable: false })
    // Navigation owns the result. No local setup until the matching return.
    return null
  } catch {
    throw new ExportError('Could not open Google. Check your connection and browser storage, then try again.')
  } finally {
    signal.removeEventListener('abort', stop)
    auth.close()
  }
}

export async function returnGoogle(clientId, win = window, enabled = config.GOOGLE_SAME_TAB, send = fetch) {
  const auth = createRenewal({ enabled, clientId, win, send })
  const stop = () => auth.close()
  win.addEventListener('pagehide', stop, { once: true })
  try {
    const connection = await auth.returning()
    return connection ? { connection } : {}
  } catch {
    return { canceled: true }
  } finally {
    win.removeEventListener('pagehide', stop)
    auth.close()
  }
}
