import { type GameId, type GameRecord, keyStorage, type ListedSave, type PlayStats, type PlaySummary, readLocalPlay } from 'kslop'
import { etagOf } from 'kslop/contract'
import { isRecord } from 'kslop/progress'
import { noteKey, readNote, readRaw } from 'kslop/storage'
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
const NON_ASCII = /[^\x00-\x7f]/
export const bytesOf = (text: string) => (NON_ASCII.test(text) ? encoder.encode(text).length : text.length)

/** The key the SDK files its notes about a game's save under. */
export const noteName = (game: Game) => [game.saveKey].flat()[0]!

const deviceCache = new Map<GameId, { raw: string | null; noteRaw: string | null; device: DeviceSave | null }>()
const cloudCache = new Map<GameId, { text: string; cloud: string | null }>()

export function readDeviceSave(game: Game): DeviceSave | null {
  try {
    const key = game.saveKey
    const raw = typeof key === 'string' ? localStorage.getItem(key) : JSON.stringify(key.map(readRaw))
    const noteRaw = readRaw(noteKey(noteName(game)))
    const cached = deviceCache.get(game.id)
    if (cached && cached.raw === raw && cached.noteRaw === noteRaw) return cached.device
    const save: unknown = typeof key === 'string' ? JSON.parse(raw ?? 'null') : keyStorage(key).read()
    const text = isRecord(save) ? JSON.stringify(save) : null
    const device = text ? { text, bytes: bytesOf(text), progress: game.progress(save as Record<string, unknown>), owner: readNote(noteName(game))?.userId ?? null } : null
    deviceCache.set(game.id, { raw, noteRaw, device })
    return device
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
export function withoutGhost(save: Record<string, unknown>) {
  if (!isRecord(save.best) || !('replay' in save.best)) return JSON.stringify(save)
  const { replay: _, ...best } = save.best
  return JSON.stringify({ ...save, best })
}

/** What the game itself would upload from this device, as the same text, or null when there is no progress to send. */
export function cloudText(game: Game, { text }: DeviceSave): string | null {
  if (!game.isSetting) return text
  const cached = cloudCache.get(game.id)
  if (cached?.text === text) return cached.cloud
  const save = JSON.parse(text) as Record<string, unknown>
  const cloud =
    game.id === 'wirt-dash'
      ? wirtRecords(save)
      : withoutGhost(Object.fromEntries(Object.entries(save).filter(([field]) => !game.isSetting!(field))))
  cloudCache.set(game.id, { text, cloud })
  return cloud
}

/** Which copy has moved on since the two last agreed. When both have, or they never did, they are `apart`. */
type Copies = 'synced' | 'device' | 'cloud' | 'apart'

/** How the save on this device compared with the cloud's, for as long as its text stays the same. */
export interface Checked {
  text: string
  cloudText: string
  copies: Copies
}

/** Tells the copies apart by the rules the SDK syncs by, from the note it left here and what the API lists. */
export async function checkSave(record: GameRecord, userId: string): Promise<GameRecord & { checked?: Checked | undefined }> {
  const { gameId, save } = record
  const game = GAMES.find((game) => game.id === gameId)
  const device = save && game && readDeviceSave(game)
  const text = device && cloudText(game, device)
  if (!text) return record
  const compare = async (): Promise<Copies> => {
    if (bytesOf(text) === save.bytes && (await etagOf(save.schemaVersion, text)) === save.etag) return 'synced'
    const note = readNote(noteName(game))
    if (note?.userId !== userId) return 'apart'
    if (note.etag === save.etag) return 'device'
    if (note.etag && (await etagOf(note.schemaVersion, text)) === note.etag) return 'cloud'
    // This device's last upload arrived, but the answer never did.
    return note.sent === save.etag ? 'device' : 'apart'
  }
  const copies = await compare().catch(() => undefined)
  return { ...record, checked: copies && { text: device.text, cloudText: text, copies } }
}

/** Everything the storefront says about where a player stands in one game. */
export interface Standing {
  device: DeviceSave | null
  cloud: ListedSave | null
  /** Compact JSON already verified to hash to `cloud.etag`, when this device holds the same copy. */
  verifiedCloudText?: string | undefined
  lastPlayedAt: number | null
  progress: PlaySummary | null
  /** The light, and the words beside it. */
  light: 'on' | 'warn' | 'off'
  status: string
  /** Where the save is in two words, for the activity strip. */
  sync: string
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
  const progress = cloud && (!device || isBehind(game, account, cloud)) ? cloudProgress(cloud, record!.stats ?? local) : (device?.progress ?? null)
  const checked = device?.text === record?.checked?.text ? record?.checked : undefined
  const synced = checked?.copies === 'synced'
  const [light, sync] = freshness(account, device, cloud, checked?.copies)
  return {
    device,
    cloud,
    verifiedCloudText: synced ? checked.cloudText : undefined,
    lastPlayedAt,
    progress,
    light,
    status: describe(account, device, cloud, synced),
    sync,
  }
}

/** Whether the save here is someone else's, or one the cloud has moved on from. */
function isBehind(game: Game, { user }: Account, cloud: ListedSave): boolean {
  const note = readNote(noteName(game))
  if (note?.userId && note.userId !== user!.id) return true
  // An import has no etag. It is what the player chose last, so it is not behind.
  return !!note?.etag && note.etag !== cloud.etag
}

/** An API that does not say yet leaves the last session's summary as the best guess. */
const cloudProgress = ({ progress }: ListedSave, stats: PlayStats | null) => (progress === undefined ? (stats?.summary ?? null) : progress)

function describe(account: Account, device: DeviceSave | null, cloud: ListedSave | null, synced: boolean): string {
  if (cloud) return `${synced ? 'Synced' : 'In cloud'} ${ago(cloud.updatedAt)}`
  if (device) return account.status === 'signed-in' ? 'Only on this device' : 'Saved on this device'
  return 'No save yet'
}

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
    const time = Number(localStorage.getItem(launchKey(id)))
    return Number.isSafeInteger(time) ? time : 0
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
