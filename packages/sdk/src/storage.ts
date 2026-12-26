import type { GameId, PlayStats, PlaySummary } from './contract'

/** localStorage, or memory when the browser refuses it, as private windows and full disks do. */
const memory = new Map<string, string>()

export function read(key: string): string | null {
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

export function readJson(key: string): unknown {
  try {
    return JSON.parse(read(key) ?? 'null')
  } catch {
    return null
  }
}

/** What this browser remembers about its last sync. The save itself stays in the game's own key, in the game's own format. */
export interface SyncNote {
  /** Whose cloud save `etag` names. */
  userId: string | null
  /** The copy both sides last agreed on. */
  etag: string | null
  /** A conflicting cloud save the player chose to leave for later. */
  deferred: string | null
  savedAt: number | null
  schemaVersion: number
}

const noteKey = (saveKey: string) => `kslop.sync.${saveKey}`
const playKey = (gameId: GameId) => `kslop.play.${gameId}`

export const readNote = (saveKey: string) => readJson(noteKey(saveKey)) as SyncNote | null
export const writeNote = (saveKey: string, note: SyncNote) => write(noteKey(saveKey), JSON.stringify(note))

/** The last session on this browser, signed in or not. */
export const readLocalPlay = (gameId: GameId) => readJson(playKey(gameId)) as PlayStats | null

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
