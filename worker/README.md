# kslop API

A Cloudflare Worker with a D1 database. The SDK defaults to `kslop-api.kaushrajesh.com`. The API and games share a site so the browser can send the API’s host-only session cookie.

## Endpoints

| Request | Answer |
| --- | --- |
| `GET /auth/google/start?return_to=` | Sends the browser to Google, and back to `return_to` when done |
| `GET /auth/google/callback` | Where Google returns to |
| `GET /auth/session` | `{ authenticated: false }` or `{ authenticated: true, user: { id, name, email, avatarUrl } }` |
| `GET /auth/session?include=saves` | The same, with `games` as in `GET /api/saves` when signed in |
| `POST /auth/logout` | Ends this browser’s session and returns `200` with `{ "authenticated": false }` |
| `DELETE /api/account` | Requires `X-Kslop-User`. Erases the account and returns `204` with the session cookie expired |
| `GET /api/saves` | `{ games: [{ gameId, save, stats }] }` for games with a save or stats. Each can be null. Save contents are omitted, but `save.progress` is a `{ label, progress? }` read from them, or null when there is none |
| `GET /api/saves/:gameId` | The save, or `204` when there is none |
| `PUT /api/saves/:gameId` | Body `{ schemaVersion, payload }`, up to 256 KiB. Returns `{ schemaVersion, updatedAt, etag, bytes }` |
| `DELETE /api/saves/:gameId` | `204`. Removes only this cloud save. Play stats and local copies remain |
| `POST /api/stats/:gameId` | Body `{ summary?: { label, progress? } }` up to 1 KiB. Returns `{ lastPlayedAt, sessions, summary }` |

To replace a save, send its `etag` as `If-Match`. If the stored save is a different one, or `If-Match` is missing, the answer is `409` with `{ error: "conflict", server }` and nothing changes. Sending the same save again is safe.

## Sessions and deletion

Send requests with credentials. Writes require an `Origin` in `ALLOWED_ORIGINS`. An unlisted origin or a missing origin on a write returns `403`. Sign-in only accepts a `return_to` on an allowed origin.

All `/api/` requests require a live session. The SDK and storefront send the session’s user ID as `X-Kslop-User` on saves, stats and logout. A mismatch returns `401` so a stale tab cannot act on another player’s account. Account deletion also returns `401` if the header is missing.

Account deletion removes the user, all sessions, cloud saves, play stats and the account’s write counter in one D1 transaction. Old sessions can no longer access the API. The Google account, browser saves, local play history and sync notes remain. Signing in again creates a new account. The SDK asks before importing a local save owned by the previous account.

Google sign-in stores the subject ID, email, display name and optional avatar URL. The session response uses the internal user ID. The Worker stores no Google tokens. OAuth states expire after ten minutes and sessions after 30 days. Each sign-in start clears up to 16 expired states and each successful sign-in clears up to 16 expired sessions. An hourly trigger also clears up to 16 expired rows each from OAuth states, sessions and rate limits, even without traffic.

## Rate limits

The Worker allows five Google sign-in starts per IP address per ten minutes. Each account can make 30 writes per minute (save uploads, slot or account deletions and stats) across all games and sessions. Reads do not count.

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
