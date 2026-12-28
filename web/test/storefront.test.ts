import type { GameId } from 'kslop'
import { etagOf } from 'kslop/contract'
import { describe, expect, it, vi } from 'vitest'
import { GAMES } from '../src/catalog'
import { cloudText } from '../src/check'
import { checkSave } from '../src/check-save'
import { changes } from '../src/Diff'
import { frameAfter } from '../src/Lightbox'
import { distance } from '../src/nav'
import { noteKey } from 'kslop/storage'
import { ago, readDeviceSave, size, standing } from '../src/standing'

const progress = (id: GameId, save: Record<string, unknown>) => GAMES.find((game) => game.id === id)!.progress(save)

describe('progress read from each game’s own save', () => {
  it('adds up NIGHTLINE 90 career stars', () => {
    expect(progress('nightline-90', { money: 900, career: { stars: { 'hub-0': 3, 'hub-1': 1, 'loop-0': 2 } } })).toEqual({
      label: '6 of 48 stars',
      progress: 0.125,
    })
  })

  it('counts the worlds woken in Cyberworlds', () => {
    expect(progress('cyberworlds', { zenith: { awakened: true }, forge: { awakened: false }, conduit: { awakened: true } })).toEqual({
      label: '2 of 7 worlds',
      progress: 2 / 7,
    })
  })

  it('names the bus line reached in Fuh You Dev Tycoon', () => {
    const rides = { 'fuhdev.ride.v1': { route: 4 }, 'fuhdev.ride.v1.2': { route: 7 } }
    expect(progress('fuhdev', rides)).toEqual({ label: 'Line 5 of 10', progress: 0.4 })
    expect(progress('fuhdev', { ...rides, 'fuhdev.slot': 1 })).toEqual({ label: 'Line 8 of 10', progress: 0.7 })
    expect(progress('fuhdev', { ...rides, 'fuhdev.slot': 2 })).toBeNull()
  })

  it('counts the tracks finished in Wirt Dash', () => {
    expect(progress('wirt-dash', { best: { 1: 41.2 }, scores: { 1: 25, 2: 0 } })).toEqual({ label: '2 of 10 tracks', progress: 0.2 })
  })

  it('says nothing about a save that has only just begun, or has a shape it does not know', () => {
    expect(progress('nightline-90', { money: 0 })).toBeNull()
    expect(progress('wirt-dash', { best: null })).toBeNull()
  })
})

describe('arrow keys', () => {
  const box = (left: number, top: number, width = 100, height = 50) => ({ left, top, right: left + width, bottom: top + height })

  it('prefer the control straight ahead to a nearer one off to the side', () => {
    const from = box(0, 0)
    expect(distance(from, box(0, 90), 'ArrowDown')!).toBeLessThan(distance(from, box(140, 60), 'ArrowDown')!)
  })

  it('never go backwards, and stay in their row when moving sideways', () => {
    expect(distance(box(200, 0), box(0, 0), 'ArrowRight')).toBeNull()
    expect(distance(box(0, 0), box(200, 80), 'ArrowRight')).toBeNull()
    expect(distance(box(0, 0), box(200, 20), 'ArrowRight')).toBe(100)
  })
})

it('steps through screenshots, round both ends, and leaves other keys alone', () => {
  const from = (at: number) => Object.fromEntries(['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].map((key) => [key, frameAfter(key, at, 4)]))
  expect(from(0)).toEqual({ ArrowLeft: 3, ArrowRight: 1, PageUp: 3, PageDown: 1, Home: 0, End: 3 })
  expect(from(3)).toEqual({ ArrowLeft: 2, ArrowRight: 0, PageUp: 2, PageDown: 0, Home: 0, End: 3 })
  expect(frameAfter('ArrowDown', 1, 4)).toBeUndefined()
  expect(frameAfter('Enter', 1, 4)).toBeUndefined()
})

it('words times and sizes for people', () => {
  const now = Date.UTC(2026, 11, 25, 12)
  const minute = 60_000
  expect(ago(now - 20_000, now)).toBe('just now')
  expect(ago(now - 5 * minute, now)).toBe('5 minutes ago')
  expect(ago(now - 3 * 60 * minute, now)).toBe('3 hours ago')
  expect(ago(now - 24 * 60 * minute, now)).toBe('yesterday')
  expect(ago(now - 90 * 24 * 60 * minute, now)).toBe('Sep 26, 2026')
  expect(size(900)).toBe('900 bytes')
  expect(size(1536)).toBe('1.5 KB')
  expect(size(256 * 1024)).toBe('256 KB')
})

it('only says synced while the device save matches the cloud hash', async () => {
  const game = GAMES.find(({ id }) => id === 'cyberworlds')!
  const text = '{"level":1}'
  const save = { schemaVersion: 2, bytes: text.length, updatedAt: Date.now(), etag: await etagOf(2, text) }
  let local: string | null = null
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === game.saveKey ? local : null })
  try {
    const record = { gameId: game.id, save, stats: null }
    const status = (checked: Awaited<ReturnType<typeof checkSave>>) =>
      standing(game, { status: 'signed-in', user: null, games: { cyberworlds: checked } }).status
    expect(status(await checkSave(record, 'me'))).toBe('In cloud just now')
    local = text
    const match = await checkSave(record, 'me')
    expect(status(match)).toBe('Synced just now')
    local = '{"level":2}'
    expect(status(match)).toBe('In cloud just now')
    expect(status(await checkSave(record, 'me'))).toBe('In cloud just now')
  } finally {
    vi.unstubAllGlobals()
  }
})

