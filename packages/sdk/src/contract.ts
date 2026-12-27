/** What the API and its clients agree on. The Worker, the SDK and the storefront all import it from here. */

export const API_BASE = 'https://kslop-api.kaushrajesh.com'

export const GAME_IDS = ['nightline-90', 'cyberworlds', 'fuhdev', 'wirt-dash'] as const
export type GameId = (typeof GAME_IDS)[number]

/** The largest request body `PUT /api/saves/:gameId` takes. */
export const MAX_SAVE_BYTES = 256 * 1024

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json }

export interface User {
  id: string
  name: string
  email: string
  avatarUrl: string | null
}

export type Session = { authenticated: false } | { authenticated: true; user: User }

export type SessionWithSaves = { authenticated: false } | { authenticated: true; user: User; games: GameRecord[] }

/** What a game says about its last session, for the storefront to show. */
export interface PlaySummary {
  /** Where the player stands, such as "3 of 7 worlds". At most 60 characters. */
  label: string
  /** How far through the game that is, from 0 to 1. */
  progress?: number
}

/** Times are milliseconds since 1970. */
export interface SaveInfo {
  schemaVersion: number
  updatedAt: number
  /** Changes with the contents. Send it back as `If-Match` to replace exactly this save. */
  etag: string
  bytes: number
}

export interface CloudSave extends SaveInfo {
  payload: Json
}

/** A save as the API lists it, without its contents. */
export interface ListedSave extends SaveInfo {
  /** How far the save itself has got. Null when that is nowhere yet. An API older than this field leaves it out. */
  progress?: PlaySummary | null
}

export interface PlayStats {
  lastPlayedAt: number
  sessions: number
  summary: PlaySummary | null
}

/** One entry of `GET /api/saves` and `GET /auth/session?include=saves`. */
export interface GameRecord {
  gameId: GameId
  save: ListedSave | null
  stats: PlayStats | null
}

export interface ConflictBody {
  error: 'conflict'
  server: CloudSave
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
// Only exponents or 309+ digit integers can overflow IEEE-754 doubles to ±Infinity in valid JSON.
const MAY_OVERFLOW = /\d[eE][+-]?\d|\d{309}/

/**
 * Names a save by its contents: base64url SHA-256 of the schema version, a newline and the compact JSON. The client can
 * work it out too, which is how it tells whether this device has changed since the last sync.
 */
export async function etagOf(schemaVersion: number, payloadJson: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${schemaVersion}\n${payloadJson}`))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

/** A write must name one exact copy. Reads also accept weak validators and lists. */
export const matchTag = (header: string | null) => header?.match(/^"([\w-]+)"$/)?.[1] ?? null
export const unchangedSince = (header: string | null, etag: string) =>
  header === '*' || !!header?.split(',').some((part) => matchTag(part.trim().replace(/^W\//, '')) === etag)

/** Reject damaged UTF-8 and numbers that JSON.stringify would silently turn into null. */
export function parseJson(bytes: BufferSource): unknown {
  const text = decoder.decode(bytes)
  if (!MAY_OVERFLOW.test(text)) return JSON.parse(text)
  return JSON.parse(text, (_, field) => {
    if (typeof field === 'number' && !Number.isFinite(field)) throw new SyntaxError()
    return field
  })
}
