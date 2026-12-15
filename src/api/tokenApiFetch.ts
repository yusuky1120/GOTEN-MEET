import { setLocalParticipantIdentity } from '../game/seatOccupancy';

const SESSION_PATH = '/api/livekit/session';

function isSessionRequest(input: RequestInfo | URL): boolean {
  try {
    const raw = input instanceof Request ? input.url : input.toString();
    const url = new URL(raw, window.location.origin);
    return url.origin === window.location.origin && url.pathname === SESSION_PATH;
  } catch {
    return false;
  }
}

async function captureSessionIdentity(response: Response): Promise<void> {
  if (!response.ok) return;
  try {
    const payload = (await response.clone().json()) as unknown;
    if (payload === null || typeof payload !== 'object') return;
    const identity = (payload as Record<string, unknown>).participantIdentity;
    if (typeof identity === 'string') setLocalParticipantIdentity(identity);
  } catch {
    // The normal connection flow owns response validation and error display.
  }
}

/** Keep API calls same-origin: Pages Functions in production, Vite proxy locally.
 * The browser supplies its cached HTTP Basic credentials on same-origin fetches.
 */
export function installTokenApiFetch(): void {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await originalFetch(input, init);
    if (isSessionRequest(input)) await captureSessionIdentity(response);
    return response;
  };
}
