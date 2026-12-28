import { type GameId, type ListedSave, MAX_SAVE_BYTES, type PlayStats, type PlaySummary } from 'kslop/contract'
import { isRecord } from 'kslop/progress'
import { noteKey, parseLocalPlayRaw, parseNoteRaw, playKey, readRaw, type SyncNote } from 'kslop/storage'
import type { Account } from './account'
import { type Game, GAMES } from './catalog'

/** This browser's own copy of a save. The games share this site's origin, so the storefront can read them. */
export interface DeviceSave {
  save: Record<string, unknown>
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

/** Wirt Dash syncs these in this order, each a table by track. */
export const WIRT_RECORDS = ['best', 'trials', 'tapes', 'scores', 'splits', 'sections'] as const

export function wirtRecords(save: Record<string, unknown>) {
  const records: Record<string, unknown> = {}
  // The track numbers are integer keys, so JSON already writes them in order.
  for (const key of WIRT_RECORDS) {
    const table = save[key]
    if (table && typeof table === 'object' && Object.keys(table).length) records[key] = table
  }
  if (typeof save.legacyTrack === 'number' && save.legacyTrack > 1) records.legacyTrack = save.legacyTrack
  return Object.keys(records).length ? records : null
}

type StoredSave = DeviceSave & { note: SyncNote | null; settingsOnly: boolean }
const deviceCache = new Map<GameId, { raws: (string | null)[]; noteRaw: string | null; device: StoredSave | null }>()
const playCache = new Map<GameId, { raw: string | null; value: PlayStats | null }>()

function readCachedPlay(id: GameId) {
  const raw = readRaw(playKey(id))
  const hit = playCache.get(id)
  if (hit?.raw === raw) return hit.value
  const value = parseLocalPlayRaw(raw)
  playCache.set(id, { raw, value })
  return value
}

/** Milliseconds in a sync note, listing or backup must fit a JavaScript Date. */
export const savedTime = (time: unknown) =>
  typeof time === 'number' && Number.isInteger(time) && time > 0 && time <= 8.64e15 ? time : null

export function readDeviceSave(game: Game): StoredSave | null {
  try {
    const key = game.saveKey
    const noteRaw = readRaw(noteKey(noteName(game)))
    const cached = deviceCache.get(game.id)
    const raws = typeof key === 'string' ? [localStorage.getItem(key)] : key.map(readRaw)
    if (cached?.noteRaw === noteRaw && raws.every((raw, i) => raw === cached.raws[i])) return cached.device
    let record: Record<string, unknown> | null = null
    if (typeof key === 'string') {
      const parsed: unknown = raws[0] && JSON.parse(raws[0])
      if (isRecord(parsed)) record = parsed
    } else {
      for (const [i, raw] of raws.entries()) {
        if (raw === null) continue
        try {
          const parsed: unknown = JSON.parse(raw)
          if (parsed !== null) (record ??= {})[key[i]!] = parsed
        } catch {}
      }
    }
    let device: StoredSave | null = null
    if (record) {
      const text = JSON.stringify(record)
      const note = parseNoteRaw(noteRaw, game.schemaVersion)
      device = {
        save: record,
        text,
        note,
        settingsOnly: game.id === 'wirt-dash' && !wirtRecords(record),
        progress: game.progress(record),
        owner: note?.userId ?? null,
        bytes: bytesOf(text),
        savedAt: savedTime(note?.savedAt),
        schemaVersion: note?.schemaVersion ?? game.schemaVersion,
      }
    }
    deviceCache.set(game.id, { raws, noteRaw, device })
    return device
  } catch {
    return null
  }
}

type Cloud = Omit<ListedSave, 'updatedAt'> & { updatedAt: number | null }

/** Everything the storefront says about where a player stands in one game. */
export interface Standing {
  device: DeviceSave | null
  cloud: Cloud | null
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
  /** Where the save is, in two words. */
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
  const listed = record?.save
  const cloud = listed && !savedTime(listed.updatedAt) ? { ...listed, updatedAt: null } : listed ?? null
  const local = readCachedPlay(game.id)
  const launched = savedTime(Number(readRaw(launchKey(game.id))))
  const lastPlayedAt = Math.max(savedTime(record?.stats?.lastPlayedAt) ?? 0, savedTime(local?.lastPlayedAt) ?? 0, launched ?? 0) || null
  const checked = device === record?.checked?.device ? record?.checked : undefined
  const synced = checked?.copies === 'synced'
  const copies = checked?.copies
  // Keep local settings for restore, but they have no progress to upload or to show ahead of the cloud.
  const progress = cloud && copies !== 'device' && (!device || device.settingsOnly || isBehind(device, account, cloud))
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
    light: device?.settingsOnly && !cloud ? 'off' : light,
    status: cloud
      ? `${synced ? 'Synced' : 'In cloud'}${cloud.updatedAt ? ' ' + ago(cloud.updatedAt) : ''}`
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
function isBehind({ note }: StoredSave, { user }: Account, cloud: Cloud): boolean {
  if (note?.userId && note.userId !== user!.id) return true
  // An import has no etag. It is what the player chose last, so it is not behind.
  return !!note?.etag && note.etag !== cloud.etag
}

/** An API that does not say yet leaves the last session's summary as the best guess. */
const cloudProgress = ({ progress }: Cloud, stats: PlayStats | null) => (progress === undefined ? (stats?.summary ?? null) : progress)

const COPIES: Record<Copies, [Standing['light'], string]> = {
  synced: ['on', 'Synced'],
  device: ['warn', 'Local newer'],
  cloud: ['warn', 'Cloud newer'],
  apart: ['warn', 'Copies differ'],
}

function freshness({ status }: Account, device: DeviceSave | null, cloud: Cloud | null, copies?: Copies): [Standing['light'], string] {
  if (status === 'loading') return ['off', 'Checking']
  if (cloud) return copies ? COPIES[copies] : ['on', 'In cloud']
  if (!device) return ['off', 'No save yet']
  // Signed out or offline, a save that has an owner may well be in their cloud too.
  if (status === 'offline' || (status === 'guest' && device.owner)) return ['off', 'On this device']
  return [status === 'guest' ? 'off' : 'warn', 'Local only']
}

const launchKey = (id: GameId) => `kslop.launched.${id}`

/** The storefront's own note of the last launch, for games that do not report their sessions yet. */
export function noteLaunch(id: GameId): void {
  try {
    localStorage.setItem(launchKey(id), String(Date.now()))
  } catch {}
}

export const standingKeys = new Set(GAMES.flatMap((game) => [game.saveKey, noteKey(noteName(game)), playKey(game.id), launchKey(game.id)].flat()))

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

/** Spaced-out JSON is several times the size of the save in it. Anything past this is not worth reading. */
export const MAX_FILE_BYTES = 16 * MAX_SAVE_BYTES

const encoder = new TextEncoder()
const NON_ASCII = /[^\x00-\x7f]/
export const bytesOf = (text: string) => (NON_ASCII.test(text) ? encoder.encode(text).length : text.length)

export const size = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : `${Math.round(bytes / 102.4) / 10} KB`)
