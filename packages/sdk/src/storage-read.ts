import type { GameId, PlayStats } from './contract-core'

/** localStorage, or memory when the browser refuses it, as private windows and full disks do. */
export const memory = new Map<string, string | null>()

export function readRaw(key: string): string | null {
  const held = memory.get(key)
  if (held !== undefined) return held
  try {
    return localStorage.getItem(key)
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
export const playKey = (gameId: GameId) => `kslop.play.${gameId}`

export function parseNoteRaw(raw: string | null, version = 1): SyncNote | null {
  if (raw === null) return null
  let note: Partial<SyncNote> = {}
  try {
    note = JSON.parse(raw) ?? {}
  } catch {
    // Lost ownership information must not turn another player's save into an unclaimed guest save.
  }
  const { userId, schemaVersion, savedAt, etag, sent, deferred } = note
  const valid = Number.isSafeInteger(schemaVersion) && (schemaVersion as number) >= 0
  return {
    userId: userId === null || (typeof userId === 'string' && userId) ? userId : 'unknown',
    schemaVersion: valid ? (schemaVersion as number) : version,
    savedAt: typeof savedAt === 'number' ? savedAt : null,
    etag: valid && typeof etag === 'string' && /^[\w-]{43}$/.test(etag) ? etag : null,
    sent: valid && typeof sent === 'string' ? sent : null,
    deferred: typeof deferred === 'string' ? deferred : null,
  }
}

export function parseLocalPlayRaw(raw: string | null): PlayStats | null {
  if (raw === null) return null
  let play: PlayStats | null = null
  try {
    play = JSON.parse(raw) as PlayStats | null
  } catch {
    return null
  }
  if (!play || !Number.isSafeInteger(play.sessions) || play.sessions < 1 || !Number.isSafeInteger(play.lastPlayedAt)) return null
  if (play.summary && typeof play.summary.label !== 'string') return null
  return play
}
