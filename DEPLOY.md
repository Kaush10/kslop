# Put kslop live

Four parts. Each one works without the parts after it, and nothing here is live until you run it.

| | What players get |
| --- | --- |
| 1. Storefront | The library at `kaushrajesh.com/kslop/`. Everyone plays as a guest |
| 2. API | Google sign-in and cloud saves on the storefront |
| 3. Games | The account badge and cloud saves inside each game |
| 4. Links | Ways to find it |

The commands need `gh` and `wrangler` signed in to your own accounts. Run them from the top of this repository, on an up-to-date `main`.

## 1. Storefront: about a minute

- [ ] Make the repository public, turn Pages on, and deploy:

  ```sh
  gh repo edit Kaush10/kslop --visibility public --accept-visibility-change-consequences
  gh api -X POST repos/Kaush10/kslop/pages -f build_type=workflow
  gh variable set DEPLOY_PAGES --body true --repo Kaush10/kslop
  gh workflow run ci.yml --repo Kaush10/kslop
  ```

- [ ] When the run is green, open <https://kaushrajesh.com/kslop/>.

Every push to `main` that passes its checks deploys from then on. To stop that, set `DEPLOY_PAGES` to `false`.

Until part 2 is done, the Saves page says that cloud saves are out of reach. Saves on the device still show, export and delete.

## 2. API: Google and Cloudflare

- [ ] In the [Google Cloud console](https://console.cloud.google.com/auth/clients), create an OAuth client of type **Web application**. Its redirect URI is:

  ```
  https://kslop-api.kaushrajesh.com/auth/google/callback
  ```

- [ ] Under **Audience**, publish the app. Until then only the people on its test list can sign in. It asks for name, email and picture, and nothing else.
- [ ] Create the database, then put the id it prints in `worker/wrangler.toml` as `database_id`. The id is not a secret. Commit it.

  ```sh
  cd worker
  npx wrangler login
  npx wrangler d1 create kslop
  ```

- [ ] Still in `worker/`, create the tables and deploy. The first deploy also makes the DNS record, since `kaushrajesh.com` is already on Cloudflare.

  ```sh
  npx wrangler d1 migrations apply DB --remote
  npx wrangler deploy
  ```

- [ ] Set the three secrets. The first is any long random string. Changing it later signs everyone out.

  ```sh
  openssl rand -base64 32 | npx wrangler secret put SESSION_SECRET
  npx wrangler secret put GOOGLE_CLIENT_ID
  npx wrangler secret put GOOGLE_CLIENT_SECRET
  ```

- [ ] Check it. The first line should print `{"authenticated":false}`, and the second a redirect to `accounts.google.com`.

  ```sh
  curl https://kslop-api.kaushrajesh.com/auth/session
  curl -sI https://kslop-api.kaushrajesh.com/auth/google/start | grep -i location
  ```

- [ ] Sign in at <https://kaushrajesh.com/kslop/saves/>.

## 3. Games

Merge these after part 2. A game merged earlier still plays and saves exactly as it does now, with no badge, but every page load tries the API once and logs a failed request.

- [x] Fuh You Dev Tycoon, in `Kaush10/fuhdev`. Merged on December 25, 2026, so its badge appears by itself once part 2 is done.
- [x] NIGHTLINE 90, in `Kaush10/nightline-90`. Merged the same day.
- [ ] Wirt Dash, in `Kaush10/kaush10.github.io`
- [ ] Play one game signed in, open it on a second device, and find the same save there.

Cyberworlds stays locked in the storefront while it is rebuilt in Unreal Engine 5. To open it again, remove `locked` from its entry in `web/src/catalog.ts` and describe the new version there.

## 4. Links

- [ ] In `Kaush10/kaush10.github.io`, remove `draft: true` from the kslop project page.
- [ ] Publish the Patreon page. On December 25, 2026, `patreon.com/c/kaush10` answered "Not found" to anyone signed out. The Discord invite works and does not expire.
