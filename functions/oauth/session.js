const origin = 'https://hairstills.weopendoers.org';
const scope = 'https://www.googleapis.com/auth/drive.file';
export const callback = origin + '/oauth/callback';
export const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};
const fail = status => new Response(null, { status, headers });
const bytes = text => new TextEncoder().encode(text);
const text = (value, max = 4096) => typeof value === 'string' && /^[!-~]+$/.test(value) && value.length <= max;
const nonce = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// Stateless. Separate the Google client secret from the key used to protect
// one-minute callback receipts and longer-lived, session-specific tickets.
export async function service(env) {
  const { GOOGLE_CLIENT_ID: client, GOOGLE_CLIENT_SECRET: secret, HAIR_STILLS_TICKET_KEY: raw } = env;
  if (env.HAIR_STILLS_RENEWAL !== 'enabled' || !text(client) ||
      !/^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(client) || !text(secret) ||
      typeof raw !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(raw)) return null;
  const unpack = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', unpack(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
  function algorithm(iv, purpose, binding) {
    const additionalData = bytes(JSON.stringify(['hair-stills:v1', callback, client, scope, purpose, binding]));
    return { name: 'AES-GCM', iv, additionalData };
  }
  return {
    client, secret,
    async seal(purpose, binding, data) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const box = await crypto.subtle.encrypt(algorithm(iv, purpose, binding), key, bytes(JSON.stringify(data)));
      return btoa(String.fromCharCode(...iv, ...new Uint8Array(box)));
    },
    async open(purpose, binding, value) {
      const box = unpack(value);
      const plain = await crypto.subtle.decrypt(algorithm(box.slice(0, 12), purpose, binding), key, box.slice(12));
      const data = JSON.parse(new TextDecoder().decode(plain));
      if (!(data.until > Date.now())) throw Error();
      return data;
    },
  };
}

// Bound streamed requests too, including bodies with no Content-Length.
async function payload(request) {
  const reader = request.body.getReader();
  const buffer = new Uint8Array(12000);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)));
    if (value.length > buffer.length - size) {
      void reader.cancel().catch(() => {});
      throw Error();
    }
    buffer.set(value, size);
    size += value.length;
  }
}

async function exchange(request, box) {
  const input = await payload(request);
  if (!nonce(input?.binding) || input.client !== box.client) throw Error();
  const { binding } = input;
  if (text(input.ticket, 10000) && Object.keys(input).length === 3) {
    const saved = await box.open('renew', binding, input.ticket);
    return {
      binding, saved, renewable: true,
      grant: { grant_type: 'refresh_token', refresh_token: saved.refresh },
    };
  }
  const { receipt, verifier, state, renewable } = input;
  if (Object.keys(input).length !== 6 || !text(receipt, 10000) || !nonce(verifier) ||
      !nonce(state) || typeof renewable !== 'boolean') throw Error();
  const proof = await crypto.subtle.digest('SHA-256', bytes('hair-stills:v1:' + renewable + ':' + verifier));
  if (Array.from(new Uint8Array(proof), n => n.toString(16).padStart(2, '0')).join('') !== state) throw Error();
  const { code } = await box.open('return', state, receipt);
  return {
    binding, renewable,
    grant: { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: callback },
  };
}

export async function session(request, env, send = fetch) {
  if (request.method !== 'POST' || request.url !== origin + '/oauth/session' ||
      request.headers.get('Origin') !== origin || request.headers.get('Content-Type') !== 'application/json' ||
      Number(request.headers.get('Content-Length')) > 12000) return fail(400);
  try {
    const box = await service(env);
    if (!box) return fail(503);
    const flow = await exchange(request, box).catch(() => null);
    if (!flow) return fail(401);
    const { binding, saved, grant, renewable } = flow;
    const options = { redirect: 'error', signal: AbortSignal.timeout(15000) };
    const result = await send('https://oauth2.googleapis.com/token', {
      ...options, method: 'POST',
      body: new URLSearchParams({ client_id: box.client, client_secret: box.secret, ...grant }),
    });
    const value = await result.json();
    if (!result.ok) return fail(value?.error === 'invalid_grant' ? 401 : 503);
    // Only a previously checked refresh grant may omit its unchanged scope.
    if ((!saved || Object.hasOwn(value, 'scope')) && value.scope !== scope) return fail(403);
    const { access_token: token, expires_in: seconds, refresh_token: refresh } = value;
    if (value.token_type !== 'Bearer' || !text(token) || !Number.isInteger(seconds) ||
        seconds < 60 || seconds > 86400) return fail(503);
    if (renewable && (!saved || refresh !== undefined) && !text(refresh)) return fail(401);

    const about = await send('https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)', {
      ...options, headers: { Authorization: 'Bearer ' + token },
    });
    if (!about.ok) return fail(about.status === 401 ? 401 : 503);
    const { permissionId: accountId, emailAddress: email } = (await about.json()).user;
    if (!text(accountId, 128) || !/^[\w-]+$/.test(accountId) || !text(email, 320)) return fail(503);
    if (saved && saved.accountId !== accountId) return fail(401);
    const output = { token, seconds, email, accountId };
    if (renewable) {
      let until = saved?.until ?? Date.now() + 30 * 86400000;
      if (value.refresh_token_expires_in !== undefined) {
        const lifetime = value.refresh_token_expires_in;
        if (!Number.isSafeInteger(lifetime) || lifetime <= 0) return fail(401);
        until = Math.min(until, Date.now() + lifetime * 1000);
      }
      if (until <= Date.now()) return fail(401);
      output.ticket = await box.seal('renew', binding, { refresh: refresh ?? saved.refresh, accountId, until });
    }
    return Response.json(output, { headers });
  } catch {
    return fail(503);
  }
}

export const onRequest = ({ request, env }) => session(request, env);
