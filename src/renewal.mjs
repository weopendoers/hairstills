import { forgetSaved, protectedSlot } from './renewal-store.mjs';

const origin = 'https://hairstills.weopendoers.org';
const pending = 'hair-stills:oauth:v1';
const scope = 'https://www.googleapis.com/auth/drive.file';
const bytes = text => new TextEncoder().encode(text);
const hex = data => Array.from(new Uint8Array(data), n => n.toString(16).padStart(2, '0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const nonce = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const opaque = value => typeof value === 'string' && /^[A-Za-z0-9+/]{1,9998}={0,2}$/.test(value);

const reconnect = () => Object.assign(Error('Choose your Google account again.'), { reconnect: true });
const retry = () => Error('Could not reach Google sign-in. Check your connection and try again.');
const storageError = () => Error('Could not verify saved Google access. Check browser storage or reconnect.');

async function post(send, client, payload, signal) {
  try {
    const response = await send(origin + '/oauth/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'origin',
      signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]),
      body: JSON.stringify({ client, ...payload }),
    });
    if ([401, 403].includes(response.status)) return null;
    if (!response.ok) throw Error();
    return await response.json();
  } catch {
    throw retry();
  }
}

// Create once per sign-in attempt or unlocked journal. Importing this module
// never initiates a request, touches storage or processes a URL.
export function createRenewal({ enabled = false, clientId, win = globalThis, send = fetch } = {}) {
  const available = enabled === true && win.location?.origin === origin && typeof clientId === 'string' &&
    /^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(clientId);
  const controller = new AbortController();
  const active = () => available && !controller.signal.aborted;
  let started = false;
  let credentials, accountId, store, inflight, saving;
  function start() {
    if (!active() || started) throw reconnect();
    started = true;
  }

  async function begin({ renewable = false } = {}) {
    start();
    if (win.navigator.onLine === false) throw retry();
    const verifier = random();
    const consent = renewable === true;
    const state = hex(await crypto.subtle.digest('SHA-256', bytes('hair-stills:v1:' + consent + ':' + verifier)));
    const digest = await crypto.subtle.digest('SHA-256', bytes(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    const query = new URLSearchParams({
      client_id: clientId, redirect_uri: origin + '/oauth/callback', response_type: 'code',
      scope, include_granted_scopes: 'false', prompt: consent ? 'select_account consent' : 'select_account',
      access_type: consent ? 'offline' : 'online', state,
      code_challenge: challenge, code_challenge_method: 'S256',
    });
    if (!active()) throw reconnect();
    try {
      win.sessionStorage.setItem(pending, JSON.stringify({
        clientId, state, verifier, renewable: consent, until: Date.now() + 600000,
      }));
      win.location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + query);
    } catch {
      try { win.sessionStorage.removeItem(pending); } catch { /* Storage blocked. */ }
      throw storageError();
    }
  }

  async function returning() {
    const fragment = win.location?.hash;
    if (win.location?.origin !== origin) return null;
    if (!fragment?.startsWith('#hsreturn=')) {
      // An ordinary startup in this tab abandons an interrupted sign-in.
      if (available) {
        try { win.sessionStorage.removeItem(pending); } catch { /* Keep manual use available. */ }
      }
      return null;
    }
    let flow;
    try {
      win.history.replaceState(null, '', '/');
      const raw = win.sessionStorage.getItem(pending);
      win.sessionStorage.removeItem(pending);
      flow = JSON.parse(raw);
    } catch {
      throw storageError();
    }
    start();
    const params = new URLSearchParams(fragment.slice(1));
    const receipt = params.get('receipt');
    if (params.size !== 2 || !opaque(receipt) || !nonce(flow?.state) || flow.state !== params.get('hsreturn') ||
        !nonce(flow.verifier) || flow.clientId !== clientId || typeof flow.renewable !== 'boolean' ||
        !Number.isSafeInteger(flow.until) || flow.until <= Date.now() || flow.until > Date.now() + 600000) {
      throw reconnect();
    }
    return request({ receipt, state: flow.state, verifier: flow.verifier, renewable: flow.renewable, binding: random() });
  }

  function close() {
    controller.abort();
    credentials = store = accountId = undefined;
  }

  function checkStore() {
    if (!active()) throw reconnect();
    try {
      if (!store || store.current()) return;
    } catch {
      close();
      throw storageError();
    }
    close();
    throw reconnect();
  }

  async function request(payload) {
    checkStore();
    const startedAt = Date.now();
    const data = await post(send, clientId, payload, controller.signal);
    checkStore();
    const renewable = payload.renewable === true || !!payload.ticket;
    if (!data || typeof data.token !== 'string' || !/^[!-~]{1,4096}$/.test(data.token) ||
        !Number.isInteger(data.seconds) || data.seconds < 60 || data.seconds > 86400 ||
        typeof data.email !== 'string' || !/^[!-~]{1,320}$/.test(data.email) ||
        typeof data.accountId !== 'string' || !/^[\w-]{1,128}$/.test(data.accountId) ||
        (accountId && data.accountId !== accountId) || (renewable ? !opaque(data.ticket) : 'ticket' in data)) {
      const previous = store;
      close();
      try { await previous?.invalidate(); } catch { throw storageError(); }
      throw reconnect();
    }
    accountId = data.accountId;
    if (renewable) {
      credentials = { binding: payload.binding, ticket: data.ticket };
      try {
        await store?.save(credentials, active);
      } catch {
        close();
        throw storageError();
      }
    }
    if (!active()) throw reconnect();
    return { token: data.token, expires: startedAt + data.seconds * 1000, accountId, email: data.email };
  }

  async function renewSaved(saved) {
    let exchanging = false;
    try {
      return await saved.serialize(async () => {
        if (!active()) throw reconnect();
        // The initial snapshot identifies the session. Only follow rotations
        // within that session, never a new sign-in after another tab forgot it.
        const latest = await saved.load(true);
        if (!active() || latest.binding !== credentials.binding || !opaque(latest.ticket)) throw reconnect();
        exchanging = true;
        return request({ binding: latest.binding, ticket: latest.ticket });
      });
    } catch (error) {
      if (exchanging) throw error;
      close();
      throw reconnect();
    }
  }

  function renew() {
    if (!active() || !credentials) return Promise.reject(reconnect());
    if (saving) return Promise.reject(storageError());
    if (!inflight) {
      const work = store ? renewSaved(store) : request(credentials);
      inflight = work.finally(() => { inflight = undefined; });
    }
    return inflight;
  }

  async function remember({ consent, journalId, key } = {}) {
    if (!active() || !credentials || consent !== true || store || inflight) throw storageError();
    try {
      saving = true;
      store = protectedSlot(win, clientId, journalId, accountId, key);
      await store.save(credentials, active, true);
    } catch {
      store = undefined;
      throw storageError();
    } finally {
      saving = false;
    }
  }

  async function resume({ journalId, accountId: expected, key } = {}) {
    start();
    try {
      store = protectedSlot(win, clientId, journalId, expected, key);
      const saved = await store.load();
      if (!active() || !nonce(saved.binding) || !opaque(saved.ticket)) throw Error();
      accountId = expected;
      credentials = { binding: saved.binding, ticket: saved.ticket };
    } catch {
      close();
      throw storageError();
    }
    return renew();
  }

  async function forget() {
    close();
    if (win.location?.origin !== origin) throw storageError();
    let failed = false;
    try { win.sessionStorage.removeItem(pending); } catch { failed = true; }
    try { await forgetSaved(win); } catch { failed = true; }
    if (failed) throw storageError();
  }

  return { available, begin, returning, renew, remember, resume, close, forget };
}
