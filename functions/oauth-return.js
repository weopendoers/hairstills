import { callback, configured, fail, headers, nonce, origin, text } from './oauth/session.js';

// The registered gateway always returns to one app. A fragment keeps the
// single-use code out of the subsequent request for the journal shell.
export function onRequest({ request, env }) {
  if (request.method !== 'GET') return fail(405, 'GET');
  const url = new URL(request.url);
  const query = url.searchParams;
  const state = query.get('state');
  if (url.origin + url.pathname !== callback || query.getAll('state').length !== 1 || !nonce(state)) return fail(400);
  if (!configured(env)) return fail(503);
  const code = query.get('code');
  const canceled = query.has('error');
  if (!canceled && (query.getAll('code').length !== 1 || !text(code))) return fail(400);
  const destination = new URL('/', origin);
  destination.hash = new URLSearchParams({ hsreturn: state, code: canceled ? '' : code }).toString();
  return new Response(null, { status: 303, headers: { ...headers, Location: destination.href } });
}
