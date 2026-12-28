import { type GameId, MAX_SAVE_BYTES, parseJson, type PlaySummary, type User } from 'kslop/contract'
import { FUHDEV_KEYS, isRecord, isRideSlot, isRoute } from 'kslop/progress'
import { noteKey, readNote, type SyncNote, writeDevice, writeNote } from 'kslop/storage'
import { currentUser, refresh } from './account'
import type { Game } from './catalog'
import { cloudText, hasSettings, isSetting, WIRT_RECORDS, withoutGhost } from './check'
import { fetchSave, putSave } from './cloud'
import { MAX_FILE_BYTES } from './export'
import { bytesOf, type DeviceSave, noteName, parsedDeviceSave, readDeviceSave, size, type Standing, type Standings } from './standing'

export type Fields = Record<string, unknown>

/** A save read from a file, not yet on this device. */
export interface Backup {
  game: Game
  save: Fields
  text?: string
  bytes: number
  progress: PlaySummary | null
  /** Only in a file from Export all saves, and not in the first of those. */
  savedAt?: number
}

export const tooLarge = (what = 'file') => `This ${what} is too large. A save can be up to ${size(MAX_SAVE_BYTES)}.`
export const NOT_JSON = 'This file could not be read as JSON. Choose one made with'

/** What the file says, or undefined when it is not JSON. */
export const parse = async (file: File): Promise<unknown> => {
  try {
    return parseJson(await file.arrayBuffer())
  } catch {
    return undefined
  }
}

/** The entries of a file from Export all saves. No game keeps a save in this shape. */
export const bundled = (json: unknown) => (isRecord(json) && isRecord(json.saves) ? json.saves : null)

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
      isRideSlot(slot) &&
      found.length > 0 &&
      found.every(([key, ride]) => FUHDEV_KEYS.includes(key) && isRecord(ride) && isRoute(ride.route))
    )
  },
  'wirt-dash'(save) {
    let any = false
    for (let i = 0; i < WIRT_RECORDS.length; i++) {
      const name = WIRT_RECORDS[i]!
      if (!(name in save)) continue
      const table = save[name]
      if (!isRecord(table)) return false
      for (const track of Object.keys(table)) {
        if (!/^(?:[1-9]|10)$/.test(track)) return false
      }
      any = true
    }
    return any || typeof save.legacyTrack === 'number'
  },
}

/** The save ready to import, what is wrong with it, or null when it is not this game's. */
export function check(game: Game, save: unknown): Backup | string | null {
  if (!isRecord(save) || !ACCEPTS[game.id](save)) return null
  const text = JSON.stringify(save)
  const bytes = bytesOf(text)
  const shared =
    bytes > MAX_SAVE_BYTES && game.id === 'nightline-90' && isRecord(save.best) && 'replay' in save.best ? bytesOf(withoutGhost(save)) : bytes
  if (bytes > MAX_FILE_BYTES || shared > MAX_SAVE_BYTES) return tooLarge(`${game.name} save`)
  return { game, save, text, bytes, progress: game.progress(save) }
}

/** The same for a game's entry in a file from Export all saves. */
export function checkEntry(game: Game, entry: unknown): Backup | string | null {
  const { source, savedAt, save } = isRecord(entry) ? entry : {}
  const read = check(game, source === 'cloud' || source === 'device' ? save : null)
  return read && typeof read !== 'string' && typeof savedAt === 'number' ? { ...read, savedAt } : read
}

/** This game's save in a file made by Export JSON or Export all saves, or what to tell the player is wrong with it. */
export async function readBackup(game: Game, file: File): Promise<(Backup & { bundled: boolean }) | string> {
  if (file.size > MAX_FILE_BYTES) return tooLarge()
  const json = await parse(file)
  if (json === undefined) return `${NOT_JSON} Export JSON.`
  const saves = bundled(json)
  if (saves && !(game.id in saves)) return `There is no ${game.name} save in this file. Import bundle, at the top of this page, takes the saves it has.`
  const read = saves ? checkEntry(game, saves[game.id]) : check(game, json)
  if (!read) return `This is not a ${game.name} save. Choose a file exported from this game.`
  return typeof read === 'string' ? read : { ...read, bundled: !!saves }
}

