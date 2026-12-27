import { type GameId, MAX_SAVE_BYTES, type PlaySummary, type User } from 'kslop/contract'
import { FUHDEV_KEYS, isRecord } from 'kslop/progress'
import { noteKey, readNote, type SyncNote, writeNote } from 'kslop/storage'
import { fetchSave, putSave, refresh } from './account'
import { type Game, WIRT_RECORDS } from './catalog'
import { bytesOf, cloudText, type DeviceSave, noteName, readDeviceSave, size, type Standing, type Standings, withoutGhost } from './standing'

export type Fields = Record<string, unknown>

/** A save read from a file, not yet on this device. */
export interface Backup {
  game: Game
  save: Fields
  bytes: number
  progress: PlaySummary | null
}

/** Spaced-out JSON is several times the size of the save in it. Anything past this is not worth reading. */
export const MAX_FILE_BYTES = 16 * MAX_SAVE_BYTES
export const tooLarge = (what = 'file') => `This ${what} is too large. A save can be up to ${size(MAX_SAVE_BYTES)}.`
export const NOT_JSON = 'This file could not be read as JSON. Choose one made with'

export const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What the file says, or undefined when it is not JSON. */
export const parse = async (file: File): Promise<unknown> => {
  try {
    return JSON.parse(await file.text())
  } catch {
    return undefined
  }
}

/** The entries of a file from Export all saves. No game keeps a save in this shape. */
export const bundled = (json: unknown) => (isFields(json) && isFields(json.saves) ? json.saves : null)

/** Whether what is in a file is one of this game's saves. */
const ACCEPTS: Record<GameId, (save: Fields) => boolean> = {
  'nightline-90': ({ career, best }) => isRecord(career) || (isRecord(best) && typeof best.score === 'number'),
  cyberworlds(save) {
    const worlds = Object.values(save)
    return worlds.length > 0 && worlds.every((world) => isRecord(world) && ('awakened' in world || 'act' in world))
  },
  fuhdev({ 'fuhdev.slot': slot = 0, ...rides }) {
    const found = Object.entries(rides)
    return (
      [0, 1, 2].includes(slot as number) &&
      found.length > 0 &&
      found.every(([key, ride]) => FUHDEV_KEYS.includes(key) && isRecord(ride) && typeof ride.route === 'number')
    )
  },
  'wirt-dash'(save) {
    const tables = WIRT_RECORDS.filter((name) => name in save).map((name) => save[name])
    return (
      (tables.length > 0 || typeof save.legacyTrack === 'number') &&
      tables.every((table) => isRecord(table) && Object.keys(table).every((track) => Number(track) > 0))
    )
  },
}

/** The save ready to import, what is wrong with it, or null when it is not this game's. */
export function check(game: Game, save: unknown): Backup | string | null {
  if (!isFields(save) || !ACCEPTS[game.id](save)) return null
  if (bytesOf(withoutGhost(save)) > MAX_SAVE_BYTES) return tooLarge(`${game.name} save`)
  return { game, save, bytes: bytesOf(JSON.stringify(save)), progress: game.progress(save) }
}

/** This game's save in a file made by Export JSON or Export all saves, or what to tell the player is wrong with it. */
export async function readBackup(game: Game, file: File): Promise<(Backup & { bundled: boolean }) | string> {
  if (file.size > MAX_FILE_BYTES) return tooLarge()
  const json = await parse(file)
  if (json === undefined) return `${NOT_JSON} Export JSON.`
  const saves = bundled(json)
  if (saves && !(game.id in saves)) return `There is no ${game.name} save in this file. Import bundle, at the top of this page, takes the saves it has.`
  const entry = saves?.[game.id]
  const read = check(game, isFields(entry) ? entry.save : json)
  if (!read) return `This is not a ${game.name} save. Choose a file exported from this game.`
  return typeof read === 'string' ? read : { ...read, bundled: !!saves }
}

