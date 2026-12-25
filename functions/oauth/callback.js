import { callback, headers, service } from './session.js';

export async function onRequest({ request, env }) {
  try {
    const url = new URL(request.url);
    const query = url.searchParams;
    const state = query.get('state');
    if (request.method !== 'GET' || url.origin + url.pathname !== callback ||
        query.getAll('state').length !== 1 || !/^[a-f0-9]{64}$/.test(state)) {
      return new Response(null, { status: 400, headers });
    }
    const box = await service(env);
    if (!box) return new Response(null, { status: 503, headers });
    const destination = new URL('/', callback);
    const fragment = new URLSearchParams({ hsreturn: state });
    const code = query.get('code');
    if (!query.has('error') && query.getAll('code').length === 1 && /^[!-~]{1,4096}$/.test(code)) {
      fragment.set('receipt', await box.seal('return', state, { code, until: Date.now() + 60000 }));
    }
    destination.hash = fragment.toString();
    return new Response(null, { status: 303, headers: { ...headers, Location: destination.href } });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
