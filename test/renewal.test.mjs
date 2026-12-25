import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { onRequest as callback } from '../functions/oauth/callback.js';
import { session } from '../functions/oauth/session.js';
import { createRenewal } from '../src/renewal.mjs';

const origin = 'https://hairstills.weopendoers.org';
const client = '123-synthetic.apps.googleusercontent.com';
const scope = 'https://www.googleapis.com/auth/drive.file';
const env = {
  HAIR_STILLS_RENEWAL: 'enabled', GOOGLE_CLIENT_ID: client, GOOGLE_CLIENT_SECRET: 'fictional-secret',
  HAIR_STILLS_TICKET_KEY: btoa('x'.repeat(32)),
};
const sample = {
  access_token: 'fictional-access', expires_in: 3600, refresh_token: 'fictional-refresh',
  token_type: 'Bearer', scope,
};
const account = { permissionId: 'person-A', emailAddress: 'fiction@example.invalid' };
const device = async () => ({
  key: await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
  journalId: 'journal-A', accountId: account.permissionId,
});
const request = (body, from = origin, url = origin + '/oauth/session') => new Request(url, {
  method: 'POST', headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const redirect = (params, config = env) => callback({
  request: new Request(origin + '/oauth/callback?' + new URLSearchParams(params)), env: config,
});
function storage() {
  const values = new Map();
  return {
    values, getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v),
    removeItem: k => values.delete(k),
  };
}

function fixture() {
  const localStorage = storage(), sessionStorage = storage();
  const posts = [], responses = [], calls = [];
  const queues = new Map();
  const locks = {
    request(slot, fn) {
      if (slot.endsWith(':exchange')) locks.onExchange?.();
      const work = (queues.get(slot) ?? Promise.resolve()).then(fn);
      queues.set(slot, work.catch(() => {}));
      return work;
    },
  };
  const win = {
    localStorage, sessionStorage,
    location: { origin, hash: '', assign(url) { this.destination = new URL(url); } },
    history: { replaceState(_state, _title, path) { win.location.hash = ''; this.path = path; } },
    navigator: { onLine: true, locks },
  };
  const mock = {
    token: sample, user: account,
    async send(url, options) {
      calls.push({ url, options });
      if (url.includes('/about?')) return Response.json({ user: mock.user });
      return mock.reply ? mock.reply(options.body) : Response.json(mock.token);
    },
  };
  async function send(url, options) {
    posts.push({ url, options, body: JSON.parse(options.body) });
    const res = await session(request(posts.at(-1).body, origin, url), env, mock.send);
    responses.push(await res.clone().text());
    return res;
  }
  const auth = options => createRenewal({ enabled: true, clientId: client, win, send, ...options });
  async function begin(options = { renewable: true }) {
    await auth().begin(options);
    const params = win.location.destination.searchParams;
    const res = await redirect({ state: params.get('state'), code: 'fictional/code', next: 'https://example.invalid' });
    const destination = new URL(res.headers.get('location'));
    win.location.hash = destination.hash;
    return { params, destination, res };
  }
  async function connect() {
    await begin();
    const controller = auth();
    await controller.returning();
    return controller;
  }
  return { win, mock, send, auth, begin, connect, calls, posts, responses, localStorage, sessionStorage };
}

test('inactive by default, unavailable off-origin, offline or without client and runtime configuration', async () => {
  const f = fixture();
  assert.equal(createRenewal({ win: f.win, clientId: client }).available, false);
  for (const override of [{ enabled: 'true' }, { clientId: '' }, { clientId: 'wrong' }]) {
    await assert.rejects(f.auth(override).begin());
  }
  f.win.location.origin = 'https://other.invalid';
  await assert.rejects(f.auth().begin());
  f.win.location.origin = origin;
  f.win.navigator.onLine = false;
  await assert.rejects(f.auth().begin(), /connection/);
  assert.equal(f.sessionStorage.values.size + f.posts.length, 0);
  assert.equal(f.win.location.destination, undefined);
  for (const name of Object.keys(env)) {
    const disabled = { ...env, [name]: '' };
    assert.equal((await redirect({ state: 'a'.repeat(64) }, disabled)).status, 503);
    assert.equal((await session(request({}), disabled, f.mock.send)).status, 503);
  }
  assert.equal(f.calls.length, 0);
});

test('same-tab sign-in requests drive.file only and consumes one receipt with PKCE, without retention', async () => {
  const f = fixture();
  const { params, destination, res } = await f.begin({});
  assert.equal(f.win.location.destination.origin + f.win.location.destination.pathname,
    'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(params.get('access_type'), 'online');
  assert.equal(params.get('scope'), scope);
  assert.equal(params.get('include_granted_scopes'), 'false');
  assert.equal(params.get('redirect_uri'), origin + '/oauth/callback');
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(destination.origin + destination.pathname + destination.search, origin + '/');
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(res.headers.get('Referrer-Policy'), 'no-referrer');
  assert.ok(!destination.href.includes('fictional'));
  const replay = destination.hash;
  const controller = f.auth();
  const result = await controller.returning();
  assert.equal(f.win.location.hash, '');
  assert.equal(f.win.history.path, '/');
  assert.equal(f.posts[0].options.credentials, 'omit');
  assert.equal(f.posts[0].options.redirect, 'error');
  assert.equal(f.posts[0].options.cache, 'no-store');
  const { url, options } = f.calls[0];
  assert.equal(url, 'https://oauth2.googleapis.com/token');
  assert.equal(options.redirect, 'error');
  assert.equal(options.body.get('redirect_uri'), params.get('redirect_uri'));
  assert.equal(options.body.get('code'), 'fictional/code');
  const challenge = createHash('sha256').update(options.body.get('code_verifier')).digest('base64url');
  assert.equal(challenge, params.get('code_challenge'));
  assert.equal(f.calls[1].options.headers.Authorization, 'Bearer ' + sample.access_token);
  assert.deepEqual(Object.keys(result).sort(), ['accountId', 'email', 'expires', 'token']);
  assert.equal(result.accountId, account.permissionId);
  assert.ok(result.expires > Date.now());
  assert.ok(!f.responses[0].includes('ticket'));
  await assert.rejects(controller.renew(), { reconnect: true });
  assert.equal(await f.auth().returning(), null);
  f.win.location.hash = replay;
  await assert.rejects(f.auth().returning());
  assert.equal(f.posts.length, 1);
  assert.equal(f.localStorage.values.size + f.sessionStorage.values.size, 0);
});

test('wrong tab, state, denial, repeated fields and expired flow never call the service', async () => {
  for (const reason of ['tab', 'state', 'denial', 'duplicate', 'expired', 'changed-client']) {
    const f = fixture();
    const { params } = await f.begin();
    const state = params.get('state');
    if (reason === 'tab') f.win.sessionStorage = storage();
    if (reason === 'state') f.win.location.hash = f.win.location.hash.replace(state, 'b'.repeat(64));
    if (reason === 'duplicate') f.win.location.hash += '&receipt=again';
    if (reason === 'denial') {
      const res = await redirect({ state, error: 'access_denied', code: 'ignored' });
      f.win.location.hash = new URL(res.headers.get('Location')).hash;
    }
    if (reason === 'expired') {
      const [[key, value]] = f.sessionStorage.values;
      f.sessionStorage.setItem(key, JSON.stringify({ ...JSON.parse(value), until: Date.now() - 1 }));
    }
    const controller = f.auth(reason === 'changed-client' ? { clientId: '2-other.apps.googleusercontent.com' } : {});
    await assert.rejects(controller.returning());
    assert.equal(f.win.location.hash, '');
    assert.equal(f.win.sessionStorage.values.size + f.posts.length, 0);
  }
});

test('session rejects unexpected destinations, malformed requests, changed state, verifier and consent locally', async () => {
  const f = fixture();
  await f.connect();
  const body = f.posts[0].body;
  const state = 'b'.repeat(64);
  assert.equal((await redirect([['state', state], ['state', state]])).status, 400);
  for (const url of ['https://other.invalid/oauth/callback', origin + '/wrong']) {
    assert.equal((await callback({ request: new Request(url + '?state=' + state), env })).status, 400);
  }
  for (const req of [
    request(body, 'https://other.invalid'), request(body, origin, 'https://other.invalid/oauth/session'),
    request(body, origin, origin + '/oauth/session?code=bad'), request({ large: 'x'.repeat(13000) }),
    new Request(origin + '/oauth/session'), new Request(origin + '/oauth/session', { method: 'POST', body: '{}' }),
    ...[{ state }, { verifier: state }, { renewable: false }, { client: 'other' }, { ticket: 'mixed' },
      { receipt: 'broken' }].map(change => request({ ...body, ...change })),
  ]) {
    const response = await session(req, env, f.mock.send);
    assert.ok([400, 401].includes(response.status));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.text(), '');
  }
  assert.equal(f.calls.length, 2);
});

test('renewal is opt-in, single-flight, session specific and bound to the original account and key', async () => {
  const f = fixture();
  const controller = await f.connect();
  assert.equal(f.win.location.destination.searchParams.get('access_type'), 'offline');
  assert.equal(f.localStorage.values.size + f.sessionStorage.values.size, 0);
  f.mock.token = { ...sample, scope: undefined, refresh_token: 'rotated', access_token: 'updated' };
  const [one, two] = await Promise.all([controller.renew(), controller.renew()]);
  assert.equal(one.token, 'updated');
  assert.deepEqual(one, two);
  assert.equal(f.calls.length, 4);
  assert.equal(f.calls[2].options.body.get('refresh_token'), sample.refresh_token);
  f.mock.token.refresh_token = undefined;
  await controller.renew();
  assert.equal(f.calls[4].options.body.get('refresh_token'), 'rotated');
  assert.ok(!f.responses.some(raw => /fictional-refresh|rotated|fictional-secret/.test(raw)));
  const { ticket, binding } = f.posts[1].body;
  for (const [data, config] of [
    [{ ticket, binding: 'd'.repeat(64) }, env], [{ ticket: 'XyZ' + ticket, binding }, env],
    [{ ticket, binding }, { ...env, HAIR_STILLS_TICKET_KEY: btoa('y'.repeat(32)) }],
    [{ ticket, binding, client: '234-other.apps.googleusercontent.com' },
      { ...env, GOOGLE_CLIENT_ID: '234-other.apps.googleusercontent.com' }],
  ]) {
    assert.equal((await session(request({ client, ...data }), config, f.mock.send)).status, 401);
  }
  assert.equal(f.calls.length, 6);
  f.mock.user = { ...account, permissionId: 'person-B' };
  await assert.rejects(controller.renew(), { reconnect: true });
  await assert.rejects(controller.renew(), { reconnect: true });
  assert.equal(f.calls.length, 8);
});

test('rejects broader or missing scopes, incomplete grants and short or expired tickets', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  for (const override of [
    { scope: undefined }, { scope: scope + ' other' }, { refresh_token: undefined },
    { token_type: 'unexpected' }, { expires_in: 0 }, { access_token: '' },
  ]) {
    const f = fixture();
    f.mock.token = { ...sample, ...override };
    await assert.rejects(f.connect());
    assert.equal(f.calls.length, 1);
    assert.equal(f.responses[0], '');
  }
  const f = fixture();
  await f.begin();
  t.mock.timers.tick(61000);
  await assert.rejects(f.auth().returning(), { reconnect: true });
  assert.equal(f.calls.length, 0);
  const controller = await f.connect();
  f.mock.token = { ...sample, scope: scope + ' extra' };
  await assert.rejects(controller.renew(), { reconnect: true });
  f.mock.token = { ...sample, refresh_token_expires_in: 2 };
  const shorter = await f.connect();
  t.mock.timers.tick(2100);
  await assert.rejects(shorter.renew(), { reconnect: true });
  f.mock.token = sample;
  const standard = await f.connect();
  t.mock.timers.tick(29 * 86400000);
  await standard.renew();
  t.mock.timers.tick(86400000);
  await assert.rejects(standard.renew(), { reconnect: true });
});

