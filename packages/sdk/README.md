# kslop SDK

Sign-in and cloud saves for a game on kaushrajesh.com. One file, no dependencies, about 6 KB gzipped.

The game keeps saving to `localStorage` as it always has. For a signed-in player the SDK also carries that save between devices. A guest, or a player with no connection, notices nothing.

## Use it

Run `npm run build -w kslop` and copy `packages/sdk/dist/kslop.js` into the game, with the `.d.ts` files beside it if the game is in TypeScript.

```ts
import { createKslopClient } from './kslop.js'

const kslop = createKslopClient<Save>({
  gameId: 'wirt-dash',
  schemaVersion: 3, // raise it when the shape of the save changes
  localStorageKey: 'night-shift.set.3', // where the game already keeps its save
  describeSave: (save) => ({ label: `${Object.keys(save.best).length} of 10 tracks`, progress: 0.4 }),
})

const loaded = await kslop.loadSave() // null for a new player, and never more than 2.5 seconds
kslop.save(state) // whenever the game would write to localStorage
kslop.mountAccountBadge(document.querySelector('#corner'), { accent: '#46e4d4' })
```

`describeSave` is what the storefront shows, and what tells two copies apart when the player has to choose.

### A save that is not simply one key

Pass `storage` in place of relying on `localStorageKey`, let the game go on writing its own storage, and call `changed()` each time it has. The key then only names the SDK's own notes.

```ts
const kslop = createKslopClient({
  gameId: 'nightline-90',
  schemaVersion: 2,
  localStorageKey: 'nightline90',
  storage: {
    read: () => progressOf(saved), // null while there is nothing worth keeping
    write: (progress) => takeProgress(saved, progress), // a cloud save has come in
  },
  onCloudSave: refreshTheScreen,
})
kslop.changed()
```

- Leave out what belongs to the device, such as picture quality, and what can be rebuilt.
- `read` has to give the same text for the same progress every time, key order included, because copies are compared as text.
- `keyStorage(['slot-1', 'slot-2'])` makes one save out of several keys.
- If `write` only ever adds, as merging best times does, set `combines: true`. The SDK combines copies automatically unless the local save belongs to another account.

### Before the API answers

Mount the badge as the game starts and do not wait for anything. The badge stays hidden until the API has answered, so a game with no API, or no connection, looks exactly as it did before. A game that would rather start on the newest save can wait for `loadSave` first.

## What to expect

- `save` writes to the device before it returns. Uploads follow by themselves, at most one every 5 seconds, and once more when the page is hidden or closed.
- A session is recorded when the page is hidden after the game has saved. Coming back to the page checks for a newer cloud save.
- When only one copy has changed, the changed one wins without asking.
- When both have changed, a small panel asks which to keep. The game keeps running and nothing is replaced until the player answers.
- If a cloud save arrives after `loadSave` has finished, the page reloads to pick it up. Pass `onCloudSave` to swap it in without a reload.
- `loadSave` returns the `schemaVersion` a save was written with, for the game to migrate from. A save written by a newer version of the game is left alone.
- Signing out leaves the save on the device. If another player signs in, the SDK asks before importing that save, even into an empty account. **Keep separate** leaves it on the device and pauses uploads.
- Requests time out after 10 seconds. Signing out requires a successful response.
- A save over 256 KB stays on the device and the badge says so.

Every option and method is described in `src/client.ts`.
