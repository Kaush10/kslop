import type { GameId, ListedSave, PlayStats, PlaySummary } from 'kslop/contract'
import { isRecord } from 'kslop/progress'
import { noteKey, parseLocalPlayRaw, parseNoteRaw, playKey, readRaw, type SyncNote } from 'kslop/storage'
import type { Account } from './account'
import { type Game, GAMES, GAMES_BY_ID } from './catalog'

/** This browser's own copy of a save. The games share this site's origin, so the storefront can read them. */
export interface DeviceSave {
  text: string
  progress: PlaySummary | null
  /** The account it belongs to, which may not be the one signed in. Null for a guest's. */
  owner: string | null
  bytes: number
  savedAt: number | null
  schemaVersion: number
}

/** Which copy has moved on since the two last agreed. When both have, or they never did, they are `apart`. */
export type Copies = 'synced' | 'device' | 'cloud' | 'apart'

/** The comparison belongs to the same local save and sync note that were checked. */
export interface Checked {
  device: DeviceSave
  cloudText: string
  copies: Copies
}

/** The key the SDK files its notes about a game's save under. */
export const noteName = (game: Game) => (typeof game.saveKey === 'string' ? game.saveKey : game.saveKey[0]!)

type Memo<T> = { raw: string | null; value: T }
const deviceCache = new Map<GameId, { raw: string | null; raws: (string | null)[] | null; noteRaw: string | null; device: DeviceSave | null }>()
const parsedDevices = new WeakMap<DeviceSave, Record<string, unknown>>()
const noteCache = new Map<GameId, Memo<SyncNote | null>>()
const playCache = new Map<GameId, Memo<PlayStats | null>>()
const launchCache = new Map<GameId, Memo<number>>()

export const parsedDeviceSave = (device: DeviceSave) => parsedDevices.get(device)

function memo<K, T>(cache: Map<K, Memo<T>>, key: K, raw: string | null, parse: (raw: string | null) => T): T {
  const hit = cache.get(key)
  if (hit && hit.raw === raw) return hit.value
  const value = parse(raw)
  cache.set(key, { raw, value })
  return value
}

// A stored integer can still fall outside the range of a JavaScript Date (±8.64e15 ms).
const localTime = (time: number) => (Math.abs(time) <= 8.64e15 ? Math.trunc(time) || 0 : 0)

export const readCachedNote = (game: Game) => memo(noteCache, game.id, readRaw(noteKey(noteName(game))), (raw) => {
  const note = parseNoteRaw(raw, game.schemaVersion)
  if (note?.savedAt) note.savedAt = localTime(note.savedAt) || null
  return note
})
const readCachedPlay = (id: GameId) => memo(playCache, id, readRaw(playKey(id)), parseLocalPlayRaw)

export function hasDeviceSave(id: GameId): boolean {
  const key = GAMES_BY_ID[id].saveKey
  return typeof key === 'string' ? readRaw(key) !== null : key.some((k) => readRaw(k) !== null)
}

export function readDeviceSave(game: Game): DeviceSave | null {
  try {
    const key = game.saveKey
    const noteRaw = readRaw(noteKey(noteName(game)))
    const cached = deviceCache.get(game.id)
    let raw: string | null = null
    let raws: (string | null)[] | null = null
    let record: Record<string, unknown> | null = null
    if (typeof key === 'string') {
      raw = localStorage.getItem(key)
      if (cached && cached.raw === raw && cached.noteRaw === noteRaw) return cached.device
      const parsed: unknown = raw === null ? null : JSON.parse(raw)
      if (isRecord(parsed)) record = parsed
    } else {
      if (cached?.raws && cached.noteRaw === noteRaw && key.every((k, i) => readRaw(k) === cached.raws![i])) return cached.device
      raws = key.map(readRaw)
      const out: Record<string, unknown> = {}
      let used = false
      for (let i = 0; i < key.length; i++) {
        if (raws[i] === null) continue
        try {
          const parsed: unknown = JSON.parse(raws[i]!)
          if (parsed !== null) {
            out[key[i]!] = parsed
            used = true
          }
        } catch {}
      }
      if (used) record = out
    }
    const text = record ? JSON.stringify(record) : null
    const note = readCachedNote(game)
    const device = text
      ? {
          text,
          progress: game.progress(record!),
          owner: note?.userId ?? null,
          bytes: bytesOf(text),
          savedAt: note?.savedAt ?? null,
          schemaVersion: note?.schemaVersion ?? game.schemaVersion,
        }
      : null
    if (device && record) parsedDevices.set(device, record)
    deviceCache.set(game.id, { raw, raws, noteRaw, device })
    return device
  } catch {
    return null
  }
}

/** Everything the storefront says about where a player stands in one game. */
export interface Standing {
  device: DeviceSave | null
  cloud: ListedSave | null
  /** Compact JSON already verified to hash to `cloud.etag`, when this device holds the same copy. */
  verifiedCloudText?: string | undefined
  /** How the two compare, once that is known. */
  copies: Copies | undefined
  lastPlayedAt: number | null
  /** Signed-in play counts on both sides, so these do not add up. */
  sessions: { cloud: number; device: number }
  progress: PlaySummary | null
  /** The light, and the words beside it. */
  light: 'on' | 'warn' | 'off'
  status: string
  /** Where the save is in two words, for the activity strip. */
  sync: string
  /** The copy those two words speak of, which is `device` itself when it is the one here. */
  latest: Pick<DeviceSave, 'bytes' | 'savedAt' | 'schemaVersion'> | null
}

