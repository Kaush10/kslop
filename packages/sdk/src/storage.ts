import type { GameId, Json, PlayStats, PlaySummary } from './contract'

/** localStorage, or memory when the browser refuses it, as private windows and full disks do. */
const memory = new Map<string, string>()

function read(key: string): string | null {
  if (memory.has(key)) return memory.get(key)!
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
    memory.delete(key)
  } catch {
    memory.set(key, value)
  }
}

function remove(key: string): void {
  memory.delete(key)
  try {
    localStorage.removeItem(key)
  } catch {
    // Refused storage holds nothing to remove.
  }
}

export function readJson(key: string): Json {
  try {
    return JSON.parse(read(key) ?? 'null') as Json
  } catch {
    return null
  }
}

/** This device's copy of what goes in the cloud. */
export interface SaveStorage<Save> {
  /** Null while there is nothing worth keeping, so that a cloud save can take its place without asking. */
  read(): Save | null
  write(save: Save): void
}

/** For a save kept under several keys. In the cloud it is one object, with a field for each key in use. */
export const keyStorage = (keys: string[]): SaveStorage<Record<string, Json>> => ({
  read() {
    const used = keys.map((key) => [key, readJson(key)] as const).filter(([, value]) => value !== null)
    return used.length ? Object.fromEntries(used) : null
  },
  write(save) {
    for (const key of keys) {
      if (key in save) write(key, JSON.stringify(save[key]))
      else remove(key)
    }
  },
})

/** What this browser remembers about its last sync. The save itself stays in the game's own key, in the game's own format. */
export interface SyncNote {
  /** The account this local save belongs to, retained across sign-out. Null for an unclaimed guest save. */
  userId: string | null
  /** The copy both sides last agreed on. */
  etag: string | null
  /** The last copy this device uploaded, whether or not it heard that it arrived. */
  sent: string | null
  /** Deferred cloud etag, scoped to the destination account for an import. */
  deferred: string | null
  savedAt: number | null
  schemaVersion: number
}

export const noteKey = (saveKey: string) => `kslop.sync.${saveKey}`
const playKey = (gameId: GameId) => `kslop.play.${gameId}`

export const readNote = (saveKey: string) => readJson(noteKey(saveKey)) as unknown as SyncNote | null
export const writeNote = (saveKey: string, note: SyncNote) => write(noteKey(saveKey), JSON.stringify(note))

/** The last session on this browser, signed in or not. */
export const readLocalPlay = (gameId: GameId) => readJson(playKey(gameId)) as unknown as PlayStats | null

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
