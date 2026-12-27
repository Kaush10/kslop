# kslop SDK

Sign-in and cloud saves for a game on kaushrajesh.com. One file, no dependencies, about 7 KB gzipped.

The game keeps saving to `localStorage` as it always has. For a signed-in player the SDK also carries that save between devices. A guest, or a player with no connection, notices nothing.

## Use it

Run `npm run build -w kslop` and copy `packages/sdk/dist/kslop.js` into the game, with the `.d.ts` files beside it if the game is in TypeScript. Wirt Dash and Fuhdev bundle their own copies. Replace older 1.1.0 bundles with 1.1.1 to pick up account checks, request timeouts and sign-out feedback.

```ts
import { createKslopClient } from './kslop.js'

// Wirt Dash keeps settings on this device and combines track records across devices.
const kslop = createKslopClient({
  gameId: 'wirt-dash',
  schemaVersion: 3,
  localStorageKey: 'night-shift.set.3',
  storage: { read: progress.records, write: progress.add },
  combines: true,
  describeSave(records) {
    const done = Array.from({ length: 10 }, (_, i) => i + 1).filter((id) => cleared(records, id)).length
    return { label: `${done} of 10 tracks`, progress: done / 10 }
  },
  onCloudSave() {}, // The game reads progress on every frame.
})

progress.onRecord(kslop.changed)
kslop.mountAccountBadge(document.querySelector('#corner'), { accent: '#46e4d4' })
```

`describeSave` is what the storefront shows, and what tells two copies apart when the player has to choose.

### A save across several keys

For Fuhdev, pass `storage` to group all three rides and the active slot. Let the game go on writing its own storage, and call `changed()` each time it has. The key then only names the SDK's own notes.

```ts
import { createKslopClient, keyStorage } from './kslop.js'

const kslop = createKslopClient({
  gameId: 'fuhdev',
  schemaVersion: 8,
  localStorageKey: 'fuhdev.ride.v1',
  storage: keyStorage(['fuhdev.ride.v1', 'fuhdev.ride.v1.2', 'fuhdev.ride.v1.3', 'fuhdev.slot']),
  onCloudSave: refreshTheScreen,
})
onSave(kslop.changed)
```

- Leave out what belongs to the device, such as picture quality, and what can be rebuilt.
- `read` has to give the same text for the same progress every time, key order included, because copies are compared as text.
- `keyStorage(['slot-1', 'slot-2'])` makes one save out of several keys.
- If `write` only ever adds, as merging best times does, set `combines: true`. The SDK combines copies automatically unless the local save belongs to another account.

### Before the API answers

Mount the badge as the game starts and do not wait for anything. The badge stays hidden until the API has answered, so a game with no API, or no connection, looks exactly as it did before. A game can wait for `loadSave()` first. It returns the local copy or null after at most 2.5 seconds while sync continues.

## What to expect

- `save` writes to the device before it returns. Uploads follow by themselves, at most one every 5 seconds, and once more when the page is hidden or closed.
- A session is recorded when the page is hidden after the game has saved. Coming back to the page checks for a newer cloud save.
- When only one copy has changed, the changed one wins without asking.
- When both have changed, a small panel asks which to keep. The game keeps running and nothing is replaced until the player answers.
- If a cloud save arrives after `loadSave` has finished, the page reloads to pick it up. Pass `onCloudSave` to swap it in without a reload.
- `loadSave` returns the `schemaVersion` a save was written with, for the game to migrate from. A save written by a newer version of the game is left alone.
- Signing out leaves the save on the device. If another player signs in, the SDK asks before importing that save, even into an empty account. **Keep separate** leaves it on the device and pauses uploads.
- Requests abort after 10 seconds, including a stalled response body. `signOut()` returns false if logout fails. The badge offers a retry.
- A save over 256 KB stays on the device and the badge says so.

Every option and method is described in `src/client.ts`.