test('only affirmative persistence with a protected device key allows a new session to resume', async () => {
  const f = fixture();
  const trust = await device();
  const controller = await f.connect();
  const extractable = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  for (const params of [trust, { ...trust, consent: 'yes' }, { ...trust, consent: true, key: extractable }]) {
    await assert.rejects(controller.remember(params));
  }
  assert.equal(f.localStorage.values.size, 0);
  await controller.remember({ ...trust, consent: true });
  const [ciphertext] = f.localStorage.values.values();
  for (const marker of [sample.access_token, sample.refresh_token, account.emailAddress, trust.journalId,
    trust.accountId, f.posts[0].body.binding, JSON.parse(f.responses[0]).ticket]) {
    assert.ok(!ciphertext.includes(marker));
  }
  controller.close();
  await assert.rejects(controller.renew());
  for (const mismatch of [await device(), { accountId: 'person-B' }, { journalId: 'journal-B' }]) {
    await assert.rejects(f.auth().resume({ ...trust, ...mismatch }));
  }
  assert.equal(f.posts.length, 1);
  const resumed = f.auth();
  const result = await resumed.resume(trust);
  assert.equal(result.accountId, trust.accountId);
  assert.notEqual([...f.localStorage.values.values()][0], ciphertext);
  await resumed.forget();
  assert.equal(f.localStorage.values.size, 0);
  await assert.rejects(f.auth().resume(trust));
  assert.equal(f.posts.length, 2);
});

