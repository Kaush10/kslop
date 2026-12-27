import { type GameId, type GameRecord, keyStorage, type PlaySummary, readLocalPlay, type SaveInfo } from 'kslop'
import { etagOf } from 'kslop/contract'
import type { Account } from './account'
import { type Game, GAMES } from './catalog'

/** This browser's own copy of a save. The games share this site's origin, so the storefront can read them. */
export interface DeviceSave {
  text: string
  bytes: number
  progress: PlaySummary | null
}

const encoder = new TextEncoder()

export function readDeviceSave(game: Game): DeviceSave | null {
  try {
    const save: unknown = typeof game.saveKey === 'string' ? JSON.parse(localStorage.getItem(game.saveKey) ?? 'null') : keyStorage(game.saveKey).read()
    if (typeof save !== 'object' || save === null) return null
    const text = JSON.stringify(save)
    return { text, bytes: encoder.encode(text).length, progress: game.progress(save as Record<string, unknown>) }
  } catch {
    return null
  }
}

// Wirt Dash syncs records in a fixed order. Settings and ghosts belong to the device.
function wirtRecords(save: Record<string, unknown>) {
  const records: Record<string, unknown> = {}
  for (const key of ['best', 'trials', 'tapes', 'scores', 'splits', 'sections']) {
    const values = save[key]
    if (values && typeof values === 'object' && Object.keys(values).length) {
      records[key] = Object.fromEntries(Object.entries(values).sort(([a], [b]) => Number(a) - Number(b)))
    }
  }
  if (typeof save.legacyTrack === 'number' && save.legacyTrack > 1) records.legacyTrack = save.legacyTrack
  return JSON.stringify(records)
}

export async function verifySave(record: GameRecord) {
  const { gameId, save } = record
  const game = GAMES.find((game) => game.id === gameId)
  if (!save || !game) return record
  const device = readDeviceSave(game)
  if (!device) return record
  if (gameId !== 'wirt-dash' && device.bytes !== save.bytes) return record
  const text = gameId === 'wirt-dash' ? wirtRecords(JSON.parse(device.text)) : device.text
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
  const progress = record?.stats?.summary ?? local?.summary ?? device?.progress ?? null
  const [light, status] = describe(account, device, cloud, record?.verifiedText)
  const verifiedCloudText = device && device.text === record?.verifiedText ? record.verifiedCloudText : undefined
  return { device, cloud, verifiedCloudText, lastPlayedAt, progress, light, status }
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
