# kslop SDK

Sign-in and cloud saves for a game on kaushrajesh.com. One file, no dependencies, under 6 KB gzipped.

The game keeps saving to `localStorage` as it always has. For a signed-in player the SDK also carries that save between devices. A guest, or a player with no connection, notices nothing.

## Use it

Run `npm run build -w kslop` and copy `packages/sdk/dist/kslop.js` into the game, with the `.d.ts` files beside it if the game is in TypeScript.

```ts
import { createKslopClient } from './kslop.js'

const kslop = createKslopClient<Save>({
  gameId: 'wirt-dash',
  schemaVersion: 3, // raise it when the shape of the save changes
  localStorageKey: 'night-shift.set.3', // where the game already keeps its save
  describeSave: (save) => `${Object.keys(save.best).length} of 10 tracks`,
})

const loaded = await kslop.loadSave() // null for a new player, and never more than 2.5 seconds
kslop.save(state) // whenever the game would write to localStorage
kslop.recordPlay({ label: '4 of 10 tracks', progress: 0.4 }) // once per session
kslop.mountAccountBadge(document.querySelector('#corner'), { accent: '#46e4d4' })
```

## What to expect

- `save` writes to the device before it returns. Uploads follow by themselves, at most one every 5 seconds, and once more when the page is hidden.
- When only one copy has changed, the changed one wins without asking.
- When both have changed, a small panel asks which to keep. The game keeps running and nothing is replaced until the player answers.
- If a cloud save arrives after `loadSave` has finished, the page reloads to pick it up. Pass `onCloudSave` to swap it in without a reload.
- `loadSave` returns the `schemaVersion` a save was written with, for the game to migrate from. A save written by a newer version of the game is left alone.
- Signing out leaves the save on the device.
- A save over 256 KB stays on the device and the badge says so. Leave out what can be rebuilt, such as ghost replays.

Every option and method is described in `src/client.ts`.