test('temporary failure is retryable without disclosing provider details, revoked access is forgotten', async () => {
  const f = fixture();
  const trust = await device();
  const controller = await f.connect();
  await controller.remember({ ...trust, consent: true });
  f.mock.reply = () => { throw Error('fictional-secret'); };
  await assert.rejects(controller.renew(), error => error.message.includes('connection') && !error.message.includes('secret'));
  assert.equal(f.localStorage.values.size, 1);
  f.mock.reply = null;
  await controller.renew();
  f.mock.reply = () => Response.json({ error: 'invalid_grant', detail: 'fictional-secret' }, { status: 400 });
  await assert.rejects(controller.renew(), { reconnect: true });
  assert.equal(f.localStorage.values.size, 0);
  await assert.rejects(f.auth().resume(trust));
  assert.ok(f.responses.every(value => !value.includes('fictional-secret')));
});

test('a delayed reply cannot renew after lock or recreate access cleared by another tab', async () => {
  for (const action of ['close', 'forget']) {
    const f = fixture();
    const trust = await device();
    const controller = await f.connect();
    await controller.remember({ ...trust, consent: true });
    const before = [...f.localStorage.values.values()];
    const delayed = Promise.withResolvers();
    const sent = Promise.withResolvers();
    f.mock.reply = () => { sent.resolve(); return delayed.promise; };
    const renewing = controller.renew();
    await sent.promise;
    if (action === 'close') controller.close();
    else await f.auth().forget();
    delayed.resolve(Response.json(sample));
    await assert.rejects(renewing);
    await assert.rejects(controller.renew());
    assert.deepEqual([...f.localStorage.values.values()], action === 'close' ? before : []);
    if (action === 'forget') await assert.rejects(f.auth().resume(trust));
  }
});

