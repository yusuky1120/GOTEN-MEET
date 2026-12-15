/** Shared HTTP Basic authentication for Pages and the token Worker. */
export type BasicAuthBindings = {
  BASIC_AUTH_USERNAME?: string;
  BASIC_AUTH_PASSWORD?: string;
};

const encoder = new TextEncoder();

function privateResponse(message: string, status: number, challenge = false): Response {
  const headers = new Headers({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  if (challenge) headers.set('WWW-Authenticate', 'Basic realm="GOTEN MEET", charset="UTF-8"');
  return new Response(message, { status, headers });
}

/** Null means authorized. Missing configuration must never grant access. */
export async function requireBasicAuth(
  request: Request,
  env: BasicAuthBindings,
): Promise<Response | null> {
  const username = env.BASIC_AUTH_USERNAME;
  const password = env.BASIC_AUTH_PASSWORD;
  if (!username || !password || username.includes(':')) {
    return privateResponse('Authentication is not configured', 503);
  }

  const authorization = request.headers.get('Authorization') ?? '';
  const match = /^Basic +([A-Za-z0-9+/]+={0,2})$/i.exec(authorization);
  if (!match || match[1].length > 4096) {
    return privateResponse('Authentication required', 401, true);
  }

  // Compare fixed-size digests without early exit; credentials are never logged.
  const expected = encoder.encode(username + ':' + password);
  let supplied: Uint8Array<ArrayBuffer>;
  try {
    supplied = Uint8Array.from(atob(match[1]), (character) => character.charCodeAt(0));
  } catch {
    return privateResponse('Authentication required', 401, true);
  }
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', expected),
    crypto.subtle.digest('SHA-256', supplied),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0 ? null : privateResponse('Authentication required', 401, true);
}

export function noStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