export type Standings = Record<GameId, Standing>

export function allStandings(account: Account): Standings {
  const out = {} as Standings
  for (const game of GAMES) out[game.id] = standing(game, account)
  return out
}

export function standing(game: Game, account: Account): Standing {
  const record = account.games[game.id]
  const device = readDeviceSave(game)
  const cloud = record?.save ?? null
  const local = readCachedPlay(game.id)
  const lastPlayedAt = Math.max(record?.stats?.lastPlayedAt ?? 0, localTime(local?.lastPlayedAt ?? 0), readLaunch(game.id)) || null
  const checked = device === record?.checked?.device ? record?.checked : undefined
  const synced = checked?.copies === 'synced'
  const copies = checked?.copies
  const progress = cloud && copies !== 'device' && (!device || isBehind(game, account, cloud))
    ? cloudProgress(cloud, record!.stats ?? local)
    : (device?.progress ?? null)
  const [light, sync] = freshness(account, device, cloud, copies)
  return {
    device,
    cloud,
    verifiedCloudText: synced ? checked.cloudText : undefined,
    copies,
    lastPlayedAt,
    sessions: { cloud: record?.stats?.sessions ?? 0, device: local?.sessions ?? 0 },
    progress,
    light,
    status: cloud
      ? `${synced ? 'Synced' : 'In cloud'} ${ago(cloud.updatedAt)}`
      : device
        ? account.status === 'signed-in'
          ? 'Only on this device'
          : 'Saved on this device'
        : 'No save yet',
    sync,
    latest: cloud && copies !== 'device' ? { ...cloud, savedAt: cloud.updatedAt } : device,
  }
}

/** For a line with room for one status. Two copies that have moved apart say how, instead of when. */
export const inBrief = ({ light, status, sync, copies }: Standing) => ({ light, status: copies && copies !== 'synced' ? sync : status })

/** Whether the save here is someone else's, or one the cloud has moved on from. */
function isBehind(game: Game, { user }: Account, cloud: ListedSave): boolean {
  const note = readCachedNote(game)
  if (note?.userId && note.userId !== user!.id) return true
  // An import has no etag. It is what the player chose last, so it is not behind.
  return !!note?.etag && note.etag !== cloud.etag
}

/** An API that does not say yet leaves the last session's summary as the best guess. */
const cloudProgress = ({ progress }: ListedSave, stats: PlayStats | null) => (progress === undefined ? (stats?.summary ?? null) : progress)

const COPIES: Record<Copies, [Standing['light'], string]> = {
  synced: ['on', 'Synced'],
  device: ['warn', 'Local newer'],
  cloud: ['warn', 'Cloud newer'],
  apart: ['warn', 'Copies differ'],
}

function freshness({ status }: Account, device: DeviceSave | null, cloud: ListedSave | null, copies?: Copies): [Standing['light'], string] {
  if (status === 'loading') return ['off', 'Checking']
  if (cloud) return copies ? COPIES[copies] : ['on', 'In cloud']
  if (!device) return ['off', 'No save yet']
  // Signed out or offline, a save that has an owner may well be in their cloud too.
  if (status === 'offline' || (status === 'guest' && device.owner)) return ['off', 'On this device']
  return [status === 'guest' ? 'off' : 'warn', 'Local only']
}

const LAUNCH_KEYS = Object.fromEntries(GAMES.map((game) => [game.id, `kslop.launched.${game.id}`])) as Record<GameId, string>
const PLAY_KEYS = Object.fromEntries(GAMES.map((game) => [game.id, playKey(game.id)])) as Record<GameId, string>

/** The storefront's own note of the last launch, for games that do not report their sessions yet. */
export function noteLaunch(id: GameId): void {
  try {
    localStorage.setItem(LAUNCH_KEYS[id], String(Date.now()))
  } catch {}
}

export const standingKeys = new Set(GAMES.flatMap((game) => [game.saveKey, noteKey(noteName(game)), PLAY_KEYS[game.id], LAUNCH_KEYS[game.id]].flat()))

const parseLaunch = (raw: string | null): number => {
  if (raw === null) return 0
  const time = Number(raw)
  return Number.isSafeInteger(time) ? localTime(time) : 0
}

const readLaunch = (id: GameId) => memo(launchCache, id, readRaw(LAUNCH_KEYS[id]), parseLaunch)

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium' })

const unit = (n: number, name: string) => `${n} ${name}${n === 1 ? '' : 's'} ago`

export function ago(time: number, now = Date.now()): string {
  const m = Math.round((time - now) / 60_000)
  if (m > -1) return 'just now'
  if (m > -60) return unit(-m, 'minute')
  if (m > -1440) return unit(-Math.round(m / 60), 'hour')
  if (m > -43200) {
    const d = -Math.round(m / 1440)
    return d === 1 ? 'yesterday' : `${d} days ago`
  }
  return dateFormat.format(time)
}

const exactFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' })
const exactCache = new Map<number, string>()

export const exact = (time: number): string => {
  let formatted = exactCache.get(time)
  if (formatted !== undefined) return formatted
  formatted = exactFormat.format(time)
  if (exactCache.size >= 32) exactCache.clear()
  exactCache.set(time, formatted)
  return formatted
}

const encoder = new TextEncoder()
const NON_ASCII = /[^\x00-\x7f]/
export const bytesOf = (text: string) => (NON_ASCII.test(text) ? encoder.encode(text).length : text.length)

export const size = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : `${Math.round(bytes / 102.4) / 10} KB`)