/** Puts a save over the one here. Settings that the new one does not carry stay, and so does the ghost of the same best run. */
function onto(game: Game, save: Fields, device: DeviceSave | null): Fields {
  if (!device || !hasSettings(game.id)) return save
  const here = parsedDeviceSave(device) ?? (JSON.parse(device.text) as Fields)
  let settings: Fields | undefined
  for (const field in here) {
    if (Object.hasOwn(here, field) && isSetting(game.id, field)) (settings ??= Object.create(null) as Fields)[field] = here[field]
  }
  const [ours, theirs] = [here.best, save.best] as ({ score?: number; replay?: unknown } | null | undefined)[]
  const keepReplay =
    game.id === 'nightline-90' && !!ours?.replay && !!theirs && !theirs.replay && typeof ours.score === 'number' && ours.score === theirs.score
  if (!settings && !keepReplay) return save
  const next: Fields = settings ? { ...settings, ...save } : { ...save }
  if (keepReplay) next.best = { ...theirs, replay: ours!.replay }
  return next
}

/** What to keep under each key for a save and whose it is. Null clears the key. */
function valuesOf(game: Game, save: Fields, note: SyncNote, serialized?: string): [key: string, value: string | null][] {
  const saved: [string, string | null][] =
    typeof game.saveKey === 'string'
      ? [[game.saveKey, serialized ?? JSON.stringify(save)]]
      : game.saveKey.map((key) => [key, key in save ? JSON.stringify(save[key]) : null])
  return [...saved, [noteKey(noteName(game)), JSON.stringify(note)]]
}

export function unchanged(game: Game, shown: DeviceSave | null) {
  // The cached snapshot lasts only while both the raw save and the SDK sync note are unchanged.
  return readDeviceSave(game) === shown
}

/*
 * Each of these replaces only the copies the player was shown. They resolve false, having replaced nothing, when one has
 * changed since. Either way the page then reads everything again.
 */

/** With no etag to go by, a game that finds a different save in the cloud asks which to keep. */
export async function importBackups(backups: Backup[], user: User | null, standings: Standings): Promise<boolean> {
  try {
    if (!currentUser(user) || !backups.every(({ game }) => unchanged(game, standings[game.id].device))) return false
    writeDevice(
      backups.flatMap(({ game, save, text }) => {
        const next = onto(game, save, standings[game.id].device)
        return valuesOf(
          game,
          next,
          {
            // Signed out, a save stays with whoever this device was keeping one for.
            userId: user?.id ?? readNote(noteName(game))?.userId ?? null,
            etag: null,
            sent: null,
            deferred: null,
            savedAt: Date.now(),
            schemaVersion: game.schemaVersion,
          },
          next === save ? text : undefined,
        )
      }),
    )
    return true
  } finally {
    if (currentUser(user)) await refresh()
  }
}

export async function restoreCloud(game: Game, user: User, { cloud, device }: Standing, signal?: AbortSignal): Promise<boolean> {
  try {
    if (!currentUser(user)) return false
    const save = await fetchSave(game.id)
    if (signal?.aborted || !currentUser(user) || save?.etag !== cloud!.etag || !unchanged(game, device)) return false
    if (!isRecord(save.payload) || !ACCEPTS[game.id](save.payload)) throw new Error('Invalid cloud save')
    writeDevice(
      valuesOf(game, onto(game, save.payload, device), {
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
    if (currentUser(user)) await refresh()
  }
}

/** What an upload sends, or null when the save is over the cloud's limit. */
export function uploadBody(game: Game, device: DeviceSave): string | null {
  const payload = cloudText(game, device)
  if (payload === null) return null
  const body = `{"schemaVersion":${device.schemaVersion},"payload":${payload}}`
  return bytesOf(body) > MAX_SAVE_BYTES ? null : body
}

export async function uploadDevice(game: Game, user: User, body: string, { cloud, device }: Standing): Promise<boolean> {
  try {
    if (!currentUser(user) || !unchanged(game, device)) return false
    const saved = await putSave(game.id, user.id, body, cloud?.etag)
    if (!saved) return false
    const note = readNote(noteName(game))
    // Another tab may have handed this device to someone else meanwhile.
    if (currentUser(user) && unchanged(game, device)) {
      const { schemaVersion } = saved
      writeNote(noteName(game), { savedAt: null, ...note, schemaVersion, userId: user.id, etag: saved.etag, sent: null, deferred: null })
    }
    return true
  } finally {
    if (currentUser(user)) await refresh()
  }
}
