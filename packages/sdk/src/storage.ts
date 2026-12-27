import type { GameId, Json, PlayStats, PlaySummary } from './contract'

/** localStorage, or memory when the browser refuses it, as private windows and full disks do. */
const memory = new Map<string, string | null>()

export function readRaw(key: string): string | null {
  const held = memory.get(key)
  if (held !== undefined) return held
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

/** Roll back just the writes that succeeded, in reverse order so each previous state fits the quota. */
export function writeDevice(values: [string, string | null][]): void {
  const put = (key: string, value: string | null) => value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value)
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
    writeOrRemember(keys.map((key) => [key, key in save ? JSON.stringify(save[key]) : null]))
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

export function readNote(saveKey: string, version = 1): SyncNote | null {
  const raw = readRaw(noteKey(saveKey))
  if (raw === null) return null
  let note: Partial<SyncNote> = {}
  try {
    note = JSON.parse(raw) ?? {}
  } catch {
    // Lost ownership information must not turn another player's save into an unclaimed guest save.
  }
  const { userId, schemaVersion, savedAt, etag, sent, deferred } = note
  const valid = typeof schemaVersion === 'number' && Number.isSafeInteger(schemaVersion) && schemaVersion >= 0
  return {
    userId: userId === null || (typeof userId === 'string' && userId) ? userId : 'unknown',
    schemaVersion: valid ? schemaVersion : version,
    savedAt: typeof savedAt === 'number' ? savedAt : null,
    etag: valid && typeof etag === 'string' && /^[\w-]{43}$/.test(etag) ? etag : null,
    sent: valid && typeof sent === 'string' ? sent : null,
    deferred: typeof deferred === 'string' ? deferred : null,
  }
}

export function writeNote(saveKey: string, note: SyncNote) {
  const text = JSON.stringify(note)
  // Never mark the old on-disk save as synced to an in-memory replacement.
  if (memory.has(saveKey)) memory.set(noteKey(saveKey), text)
  else write(noteKey(saveKey), text)
}

/** The last session on this browser, signed in or not. */
export function readLocalPlay(gameId: GameId): PlayStats | null {
  const play = readJson(playKey(gameId)) as unknown as PlayStats | null
  if (!play || !Number.isSafeInteger(play.sessions) || play.sessions < 1 || !Number.isSafeInteger(play.lastPlayedAt)) return null
  if (play.summary && typeof play.summary.label !== 'string') return null
  return play
}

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
