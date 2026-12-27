import { MAX_SAVE_BYTES, type PlaySummary, type User } from 'kslop/contract'
import { noteKey, readNote, type SyncNote, writeNote } from 'kslop/storage'
import { fetchSave, putSave, refresh } from './account'
import type { Game } from './catalog'
import { bytesOf, cloudText, type DeviceSave, noteName, readDeviceSave, size, type Standing, withoutGhost } from './standing'

type Fields = Record<string, unknown>

/** A save read from a file, not yet on this device. */
export interface Backup {
  name: string
  save: Fields
  bytes: number
  progress: PlaySummary | null
}

/** Spaced-out JSON is several times the size of the save in it. Anything past this is not worth reading. */
const MAX_FILE_BYTES = 16 * MAX_SAVE_BYTES
const TOO_LARGE = `This file is too large. A save can be up to ${size(MAX_SAVE_BYTES)}.`

/** The save in a file made by Export JSON, or what to tell the player is wrong with it. */
export async function readBackup(game: Game, file: File): Promise<Backup | string> {
  if (file.size > MAX_FILE_BYTES) return TOO_LARGE
  let save: unknown
  try {
    save = JSON.parse(await file.text())
  } catch {
    return 'This file could not be read as JSON. Choose one made with Export JSON.'
  }
  if (typeof save !== 'object' || save === null || Array.isArray(save) || !game.accepts(save as Fields)) {
    return `This is not a ${game.name} save. Choose a file exported from this game.`
  }
  if (bytesOf(withoutGhost(save)) > MAX_SAVE_BYTES) return TOO_LARGE
  return { name: file.name, save: save as Fields, bytes: bytesOf(JSON.stringify(save)), progress: game.progress(save as Fields) }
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

/** Writes the save and whose it is together or not at all, so a full disk cannot leave one without the other. */
function writeDevice(game: Game, save: Fields, note: SyncNote): void {
  const values = new Map<string, string | null>()
  if (typeof game.saveKey === 'string') values.set(game.saveKey, JSON.stringify(save))
  else for (const key of game.saveKey) values.set(key, key in save ? JSON.stringify(save[key]) : null)
  values.set(noteKey(noteName(game)), JSON.stringify(note))

  const before = [...values.keys()].map((key) => [key, localStorage.getItem(key)] as const)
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
export async function importBackup(game: Game, user: User | null, { save }: Backup, { device }: Standing): Promise<boolean> {
  try {
    if (!unchanged(game, device)) return false
    writeDevice(game, onto(game, save, device), {
      // Signed out, a save stays with whoever this device was keeping one for.
      userId: user?.id ?? readNote(noteName(game))?.userId ?? null,
      etag: null,
      sent: null,
      deferred: null,
      savedAt: Date.now(),
      schemaVersion: game.schemaVersion,
    })
    return true
  } finally {
    await refresh()
  }
}

export async function restoreCloud(game: Game, user: User, { cloud, device }: Standing): Promise<boolean> {
  try {
    const save = await fetchSave(game.id, cloud!.etag)
    if (save.etag !== cloud!.etag || !unchanged(game, device)) return false
    writeDevice(game, onto(game, save.payload as Fields, device), {
      userId: user.id,
      etag: save.etag,
      sent: null,
      deferred: null,
      savedAt: save.updatedAt,
      schemaVersion: save.schemaVersion,
    })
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
