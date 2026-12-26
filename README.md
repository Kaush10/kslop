# kslop

I built [kslop](https://kaushrajesh.com/kslop/) to carry game saves between devices on kaushrajesh.com. If you make different progress in Nightline 90 on two devices, you choose which save to keep.

![Demo save choice with 17 of 48 stars in the cloud and 14 of 48 on this device.](https://raw.githubusercontent.com/Kaush10/kaush10.github.io/ce09fdcc06dd3a8b48f70cbee33963fb510976a2/src/content/projects/kslop/conflict.webp)

## When both saves changed

Guests save in the browser. If the cloud save differs from both the version a game last saw and the incoming copy, the server returns HTTP 409 with its save. In the Nightline 90 demo above, the player picks which save to keep. Games can opt in to combining best times automatically, while importing another player's save asks first. The stars above are demo data.

## Run it

Use Node 22.19 or newer. After installation, the guest preview runs without an API or network connection:

```sh
npm install
npm run preview
```

To run the local API and storefront together, copy the example config and start each workspace in its own terminal:

```sh
cp worker/.dev.vars.example worker/.dev.vars
```

Terminal 1 (API on `localhost:8787` with a local database):

```sh
npm run dev -w worker
```

Terminal 2 (storefront on `localhost:5173/kslop/`):

```sh
npm run dev -w web
```

The example settings enable **Use a test account** so Google sign-in is not needed locally. A deployed Worker refuses that option even if the setting leaks in.

## Check and deploy

```sh
npm run typecheck
npm test
npm run build
npx playwright install chromium webkit
npm run e2e
```

See [DEPLOY.md](DEPLOY.md) for deployment and [packages/sdk/README.md](packages/sdk/README.md) to connect a game.
