import { noStore, requireBasicAuth, type BasicAuthBindings } from '../server/src/basicAuth';

type Env = BasicAuthBindings & {
  TOKEN_API?: { fetch(request: Request): Promise<Response> };
};
type Context = {
  request: Request;
  env: Env;
  next(): Promise<Response>;
};

const TOKEN_ROUTES = new Set(['/api/livekit/session', '/api/livekit/voice-token']);

/** Protect every Pages route, including static assets. Proxy only known API routes. */
export async function onRequest({ request, env, next }: Context): Promise<Response> {
  const denied = await requireBasicAuth(request, env);
  if (denied) return denied;

  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/')) {
    if (!TOKEN_ROUTES.has(url.pathname)) {
      return noStore(new Response('Not found', { status: 404 }));
    }
    if (request.method !== 'POST') {
      return noStore(new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } }));
    }
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) {
      return noStore(new Response('Origin not allowed', { status: 403 }));
    }
    if (!env.TOKEN_API) {
      return noStore(new Response('Token API is not configured', { status: 503 }));
    }
    // Service binding stays inside Cloudflare. The Worker independently verifies Basic auth.
    return noStore(await env.TOKEN_API.fetch(request));
  }
  return noStore(await next());
}