describe('what each game shares with the cloud', () => {
  const uploads = (id: GameId, save: Record<string, unknown>) => {
    const text = JSON.stringify(save)
    return cloudText(GAMES.find((game) => game.id === id)!, { text, progress: null, owner: null, bytes: text.length, savedAt: null, schemaVersion: 1 })
  }

  it('leaves NIGHTLINE 90 settings and the ghost of the best run behind', () => {
    const save = { version: 2, quality: null, native4K: false, camera: 'close', car: 'gt90', volume: 0.8, music: 0.6, metric: false, autoGas: false, track: null, best: { score: 9, replay: { path: [1] } }, career: { credits: 5 } }
    expect(uploads('nightline-90', save)).toBe('{"version":2,"car":"gt90","best":{"score":9},"career":{"credits":5}}')
  })

  it('preserves a literal __proto__ field when removing device settings', () => {
    expect(uploads('nightline-90', JSON.parse('{"__proto__":1,"music":false}'))).toBe('{"__proto__":1}')
  })

  it('sends only Wirt Dash records, in the order the game does, and nothing before there are any', () => {
    expect(uploads('wirt-dash', { music: 7, scores: { 2: 5, 1: 3 }, best: { 1: 41 }, trials: {}, legacyTrack: 4 })).toBe(
      '{"best":{"1":41},"scores":{"1":3,"2":5},"legacyTrack":4}',
    )
    expect(uploads('wirt-dash', { music: 7, best: {}, trials: {} })).toBeNull()
  })

  it('sends every Fuh You Dev Tycoon ride as it is', () => {
    expect(uploads('fuhdev', { 'fuhdev.ride.v1': { route: 1 }, 'fuhdev.slot': 0 })).toBe('{"fuhdev.ride.v1":{"route":1},"fuhdev.slot":0}')
  })

  it('invalidates cached device reads when save content, ownership note, or multi-key slots change', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    })
    try {
      const nl = GAMES.find((game) => game.id === 'nightline-90')!
      store.set('nightline90', JSON.stringify({ version: 2, quality: 1, career: { stars: { 'hub-0': 2 } } }))
      const first = readDeviceSave(nl)!
      expect(first.progress).toEqual({ label: '2 of 48 stars', progress: 2 / 48 })
      expect(first.owner).toBeNull()
      // With no note to go by, the version is the one the game writes today.
      expect(first).toMatchObject({ bytes: 56, savedAt: null, schemaVersion: 2 })
      expect(readDeviceSave(nl)).toBe(first)

      store.set(noteKey('nightline90'), JSON.stringify({ userId: 'alice', schemaVersion: 1, savedAt: 1_700_000_000_000 }))
      const owned = readDeviceSave(nl)!
      expect(owned.owner).toBe('alice')
      expect(owned).toMatchObject({ bytes: 56, savedAt: 1_700_000_000_000, schemaVersion: 1 })
      expect(cloudText(nl, owned)).toBe('{"version":2,"career":{"stars":{"hub-0":2}}}')

      store.set('nightline90', JSON.stringify({ version: 2, quality: 1, career: { stars: { 'hub-0': 4 } } }))
      const updated = readDeviceSave(nl)!
      expect(updated.progress).toEqual({ label: '4 of 48 stars', progress: 4 / 48 })
      expect(cloudText(nl, updated)).toBe('{"version":2,"career":{"stars":{"hub-0":4}}}')

      // A note that lost its version, on a save with a letter that takes two bytes.
      store.set(noteKey('nightline90'), JSON.stringify({ userId: 'alice' }))
      store.set('nightline90', '{"car":"é"}')
      expect(readDeviceSave(nl)).toMatchObject({ bytes: 12, savedAt: null, schemaVersion: 2 })

      const fuh = GAMES.find((game) => game.id === 'fuhdev')!
      store.set('fuhdev.ride.v1', JSON.stringify({ route: 2 }))
      expect(readDeviceSave(fuh)?.progress).toEqual({ label: 'Line 3 of 10', progress: 0.2 })
      store.set('fuhdev.ride.v1.2', JSON.stringify({ route: 6 }))
      store.set('fuhdev.slot', '1')
      expect(readDeviceSave(fuh)?.progress).toEqual({ label: 'Line 7 of 10', progress: 0.6 })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('which copy of a save is newer', () => {
  const game = GAMES.find(({ id }) => id === 'cyberworlds')!
  const [older, here, there] = ['{"level":1}', '{"level":2}', '{"level":3}'] as const
  const tag = (text: string) => etagOf(1, text)

  /** Where the game stands, given the text here, the text in the cloud and what the SDK last noted. */
  async function stand(local: string | null, remote: string | null, note: object | null) {
    const stored: Record<string, string | null> = { 'cyberworlds.journey': local, [noteKey('cyberworlds.journey')]: note && JSON.stringify({ schemaVersion: 1, ...note }) }
    vi.stubGlobal('localStorage', { getItem: (key: string) => stored[key] ?? null })
    try {
      const save = remote === null ? null : { schemaVersion: 1, bytes: remote.length, updatedAt: 1_800_000_000_000, etag: await tag(remote) }
      const record = await checkSave({ gameId: game.id, save, stats: null }, 'me')
      return standing(game, { status: 'signed-in', user: { id: 'me', name: '', email: '', avatarUrl: null }, games: { cyberworlds: record } })
    } finally {
      vi.unstubAllGlobals()
    }
  }
  /** The two words the strip shows. */
  const words = async (...given: Parameters<typeof stand>) => (await stand(...given)).sync

  it('is the copy whose size, version and time are shown', async () => {
    const note = { userId: 'me', etag: await tag(older), schemaVersion: 4, savedAt: 1_700_000_000_000 }
    const cloud = { bytes: 11, schemaVersion: 1, savedAt: 1_800_000_000_000 }
    const longer = '{"level":10}'
    const device = { bytes: 12, schemaVersion: 4, savedAt: 1_700_000_000_000 }
    expect(await stand(older, older, { ...note, schemaVersion: 1 })).toMatchObject({ sync: 'Synced', latest: cloud })
    expect(await stand(longer, older, note)).toMatchObject({ sync: 'Local newer', latest: device })
    expect(await stand(older, there, { ...note, schemaVersion: 1 })).toMatchObject({ sync: 'Cloud newer', latest: cloud })
    expect(await stand(null, there, null)).toMatchObject({ sync: 'In cloud', latest: cloud })
    expect(await stand(longer, null, note)).toMatchObject({ sync: 'Local only', latest: device })
    expect(await stand(longer, null, null)).toMatchObject({ sync: 'Local only', latest: { bytes: 12, schemaVersion: 1, savedAt: null } })
    expect(await stand(null, null, null)).toMatchObject({ sync: 'No save yet', latest: null })
  })

  it('is the one that changed since the two last agreed', async () => {
    const note = { userId: 'me', etag: await tag(older) }
    expect(await words(older, older, note)).toBe('Synced')
    expect(await words(here, older, note)).toBe('Local newer')
    expect(await words(older, there, note)).toBe('Cloud newer')
    expect(await words(here, there, note)).toBe('Copies differ')
  })

  it('distinguishes the same text saved under a different schema', async () => {
    expect(await words(here, here, { userId: 'me', schemaVersion: 2, etag: await tag(here) })).toBe('Local newer')
  })

  it('knows its own upload when the answer to it was lost', async () => {
    const next = await stand('{"zenith":{"awakened":true}}', there, { userId: 'me', etag: await tag(older), sent: await tag(there) })
    expect(next.sync).toBe('Local newer')
    expect(next.progress?.label).toBe('1 of 7 worlds')
  })

  it('makes no claim about a save that never synced, or is someone else’s', async () => {
    expect(await words(here, older, null)).toBe('Copies differ')
    expect(await words(here, older, { userId: 'someone', etag: await tag(older) })).toBe('Copies differ')
  })
})

describe('what differs between two copies', () => {
  it('names each value by where it is, and which side has it', () => {
    const cloud = { money: 900, cars: ['classic'], career: { stars: { 'hub-0': 1, 'hub-1': 2 } }, best: null }
    const device = { career: { stars: { 'hub-0': 3, 'hub-1': 2 } }, cars: ['classic', 'coupe'], best: { score: 9 }, day: 4 }
    expect(changes(cloud, device)).toEqual([
      { path: ['money'], cloud: 900, device: undefined },
      { path: ['cars', '1'], cloud: undefined, device: 'coupe' },
      { path: ['career', 'stars', 'hub-0'], cloud: 1, device: 3 },
      { path: ['best'], cloud: null, device: { score: 9 } },
      { path: ['day'], cloud: undefined, device: 4 },
    ])
  })

  it('compares only fields present in the JSON, including prototype names', () => {
    expect(changes(JSON.parse('{"constructor":1,"__proto__":null}'), { toString: 2 })).toEqual([
      { path: ['constructor'], cloud: 1, device: undefined },
      { path: ['__proto__'], cloud: null, device: undefined },
      { path: ['toString'], cloud: undefined, device: 2 },
    ])
  })

  it('stops after the first difference beyond the visible rows', () => {
    expect(changes(Array(50_000).fill(0), [])).toHaveLength(201)
  })

  it('follows deeply nested save paths without overflowing the stack', () => {
    const deep = (n: number) => JSON.parse('['.repeat(4000) + n + ']'.repeat(4000))
    expect(changes(deep(1), deep(2))[0]!.path).toHaveLength(4000)
  })

  it('does not count the order of fields, but does tell a list from a table', () => {
    expect(changes({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toEqual([])
    expect(changes({ a: [] }, { a: {} })).toEqual([{ path: ['a'], cloud: [], device: {} }])
  })
})
