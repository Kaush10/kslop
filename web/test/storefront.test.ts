import type { GameId } from 'kslop'
import { etagOf } from 'kslop/contract'
import { describe, expect, it, vi } from 'vitest'
import { GAMES } from '../src/catalog'
import { distance } from '../src/focus'
import { ago, size, standing, verifySave } from '../src/standing'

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
    expect(progress('wirt-dash', { best: { 'after-hours': 41.2, freefall: 58 } })).toEqual({ label: '2 of 10 tracks', progress: 0.2 })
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
    const status = (checked: Awaited<ReturnType<typeof verifySave>>) =>
      standing(game, { status: 'signed-in', user: null, games: { cyberworlds: checked } }).status
    expect(status(await verifySave(record))).toBe('In cloud just now')
    local = text
    const match = await verifySave(record)
    expect(status(match)).toBe('Synced just now')
    local = '{"level":2}'
    expect(status(match)).toBe('In cloud just now')
    expect(status(await verifySave(record))).toBe('In cloud just now')
  } finally {
    vi.unstubAllGlobals()
  }
})
