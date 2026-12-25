export const origin = 'https://hairstills.weopendoers.org';
export const callback = origin + '/oauth-return';
const scope = 'https://www.googleapis.com/auth/drive.file';
export const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};
export const fail = (status, allow) => new Response(null, {
  status, headers: allow ? { ...headers, Allow: allow } : headers,
});
export const text = (value, max = 4096) => typeof value === 'string' && value.length <= max && /^[!-~]+$/.test(value);
export const nonce = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function configured(env) {
  return text(env?.GOOGLE_CLIENT_ID) && /^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(env.GOOGLE_CLIENT_ID) &&
    text(env.GOOGLE_CLIENT_SECRET);
}

// Bound streamed requests too, including bodies with no Content-Length.
const limit = 12000;
async function payload(request) {
  const reader = request.body.getReader();
  const buffer = new Uint8Array(limit);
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

export async function session(request, env, send = fetch) {
  if (request.method !== 'POST') return fail(405, 'POST');
  if (request.url !== origin + '/oauth/session' || request.headers.get('Origin') !== origin ||
      request.headers.get('Content-Type') !== 'application/json' ||
      Number(request.headers.get('Content-Length')) > limit) return fail(400);
  try {
    if (!configured(env)) return fail(503);
    const input = await payload(request).catch(() => null);
    if (input?.client !== env.GOOGLE_CLIENT_ID || Object.keys(input).length !== 4 ||
        !text(input.code) || !nonce(input.state) || !nonce(input.verifier)) return fail(401);
    const bytes = new TextEncoder().encode('hair-stills:v2:' + input.verifier);
    const proof = await crypto.subtle.digest('SHA-256', bytes);
    if (Array.from(new Uint8Array(proof), n => n.toString(16).padStart(2, '0')).join('') !== input.state) return fail(401);

    // The provider verifies PKCE and consumes the single-use code. Never
    // follow redirects carrying credentials or retry an uncertain exchange.
    const options = { redirect: 'error', signal: AbortSignal.timeout(15000) };
    const started = Date.now();
    const result = await send('https://oauth2.googleapis.com/token', {
      ...options, method: 'POST',
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
        grant_type: 'authorization_code', code: input.code, code_verifier: input.verifier, redirect_uri: callback,
      }),
    });
    const value = await result.json();
    if (!result.ok) return fail(value?.error === 'invalid_grant' ? 401 : 503);
    if (value?.scope !== scope) return fail(403);
    const { access_token: token, expires_in: seconds } = value;
    if (value.token_type !== 'Bearer' || !text(token) || !Number.isInteger(seconds) ||
        seconds < 60 || seconds > 86400) return fail(503);

    const about = await send('https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)', {
      ...options, headers: { Authorization: 'Bearer ' + token },
    });
    if (!about.ok) return fail(about.status === 401 ? 401 : 503);
    const { permissionId: accountId, emailAddress: email } = (await about.json()).user;
    if (!text(accountId, 128) || !/^[\w-]+$/.test(accountId) || !text(email, 320)) return fail(503);
    return Response.json({ token, accountId, email, expires: started + seconds * 1000 }, { headers });
  } catch {
    return fail(503);
  }
}

export const onRequest = ({ request, env }) => session(request, env);
