# kslop API

A Cloudflare Worker with a D1 database. It lives at `kslop-api.kaushrajesh.com`. It has to be a kaushrajesh.com subdomain, because browsers only send the session cookie from the games when both are on the same site.

## Endpoints

| Request | Answer |
| --- | --- |
| `GET /auth/google/start?return_to=` | Sends the browser to Google, and back to `return_to` when done |
| `GET /auth/google/callback` | Where Google returns to |
| `GET /auth/session` | `{ authenticated, user? }` |
| `POST /auth/logout` | `200` with `{ "authenticated": false }` |
| `GET /api/saves` | Every save and play record the player has, without the save contents |
| `GET /api/saves/:gameId` | The save, or `204` when there is none |
| `PUT /api/saves/:gameId` | Body `{ schemaVersion, payload }`, up to 256 KB |
| `DELETE /api/saves/:gameId` | `204` |
| `POST /api/stats/:gameId` | Records a session. Body `{ summary?: { label, progress? } }` |

To replace a save, send its `etag` as `If-Match`. If the stored save is a different one, or `If-Match` is missing, the answer is `409` with `{ error: "conflict", server }` and nothing changes. Sending the same save again is safe.

Requests from any origin outside `ALLOWED_ORIGINS` are refused, and so is a `return_to` that leads anywhere else.

The SDK sends `X-Kslop-User` on save and stats requests. If the session cookie now belongs to another account, the Worker returns `401` before reading or changing game data.

## Rate limits

The Worker allows five Google sign-in starts per IP address per ten minutes. Each account can make 30 save, delete, or stats requests per minute across all games and sessions. Reads do not count.

D1 tracks fixed windows. The Worker returns `429` with `{ "error": "rate_limited" }` and a `Retry-After` header in seconds until the window resets. Rejected requests do not increment the counter or create OAuth state.

## Settings

| Name | Where | What |
| --- | --- | --- |
| `API_ORIGIN` | `wrangler.toml` | The API's own address |
| `ALLOWED_ORIGINS` | `wrangler.toml` | Sites that may call it, separated by commas. Sign-in returns to the first by default |
| `SESSION_SECRET` | secret | Any long random string. Changing it signs everyone out |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | secret | From the Google OAuth client |
| `DEV_ALLOW_MOCK_AUTH` | `.dev.vars` only | `1` turns on test accounts. Ignored unless `API_ORIGIN` is on this computer |

To put it live, follow [`DEPLOY.md`](../DEPLOY.md).