test('forget queues behind an in-progress first save and a competing login cannot overwrite existing trust', async () => {
  const f = fixture();
  const trust = await device();
  const controller = await f.connect();
  const saving = controller.remember({ ...trust, consent: true });
  const clearing = f.auth().forget();
  await Promise.all([saving, clearing]);
  assert.equal(f.localStorage.values.size, 0);
  await assert.rejects(controller.renew());
  const other = await f.connect();
  await other.remember({ ...trust, consent: true });
  const before = [...f.localStorage.values.values()];
  const competing = await f.connect();
  await assert.rejects(competing.remember({ ...trust, consent: true }));
  assert.deepEqual([...f.localStorage.values.values()], before);
});

test('interrupted navigation, blocked storage and missing locks do not silently keep or reuse a grant', async () => {
  const f = fixture();
  await f.auth().begin();
  assert.equal(await f.auth().returning(), null);
  assert.equal(f.sessionStorage.values.size, 0);
  const controller = await f.connect();
  const trust = await device();
  await controller.remember({ ...trust, consent: true });
  controller.close();
  const locks = f.win.navigator.locks;
  f.win.navigator.locks = undefined;
  await assert.rejects(f.auth().resume(trust));
  assert.equal(f.posts.length, 1);
  f.win.navigator.locks = locks;
  f.win.sessionStorage = {
    removeItem() { throw Error('fictional-secret'); },
    setItem() { throw Error('fictional-secret'); },
  };
  f.win.location.destination = undefined;
  await assert.rejects(f.auth().begin(), /storage/);
  assert.equal(f.win.location.destination, undefined);
  await assert.rejects(f.auth().forget(), /storage/);
  assert.equal(f.localStorage.values.size, 0);
});

