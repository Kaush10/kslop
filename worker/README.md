# kslop API

A Cloudflare Worker with a D1 database. It lives at `kslop-api.kaushrajesh.com`. It has to be a kaushrajesh.com subdomain, because browsers only send the session cookie from the games when both are on the same site.

## Endpoints

| Request | Answer |
| --- | --- |
| `GET /auth/google/start?return_to=` | Sends the browser to Google, and back to `return_to` when done |
| `GET /auth/google/callback` | Where Google returns to |
| `GET /auth/session` | `{ authenticated, user? }` |
| `POST /auth/logout` | `204` |
| `GET /api/saves` | Every save and play record the player has, without the save contents |
| `GET /api/saves/:gameId` | The save, or `204` when there is none |
| `PUT /api/saves/:gameId` | Body `{ schemaVersion, payload }`, up to 256 KB |
| `DELETE /api/saves/:gameId` | `204` |
| `POST /api/stats/:gameId` | Records a session. Body `{ summary?: { label, progress? } }` |

To replace a save, send its `etag` as `If-Match`. If the stored save is a different one, or `If-Match` is missing, the answer is `409` with `{ error: "conflict", server }` and nothing changes. Sending the save that is already stored always succeeds, so a retry is safe.

Requests from any origin outside `ALLOWED_ORIGINS` are refused, and so is a `return_to` that leads anywhere else.

## Settings

| Name | Where | What |
| --- | --- | --- |
| `API_ORIGIN` | `wrangler.toml` | The API's own address |
| `ALLOWED_ORIGINS` | `wrangler.toml` | Sites that may call it, separated by commas. Sign-in returns to the first by default |
| `SESSION_SECRET` | secret | Any long random string. Changing it signs everyone out |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | secret | From the Google OAuth client below |
| `DEV_ALLOW_MOCK_AUTH` | `.dev.vars` only | `1` turns on test accounts. Ignored unless `API_ORIGIN` is on this computer |

## Deploy

Run these in `worker/`.

1. In the [Google Cloud console](https://console.cloud.google.com/auth/clients), create an OAuth client of type **Web application** with the redirect URI `https://kslop-api.kaushrajesh.com/auth/google/callback`. Under **Audience**, publish the app so that people outside your test list can sign in. It asks only for name, email and picture.
2. Create the database, and put the id it prints into `wrangler.toml` as `database_id`:

   ```sh
   npx wrangler login
   npx wrangler d1 create kslop
   ```

3. Create the tables:

   ```sh
   npx wrangler d1 migrations apply DB --remote
   ```

4. Set the secrets. `openssl rand -base64 32` makes a good `SESSION_SECRET`.

   ```sh
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```

5. Deploy. The first deploy also creates the DNS record for the subdomain.

   ```sh
   npx wrangler deploy
   curl https://kslop-api.kaushrajesh.com/auth/session   # {"authenticated":false}
   ```
