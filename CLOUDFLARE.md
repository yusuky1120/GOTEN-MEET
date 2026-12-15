# Cloudflare deployment with HTTP Basic authentication

```text
Browser -- HTTPS / Basic auth --> Cloudflare Pages + Functions
             same-origin /api/livekit/* |
                                       | TOKEN_API service binding
                                       v
                                  Hono Worker -- signed JWT --> LiveKit Cloud
```

Both Pages and the token Worker check the shared Basic credentials. Missing
credentials fail closed (503), missing/wrong credentials return 401. Protected
responses use no-store. Static asset requests pass through the root middleware
via public/_routes.json. The local Vite + Node server remains unchanged.

## 1. Configure production Secrets

In Workers & Pages, set the following **encrypted Secrets** on the
`goten-meet-token-api` Worker and `goten-meet` Pages project (Production):

- BASIC_AUTH_USERNAME
- BASIC_AUTH_PASSWORD

Use the same values in both runtimes. Set Preview secrets too if needed; otherwise
preview requests fail closed. Never use VITE_ variables, tracked .env files,
wrangler vars, or shell command arguments for passwords. The Worker also needs
the existing LIVEKIT_URL (wss:// for production), LIVEKIT_API_KEY,
LIVEKIT_API_SECRET and ALLOWED_ORIGINS. Keep the Pages origin allowed.

For the Worker, enter secrets interactively from server/:
```sh
npx wrangler@4 secret put BASIC_AUTH_USERNAME
npx wrangler@4 secret put BASIC_AUTH_PASSWORD
```

For Pages, use Settings > Variables and Secrets (encrypted), or from the root:
```sh
npx wrangler@4 pages secret put BASIC_AUTH_USERNAME --project-name=goten-meet
npx wrangler@4 pages secret put BASIC_AUTH_PASSWORD --project-name=goten-meet
```

Use a strong, unique shared password; rotate it if disclosed. Basic auth is
not per-user identity or room authorization.

## 2. Add the Pages service binding

Pages project > Settings > Bindings > Add > Service binding:
- Variable name: TOKEN_API
- Service: goten-meet-token-api

Configure Production (and Preview if used). Set Pages Functions usage-limit
behavior to **fail closed**, not fail open, so auth cannot be skipped when the
Functions quota is exhausted. Keep Pages on HTTPS.

## 3. Deploy

Run checks first:
```sh
npm ci
npm run check
npm run build:pages
cd server
npm ci
npm run typecheck
npm run worker:test
npm run worker:check
npm run worker:deploy
cd ..
npx wrangler@4 pages deploy dist --project-name=goten-meet --branch=main
```

The Worker config disables workers.dev and Worker preview URLs; the service
binding remains usable. Audit/remove any legacy custom/public Worker routes
that are not needed. There may be a brief interruption between deployments.
Deploy with Wrangler from the repository root so it bundles functions/;
dashboard drag-and-drop is not a Functions deployment. For a Git-integrated
Pages build, use npm run build:pages and output dist. The old
VITE_TOKEN_API_BASE_URL is no longer used and should be removed from settings.

## 4. Verify

- Open the production Pages URL in a fresh private window: a native Basic login
  prompt must appear. Wrong password must not display the app.
- Check /, a static asset, and both token API endpoints without credentials:
  all must return 401; valid credentials should allow the usual flows.
- With valid credentials, join, chat, switch Voice Rooms, and mute/unmute.
- Confirm the old public Worker URL and any unused public routes cannot mint
  tokens without credentials. No test should use real secrets in command history.
- Review existing Pages deployment URLs/aliases and delete or restrict old
  unprotected deployments (including any GitHub Pages deployment). They are
  not retroactively protected by a new Pages deployment.
- Confirm Pages Functions fail closed and add rate limiting where available.
  Existing issued LiveKit tokens/connections are not revoked by Basic auth.

## Local development

`npm run dev:app` + `livekit-server --dev` remains the original local workflow.
For Pages/Worker emulation use root and server .dev.vars copied from their
examples (matching local-only credentials), run the Worker with
`npm run worker:dev` inside server/, then from the root run
`npm run build:pages` and
`npx wrangler@4 pages dev dist --service TOKEN_API=goten-meet-token-api`.
Include the local Pages dev origin in the Worker's ALLOWED_ORIGINS.
Never put production Secrets in the local examples.
