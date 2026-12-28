import type { GameId, Json, PlayStats, PlaySummary } from './contract-core'
import { memory, noteKey, parseLocalPlayRaw, parseNoteRaw, playKey, readRaw, type SaveStorage, type SyncNote } from './storage-read'

export { noteKey, parseLocalPlayRaw, parseNoteRaw, playKey, readRaw, type SaveStorage, type SyncNote }

export function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
    memory.delete(key)
  } catch {
    memory.set(key, value)
  }
}

/** Roll back just the writes that succeeded, in reverse order so each previous state fits the quota. */
export function writeDevice(values: [string, string | null][]): void {
  const put = (key: string, value: string | null) => (value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value))
  const undo: [string, string | null][] = []
  try {
    for (const [key, value] of values) {
      const old = localStorage.getItem(key)
      if (old === value) continue
      put(key, value)
      undo.push([key, old])
    }
  } catch (error) {
    for (const [key, old] of undo.reverse()) put(key, old)
    throw error
  }
  for (const [key] of values) memory.delete(key)
}

export function readJson(key: string): Json {
  try {
    return JSON.parse(readRaw(key) ?? 'null') as Json
  } catch {
    return null
  }
}

export function writeOrRemember(values: [string, string | null][]): void {
  try {
    writeDevice(values)
  } catch {
    for (const [key, value] of values) memory.set(key, value)
  }
}

/** For a save kept under several keys. In the cloud it is one object, with a field for each key in use. */
export const keyStorage = (keys: string[]): SaveStorage<Record<string, Json>> => ({
  read() {
    const used = keys.map((key) => [key, readJson(key)] as const).filter(([, value]) => value !== null)
    return used.length ? Object.fromEntries(used) : null
  },
  write(save) {
    writeOrRemember(keys.map((key) => [key, Object.hasOwn(save, key) ? JSON.stringify(save[key]) : null]))
  },
})

export const readNote = (saveKey: string, version = 1): SyncNote | null => parseNoteRaw(readRaw(noteKey(saveKey)), version)

export function writeNote(saveKey: string, note: SyncNote) {
  const text = JSON.stringify(note)
  // Never mark the old on-disk save as synced to an in-memory replacement.
  if (memory.has(saveKey)) memory.set(noteKey(saveKey), text)
  else write(noteKey(saveKey), text)
}

/** The last session on this browser, signed in or not. */
export const readLocalPlay = (gameId: GameId): PlayStats | null => parseLocalPlayRaw(readRaw(playKey(gameId)))

export function writeLocalPlay(gameId: GameId, summary: PlaySummary | null): void {
  const last = readLocalPlay(gameId)
  write(
    playKey(gameId),
    JSON.stringify({
      lastPlayedAt: Date.now(),
      sessions: (last?.sessions ?? 0) + 1,
      summary: summary ?? last?.summary ?? null,
    } satisfies PlayStats),
  )
}
