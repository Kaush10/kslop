import { type GameId, type GameRecord, keyStorage, type PlayStats, type PlaySummary, readLocalPlay, type SaveInfo } from 'kslop'
import { type CloudSave, etagOf } from 'kslop/contract'
import { readJson, readNote, write } from 'kslop/storage'
import type { Account } from './account'
import { type Game, GAMES, WIRT_RECORDS } from './catalog'

/** This browser's own copy of a save. The games share this site's origin, so the storefront can read them. */
export interface DeviceSave {
  text: string
  bytes: number
  progress: PlaySummary | null
  /** The account it belongs to, which may not be the one signed in. Null for a guest's. */
  owner: string | null
}

const encoder = new TextEncoder()
export const bytesOf = (text: string) => encoder.encode(text).length

/** The key the SDK files its notes about a game's save under. */
export const noteName = (game: Game) => [game.saveKey].flat()[0]!

export function readDeviceSave(game: Game): DeviceSave | null {
  try {
    const save: unknown = typeof game.saveKey === 'string' ? JSON.parse(localStorage.getItem(game.saveKey) ?? 'null') : keyStorage(game.saveKey).read()
    if (typeof save !== 'object' || save === null) return null
    const text = JSON.stringify(save)
    return {
      text,
      bytes: bytesOf(text),
      progress: game.progress(save as Record<string, unknown>),
      owner: readNote(noteName(game))?.userId ?? null,
    }
  } catch {
    return null
  }
}

function wirtRecords(save: Record<string, unknown>) {
  const records: Record<string, unknown> = {}
  for (const key of WIRT_RECORDS) {
    const values = save[key]
    if (values && typeof values === 'object' && Object.keys(values).length) {
      records[key] = Object.fromEntries(Object.entries(values).sort(([a], [b]) => Number(a) - Number(b)))
    }
  }
  if (typeof save.legacyTrack === 'number' && save.legacyTrack > 1) records.legacyTrack = save.legacyTrack
  return Object.keys(records).length ? JSON.stringify(records) : null
}

/** A NIGHTLINE 90 ghost stays on its device. On its own it can be larger than the cloud takes. */
export const withoutGhost = (save: unknown) => JSON.stringify(save, (key, value) => (key === 'replay' ? undefined : value))

/** What the game itself would upload from this device, as the same text, or null when there is no progress to send. */
export function cloudText(game: Game, { text }: DeviceSave): string | null {
  if (!game.isSetting) return text
  const save = JSON.parse(text) as Record<string, unknown>
  if (game.id === 'wirt-dash') return wirtRecords(save)
  return withoutGhost(Object.fromEntries(Object.entries(save).filter(([field]) => !game.isSetting!(field))))
}

export async function verifySave(record: GameRecord) {
  const { gameId, save } = record
  const game = GAMES.find((game) => game.id === gameId)
  if (!save || !game) return record
  const device = readDeviceSave(game)
  if (!device) return record
  const text = cloudText(game, device)
  if (text === null || bytesOf(text) !== save.bytes) return record
  const etag = await etagOf(save.schemaVersion, text).catch(() => null)
  return etag === save.etag ? { ...record, verifiedText: device.text, verifiedCloudText: text } : record
}

/** Everything the storefront says about where a player stands in one game. */
export interface Standing {
  device: DeviceSave | null
  cloud: SaveInfo | null
  /** Compact JSON already verified to hash to `cloud.etag`, when this device holds the same copy. */
  verifiedCloudText?: string | undefined
  lastPlayedAt: number | null
  progress: PlaySummary | null
  /** The light, and the words beside it. */
  light: 'on' | 'warn' | 'off'
  status: string
}

export type Standings = Record<GameId, Standing>

export const allStandings = (account: Account) => Object.fromEntries(GAMES.map((game) => [game.id, standing(game, account)])) as Standings

export function standing(game: Game, account: Account): Standing {
  const record = account.games[game.id]
  const device = readDeviceSave(game)
  const cloud = record?.save ?? null
  const local = readLocalPlay(game.id)
  const launched = readLaunch(game.id)
  const lastPlayedAt = Math.max(record?.stats?.lastPlayedAt ?? 0, local?.lastPlayedAt ?? 0, launched) || null
  const progress = cloud && (!device || isBehind(game, account, cloud)) ? cloudProgress(game, cloud, record!.stats ?? local) : (device?.progress ?? null)
  const [light, status] = describe(account, device, cloud, record?.verifiedText)
  const verifiedCloudText = device && device.text === record?.verifiedText ? record.verifiedCloudText : undefined
  return { device, cloud, verifiedCloudText, lastPlayedAt, progress, light, status }
}

/** Whether the save here is someone else's, or one the cloud has moved on from. */
function isBehind(game: Game, { user }: Account, cloud: SaveInfo): boolean {
  const note = readNote(noteName(game))
  if (note?.userId && note.userId !== user!.id) return true
  // An import has no etag. It is what the player chose last, so it is not behind.
  return !!note?.etag && note.etag !== cloud.etag
}

const cloudKey = (id: GameId) => `kslop.cloud.${id}`

/** The API lists saves without their contents, so the storefront notes how far each one it reads had got. */
export function noteCloud(id: GameId, { etag, payload }: CloudSave): void {
  const progress = GAMES.find((game) => game.id === id)!.progress(payload as Record<string, unknown>)
  write(cloudKey(id), JSON.stringify({ etag, progress }))
}

/** A cloud save never read here most likely comes from the last session, which this browser can know of before the API does. */
function cloudProgress({ id }: Game, { etag }: SaveInfo, stats: PlayStats | null): PlaySummary | null {
  const noted = readJson(cloudKey(id)) as unknown as { etag: string; progress: PlaySummary | null } | null
  return noted?.etag === etag ? noted.progress : (stats?.summary ?? null)
}

function describe(account: Account, device: DeviceSave | null, cloud: SaveInfo | null, verifiedText?: string): [Standing['light'], string] {
  if (cloud) {
    const label = device && device.text === verifiedText ? 'Synced' : 'In cloud'
    return ['on', `${label} ${ago(cloud.updatedAt)}`]
  }
  if (device) return account.status === 'signed-in' ? ['warn', 'Only on this device'] : ['off', 'Saved on this device']
  return ['off', 'No save yet']
}

const launchKey = (id: GameId) => `kslop.launched.${id}`

/** The storefront's own note of the last launch, for games that do not report their sessions yet. */
export function noteLaunch(id: GameId): void {
  try {
    localStorage.setItem(launchKey(id), String(Date.now()))
  } catch {
    // Without storage there is nothing to remember.
  }
}

function readLaunch(id: GameId): number {
  try {
    return Number(localStorage.getItem(launchKey(id)))
  } catch {
    return 0
  }
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

export function ago(time: number, now = Date.now()): string {
  const minutes = Math.round((time - now) / 60_000)
  if (minutes > -1) return 'just now'
  if (minutes > -60) return relative.format(minutes, 'minute')
  if (minutes > -60 * 24) return relative.format(Math.round(minutes / 60), 'hour')
  if (minutes > -60 * 24 * 30) return relative.format(Math.round(minutes / 60 / 24), 'day')
  return new Date(time).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })
}

export const size = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : `${Math.round(bytes / 102.4) / 10} KB`)
