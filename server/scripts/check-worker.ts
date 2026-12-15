import { onRequest as pagesRequest } from '../../functions/_middleware.ts';
import app, { type WorkerBindings } from '../src/worker.ts';

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const frontendOrigin = 'http://localhost:5173';
const auth = 'Basic ' + btoa('test-user:test-password');
const bindings: WorkerBindings = {
  BASIC_AUTH_USERNAME: 'test-user',
  BASIC_AUTH_PASSWORD: 'test-password',
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'secret',
  ALLOWED_ORIGINS: frontendOrigin,
};

const health = await app.request('http://worker.test/health');
assert(health.status === 200, 'health returns 200 without bindings');
const healthPayload = (await health.json()) as Record<string, unknown>;
assert(healthPayload.status === 'ok', 'health payload is ok');
assert(healthPayload.runtime === 'cloudflare-workers', 'health reports Worker runtime');

const preflight = await app.request(
  'http://worker.test/api/livekit/session',
  {
    method: 'OPTIONS',
    headers: { Origin: frontendOrigin },
  },
  bindings,
);
assert(preflight.status === 204, 'allowed CORS preflight succeeds');
assert(
  preflight.headers.get('Access-Control-Allow-Origin') === frontendOrigin,
  'allowed CORS origin is echoed',
);

const rejectedOrigin = await app.request(
  'http://worker.test/api/livekit/session',
  {
    method: 'OPTIONS',
    headers: { Origin: 'https://not-allowed.example' },
  },
  bindings,
);
assert(rejectedOrigin.status === 403, 'unknown CORS origin is rejected');

const pagesApex = 'https://goten-meet.pages.dev';
const pagesBindings: WorkerBindings = {
  ...bindings,
  ALLOWED_ORIGINS: pagesApex,
};
const pagesPreview = await app.request(
  'http://worker.test/api/livekit/session',
  {
    method: 'OPTIONS',
    headers: { Origin: 'https://e18f60d1.goten-meet.pages.dev' },
  },
  pagesBindings,
);
assert(pagesPreview.status === 204, 'Pages deployment subdomain preflight succeeds');
assert(
  pagesPreview.headers.get('Access-Control-Allow-Origin') ===
    'https://e18f60d1.goten-meet.pages.dev',
  'Pages deployment subdomain origin is echoed',
);

const session = await app.request(
  'http://worker.test/api/livekit/session',
  {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: auth,
      Origin: frontendOrigin,
    },
    body: JSON.stringify({ participantName: 'worker-check' }),
  },
  bindings,
);
assert(session.status === 200, 'session endpoint returns 200');
assert(
  session.headers.get('Access-Control-Allow-Origin') === frontendOrigin,
  'session response includes CORS header',
);
const sessionPayload = (await session.json()) as Record<string, unknown>;
assert(sessionPayload.serverUrl === bindings.LIVEKIT_URL, 'session returns configured LiveKit URL');
assert(typeof sessionPayload.participantIdentity === 'string', 'session returns participant identity');
assert(typeof sessionPayload.presenceToken === 'string', 'session returns presence token');
assert(sessionPayload.presenceRoomName === 'goten-presence', 'session uses fixed Presence Room');

const participantIdentity = sessionPayload.participantIdentity as string;
const voice = await app.request(
  'http://worker.test/api/livekit/voice-token',
  {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: auth,
      Origin: frontendOrigin,
    },
    body: JSON.stringify({
      roomName: 'living-room',
      participantName: 'worker-check',
      participantIdentity,
    }),
  },
  bindings,
);
assert(voice.status === 200, 'voice-token endpoint returns 200');
const voicePayload = (await voice.json()) as Record<string, unknown>;
assert(voicePayload.serverUrl === bindings.LIVEKIT_URL, 'voice token returns configured LiveKit URL');
assert(typeof voicePayload.participantToken === 'string', 'voice token is present');
assert(
  voicePayload.participantIdentity === participantIdentity,
  'voice token preserves session identity',
);

const invalidRequest = await app.request(
  'http://worker.test/api/livekit/session',
  {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: auth },
    body: JSON.stringify({ participantName: '' }),
  },
  bindings,
);
assert(invalidRequest.status === 400, 'invalid request is rejected');

for (const path of ['/api/livekit/session', '/api/livekit/voice-token']) {
  for (const authorization of [undefined, 'Basic ' + btoa('test-user:wrong'), 'Basic a']) {
    const result = await app.request('http://worker.test' + path, {
      method: 'POST',
      headers: authorization ? { Authorization: authorization } : {},
    }, bindings);
    assert(result.status === 401, 'Worker rejects unauthenticated API requests');
    assert(result.headers.get('WWW-Authenticate')?.startsWith('Basic '), 'Worker challenges Basic');
    assert(result.headers.get('Cache-Control')?.includes('no-store'), 'Worker auth responses are not cached');
  }
}
const unconfigured = await app.request('http://worker.test/api/livekit/session', {
  method: 'POST', headers: { Authorization: auth },
}, { ...bindings, BASIC_AUTH_PASSWORD: undefined });
assert(unconfigured.status === 503, 'Worker fails closed without credentials');

let assetCalls = 0;
let apiCalls = 0;
const pageEnv = {
  ...pagesBindings,
  TOKEN_API: {
    fetch(request: Request) {
      apiCalls++;
      return app.request(request, undefined, pagesBindings);
    },
  },
};
const next = async () => { assetCalls++; return new Response('asset'); };
const page = (path: string, headers: HeadersInit = {}, method = 'GET', body?: string) =>
  pagesRequest({ request: new Request(pagesApex + path, { headers, method, body }), env: pageEnv, next });
for (const path of ['/', '/assets/main.js', '/api/livekit/session']) {
  const result = await page(path);
  assert(result.status === 401, 'Pages challenges unauthenticated requests on every route');
}
assert(assetCalls === 0 && apiCalls === 0, 'Denied requests never reach downstream');
const wrong = await page('/', { Authorization: 'Basic ' + btoa('test-user:wrong') });
assert(wrong.status === 401, 'Pages rejects incorrect password');
const asset = await page('/assets/main.js', { Authorization: auth });
assert(asset.status === 200 && asset.headers.get('Cache-Control')?.includes('no-store'), 'Authenticated asset is private');
const headers = { Authorization: auth, Origin: pagesApex, 'Content-Type': 'application/json' };
const proxied = await page('/api/livekit/session', headers, 'POST', JSON.stringify({ participantName: 'pages-test' }));
assert(proxied.status === 200, 'Authenticated Pages API forwards to Worker');
assert(apiCalls === 1, 'Only allowed API invoked Worker');
const crossSite = await page('/api/livekit/session', { ...headers, Origin: 'https://other.example' }, 'POST', '{}');
assert(crossSite.status === 403 && apiCalls === 1, 'Cross-origin API request blocked at Pages');
const unknownApi = await page('/api/other', headers, 'POST', '{}');
assert(unknownApi.status === 404 && apiCalls === 1, 'Unknown API not forwarded');
const missingPageSecrets = await pagesRequest({ request: new Request(pagesApex, { headers }), env: {}, next });
assert(missingPageSecrets.status === 503, 'Pages fails closed without credentials');
const missingBinding = await pagesRequest({
  request: new Request(pagesApex + '/api/livekit/session', { headers, method: 'POST', body: '{}' }),
  env: pagesBindings, next,
});
assert(missingBinding.status === 503, 'Pages fails closed without service binding');
console.log('check-worker: ok');