test('two tabs restore and renew serially even if a duplicate would be rejected before the first reply', async () => {
  const f = fixture();
  const trust = await device();
  const controller = await f.connect();
  await controller.remember({ ...trust, consent: true });
  controller.close();
  const tabs = [f.auth(), f.auth()];
  let expected = sample.refresh_token;
  let count = 0;
  for (const phase of ['resume', 'renew']) {
    const first = Promise.withResolvers();
    const release = Promise.withResolvers();
    const queued = Promise.withResolvers();
    let attempts = 0;
    f.win.navigator.locks.onExchange = () => {
      if (++attempts === 2) queued.resolve();
    };
    const submitted = [];
    f.mock.reply = async body => {
      const token = body.get('refresh_token');
      submitted.push(token);
      if (token !== expected) {
        // A duplicate is rejected immediately while the valid rotated reply is in flight.
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      const next = 'rotation-' + ++count;
      expected = next;
      if (submitted.length === 1) {
        first.resolve();
        await release.promise;
      }
      return Response.json({ ...sample, refresh_token: next });
    };
    const previous = expected;
    const work = Promise.allSettled(tabs.map(tab => phase === 'resume' ? tab.resume(trust) : tab.renew()));
    await Promise.all([first.promise, queued.promise]);
    assert.deepEqual(submitted, [previous]);
    release.resolve();
    const results = await work;
    assert.deepEqual(results.map(result => result.status), ['fulfilled', 'fulfilled']);
    assert.deepEqual(submitted, [previous, 'rotation-' + (count - 1)]);
    assert.equal(f.localStorage.values.size, 1);
  }
  await f.auth().resume(trust);
  assert.equal(count, 5);
});

test('forget bypasses a blocked exchange, queued tabs cannot adopt a replacement session', async () => {
  const f = fixture();
  const trust = await device();
  const original = await f.connect();
  await original.remember({ ...trust, consent: true });
  const sent = Promise.withResolvers(), delayed = Promise.withResolvers();
  f.mock.reply = () => { sent.resolve(); return delayed.promise; };
  const active = original.renew();
  await sent.promise;
  const queued = Promise.withResolvers();
  f.win.navigator.locks.onExchange = queued.resolve;
  const waiting = f.auth().resume(trust);
  const results = Promise.allSettled([active, waiting]);
  await queued.promise;
  await f.auth().forget();
  f.mock.reply = null;
  const replacement = await f.connect();
  await replacement.remember({ ...trust, consent: true });
  const before = [...f.localStorage.values.values()];
  delayed.resolve(Response.json({ error: 'invalid_grant' }, { status: 400 }));
  assert.deepEqual((await results).map(result => result.status), ['rejected', 'rejected']);
  assert.equal(f.posts.length, 3);
  assert.deepEqual([...f.localStorage.values.values()], before);
  await replacement.renew();
});

test('configured journal entrance goes straight to Google, returns once and never requests renewal', async () => {
  const { beginGoogle, returnGoogle } = await import('../src/google.mjs');
  const f = fixture();
  const win = Object.assign(new EventTarget(), f.win);
  assert.deepEqual(await returnGoogle(client, win, true, f.send), {});
  assert.equal(win.location.destination, undefined);
  const pending = new AbortController();
  assert.equal(await beginGoogle(client, pending.signal, win, true), null);
  const url = win.location.destination;
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('access_type'), 'online');
  assert.equal(url.searchParams.get('scope'), scope);
  const state = url.searchParams.get('state');
  const response = await redirect({ state, code: 'fictional' });
  const hash = new URL(response.headers.get('location')).hash;
  win.location.hash = hash;
  const result = await returnGoogle(client, win, true, f.send);
  assert.equal(result.connection.accountId, account.permissionId);
  assert.equal(f.posts[0].body.renewable, false);
  assert.equal(f.localStorage.values.size + f.sessionStorage.values.size, 0);
  win.location.hash = hash;
  assert.deepEqual(await returnGoogle(client, win, true, f.send), { canceled: true });
  assert.equal(f.posts.length, 1);
});

test('canceled Google return and interrupted navigation never activate a journal', async () => {
  const { beginGoogle, returnGoogle } = await import('../src/google.mjs');
  const f = fixture();
  const win = Object.assign(new EventTarget(), f.win);
  const pending = new AbortController();
  const started = beginGoogle(client, pending.signal, win, true);
  pending.abort();
  await assert.rejects(started);
  assert.equal(win.location.destination, undefined);
  await beginGoogle(client, new AbortController().signal, win, true);
  const state = win.location.destination.searchParams.get('state');
  const response = await redirect({ state, error: 'access_denied' });
  win.location.hash = new URL(response.headers.get('location')).hash;
  assert.deepEqual(await returnGoogle(client, win, true, f.send), { canceled: true });
  assert.equal(win.location.hash, '');
  assert.equal(f.posts.length, 0);
  assert.equal(f.localStorage.values.size + f.sessionStorage.values.size, 0);
});
