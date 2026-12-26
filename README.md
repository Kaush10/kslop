# kslop

The home of the games on [kaushrajesh.com](https://kaushrajesh.com): a storefront, one account across all of them, and saves that follow a player between devices.

| Folder | What it is |
| --- | --- |
| `web/` | The storefront, served at `/kslop/` by GitHub Pages |
| `worker/` | The API: Google sign-in, saves and play stats, on Cloudflare Workers and D1 |
| `packages/sdk/` | `kslop`, the one file a game loads to sign in and sync |
| `e2e/` | Playwright tests of all three together |

`packages/sdk/src/contract.ts` holds what the API and its clients agree on. All three import it.

## Run it

```sh
npm install
cp worker/.dev.vars.example worker/.dev.vars
npm run dev -w worker   # API on localhost:8787, with a local database
npm run dev -w web      # storefront on localhost:5173/kslop/, in a second terminal
```

To look at the storefront the way a guest sees it, with no API and no network:

```sh
npm run preview         # builds it, then serves localhost:4173/kslop/
```

The example settings turn on **Use a test account**, so Google is not needed for local work. A deployed Worker refuses it even if the setting leaks in.

## Check it

```sh
npm run typecheck
npm test
npm run build
npx playwright install chromium webkit   # once
npm run e2e                              # starts its own API and storefront
```

The browser tests run in Chromium and WebKit at desktop, iPad and iPhone sizes, with sound off. They leave a screenshot of every screen in `test-results/screens/`.

To put it live, follow [`DEPLOY.md`](DEPLOY.md).

## Add a game

1. Add its id to `GAME_IDS` in `packages/sdk/src/contract.ts`. It has to match the game's path on kaushrajesh.com.
2. Describe it in `web/src/pages.ts` and `web/src/catalog.ts`. The compiler points out anything missing.
3. Add its art to `web/public/art/` under the names the other games use, and its logo to `web/src/logos/`.
4. Load the SDK in the game, following [`packages/sdk/README.md`](packages/sdk/README.md).
