import { MAX_SAVE_BYTES, parseJson, type PlaySummary, type User } from 'kslop/contract'
import { isRecord } from 'kslop/progress'
import { noteKey, readNote, type SyncNote, writeDevice, writeNote } from 'kslop/storage'
import { currentUser, refresh } from './account'
import { type Game, GAMES } from './catalog'
import { accepts, cloudText, type Fields, onto, withoutGhost } from './check'
import { fetchSave, putSave } from './cloud'
import { MAX_FILE_BYTES } from './export'
import { bytesOf, type DeviceSave, noteName, readDeviceSave, savedTime, size, type Standing, type Standings } from './standing'

/** A save read from a file, not yet on this device. */
export interface Backup {
  game: Game
  save: Fields
  text?: string
  bytes: number
  progress: PlaySummary | null
  /** Only in a file from Export all saves, and not in the first of those. */
  savedAt?: number | null
  exportedAt?: number | null
}

const tooLarge = (what = 'file') => `This ${what} is too large. A save can be up to ${size(MAX_SAVE_BYTES)}.`
export const NOT_A_BUNDLE = 'This is not a file from Export all saves. A single game’s save goes in with Import JSON, under that game.'

/** Both pickers understand the same bundle, including older exports without a date. */
export async function readFile(file: File, single = false) {
  if (file.size > GAMES.length * MAX_FILE_BYTES) return tooLarge()
  let json: unknown
  try {
    json = parseJson(await file.arrayBuffer())
  } catch {
    if (single && file.size > MAX_FILE_BYTES) return tooLarge()
    return `This file could not be read as JSON. Choose one made with ${single ? 'Export JSON' : 'Export all saves'}.`
  }
  if (!isRecord(json) || !isRecord(json.saves)) {
    if (single && file.size > MAX_FILE_BYTES) return tooLarge()
    return { json, saves: null, exportedAt: null }
  }
  const { saves, exportedAt } = json
  if (exportedAt === undefined) return { saves, exportedAt: null }
  // Date.parse alone accepts partial dates and rolls impossible days into the next month.
  if (typeof exportedAt !== 'string') return NOT_A_BUNDLE
  const date = new Date(exportedAt)
  if (date.toJSON() !== exportedAt || date.getTime() < 0) return NOT_A_BUNDLE
  return { saves, exportedAt: date.getTime() }
}

/** The save ready to import, what is wrong with it, or null when it is not this game's. */
export function check(game: Game, save: unknown): Backup | string | null {
  if (!accepts(game, save)) return null
  const text = JSON.stringify(save)
  const bytes = bytesOf(text)
  if (bytes > MAX_SAVE_BYTES && (bytes > MAX_FILE_BYTES || game.id !== 'nightline-90' || bytesOf(withoutGhost(save, text)) > MAX_SAVE_BYTES)) {
    return tooLarge(`${game.name} save`)
  }
  return { game, save, text, bytes, progress: game.progress(save) }
}

/** The same for a game's entry in a file from Export all saves. */
export function checkEntry(game: Game, entry: unknown, exportedAt: number | null): Backup | string | null {
  const { source, savedAt, save } = isRecord(entry) ? entry : {}
  const read = check(game, source === 'cloud' || source === 'device' ? save : null)
  return read && typeof read !== 'string' ? { ...read, savedAt: savedTime(savedAt), exportedAt } : read
}

/** This game's save in a file made by Export JSON or Export all saves, or what to tell the player is wrong with it. */
export async function readBackup(game: Game, file: File): Promise<(Backup & { bundled: boolean; name: string }) | string> {
  const parsed = await readFile(file, true)
  if (typeof parsed === 'string') return parsed
  const { saves, exportedAt } = parsed
  if (saves && !(game.id in saves)) return `There is no ${game.name} save in this file. Import bundle, at the top of this page, takes the saves it has.`
  const read = saves ? checkEntry(game, saves[game.id], exportedAt) : check(game, parsed.json)
  if (!read) return `This is not a ${game.name} save. Choose a file exported from this game.`
  return typeof read === 'string' ? read : { ...read, bundled: !!saves, name: file.name }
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
    if (!accepts(game, save.payload)) throw new Error('Invalid cloud save')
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