/** Puts a save over the one here. Settings that the new one does not carry stay, and so does the ghost of the same best run. */
function onto(game: Game, save: Fields, device: DeviceSave | null): Fields {
  const here = JSON.parse(device?.text ?? '{}') as Fields
  const settings = Object.entries(here).filter(([field]) => game.isSetting?.(field))
  const next = { ...Object.fromEntries(settings), ...save }
  const [ours, theirs] = [here.best, save.best] as ({ score?: number; replay?: unknown } | null | undefined)[]
  if (ours?.replay && theirs && !theirs.replay && ours.score === theirs.score) next.best = { ...theirs, replay: ours.replay }
  return next
}

/** What to keep under each key for a save and whose it is. Null clears the key. */
function valuesOf(game: Game, save: Fields, note: SyncNote): [key: string, value: string | null][] {
  const saved: [string, string | null][] =
    typeof game.saveKey === 'string'
      ? [[game.saveKey, JSON.stringify(save)]]
      : game.saveKey.map((key) => [key, key in save ? JSON.stringify(save[key]) : null])
  return [...saved, [noteKey(noteName(game)), JSON.stringify(note)]]
}

/** Writes everything or nothing, so a full disk cannot leave one save without another, or without whose it is. */
function writeDevice(values: [key: string, value: string | null][]): void {
  const before = values.map(([key]) => [key, localStorage.getItem(key)] as const)
  const put = (key: string, value: string | null) => (value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value))
  try {
    for (const [key, value] of values) put(key, value)
  } catch (error) {
    for (const [key] of before) localStorage.removeItem(key)
    for (const [key, value] of before) put(key, value)
    throw error
  }
}

const unchanged = (game: Game, shown: DeviceSave | null) => readDeviceSave(game)?.text === shown?.text

/*
 * Each of these replaces only the copies the player was shown. They resolve false, having replaced nothing, when one has
 * changed since. Either way the page then reads everything again.
 */

/** With no etag to go by, a game that finds a different save in the cloud asks which to keep. */
export async function importBackups(backups: Backup[], user: User | null, standings: Standings): Promise<boolean> {
  try {
    if (!backups.every(({ game }) => unchanged(game, standings[game.id].device))) return false
    writeDevice(
      backups.flatMap(({ game, save }) =>
        valuesOf(game, onto(game, save, standings[game.id].device), {
          // Signed out, a save stays with whoever this device was keeping one for.
          userId: user?.id ?? readNote(noteName(game))?.userId ?? null,
          etag: null,
          sent: null,
          deferred: null,
          savedAt: Date.now(),
          schemaVersion: game.schemaVersion,
        }),
      ),
    )
    return true
  } finally {
    await refresh()
  }
}

export async function restoreCloud(game: Game, user: User, { cloud, device }: Standing): Promise<boolean> {
  try {
    const save = await fetchSave(game.id, cloud!.etag)
    if (save.etag !== cloud!.etag || !unchanged(game, device)) return false
    writeDevice(
      valuesOf(game, onto(game, save.payload as Fields, device), {
        userId: user.id,
        etag: save.etag,
        sent: null,
        deferred: null,
        savedAt: save.updatedAt,
        schemaVersion: save.schemaVersion,
      }),
    )
    return true
  } finally {
    await refresh()
  }
}

/** What an upload sends, or null when the save is over the cloud's limit. */
export function uploadBody(game: Game, device: DeviceSave): string | null {
  const schemaVersion = readNote(noteName(game))?.schemaVersion ?? game.schemaVersion
  const body = `{"schemaVersion":${schemaVersion},"payload":${cloudText(game, device)}}`
  return bytesOf(body) > MAX_SAVE_BYTES ? null : body
}

export async function uploadDevice(game: Game, user: User, body: string, { cloud, device }: Standing): Promise<boolean> {
  try {
    const saved = await putSave(game.id, user.id, body, cloud?.etag)
    if (!saved) return false
    const note = readNote(noteName(game))
    // Another tab may have handed this device to someone else meanwhile.
    if ((note?.userId ?? null) === device!.owner) {
      const { schemaVersion } = saved
      writeNote(noteName(game), { savedAt: null, ...note, schemaVersion, userId: user.id, etag: saved.etag, sent: null, deferred: null })
    }
    return true
  } finally {
    await refresh()
  }
}
