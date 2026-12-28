import {
  GAME_IDS,
  type GameId,
  type GameRecord,
  type ListedSave,
  matchTag,
  MAX_SAVE_BYTES,
  type PlayStats,
  type PlaySummary,
  type SaveInfo,
  unchangedSince,
} from 'kslop/contract'
import { isRecord, PROGRESS } from 'kslop/progress'
import { base64url } from './crypto'
import { HttpError, json, readJson } from './http'

const encoder = new TextEncoder()
// `{"schemaVersion":` (17) + `,"payload":` (11) + `}` (1) minus `\n` (1) in the etag input.
const COMPACT_ENVELOPE_DELTA = 28

export function parseGameId(raw: string): GameId {
  const id = GAME_IDS.find((known) => known === raw)
  if (!id) throw new HttpError(404, { error: 'unknown_game' })
  return id
}

const INFO = 'schema_version AS schemaVersion, updated_at AS updatedAt, etag, OCTET_LENGTH(payload_json) AS bytes'

type SaveRow = SaveInfo & { payload_json: string }

const saveJson = ({ schemaVersion, updatedAt, etag, bytes, payload_json }: SaveRow) =>
  `{"schemaVersion":${schemaVersion},"updatedAt":${updatedAt},"etag":${JSON.stringify(etag)},"bytes":${bytes},"payload":${payload_json}}`

const rawJson = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } })

/**
 * What a listing reads progress from. NIGHTLINE 90 and Wirt Dash saves can be large, so D1 hands over only the fields that
 * count. SQLite refuses JSON nested past 1,000 levels, which must not keep a player from signing in.
 */
const PROGRESS_SOURCE = `CASE
  WHEN game_id = 'nightline-90' THEN CASE WHEN json_valid(payload_json) THEN json_object('career', json_object('stars', payload_json -> '$.career.stars')) END
  WHEN game_id = 'wirt-dash' THEN CASE WHEN json_valid(payload_json) THEN json_object('best', payload_json -> '$.best', 'scores', payload_json -> '$.scores') END
  ELSE payload_json END AS progress_source`

type ListedRow = { gameId: GameId; progress_source: string | null } & SaveInfo

/** A payload can be any JSON, and only an object can be a game's save. */
function toListed({ gameId, progress_source, ...info }: ListedRow): ListedSave {
  let save: unknown = null
  try {
    save = JSON.parse(progress_source ?? 'null')
  } catch {
    // Malformed stored JSON must not keep a player from signing in.
  }
  return { ...info, progress: isRecord(save) && GAME_IDS.includes(gameId) ? PROGRESS[gameId](save) : null }
}

type StatsRow = Omit<PlayStats, 'summary'> & { summary_json: string | null }

function toStats({ summary_json, ...stats }: StatsRow): PlayStats {
  try {
    return { ...stats, summary: summary_json === null ? null : parseSummary(JSON.parse(summary_json)) }
  } catch {
    // A damaged last-play summary must not hide the player's saves or fail a recorded session.
    return { ...stats, summary: null }
  }
}

export const sessionSavesQueries = (db: D1Database, sessionId: string, now: number) =>
  [
    db
      .prepare(
        `SELECT game_id AS gameId, ${INFO}, ${PROGRESS_SOURCE} FROM game_saves
         WHERE user_id = (SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?)`,
      )
      .bind(sessionId, now),
    db
      .prepare(
        `SELECT game_id AS gameId, last_played_at AS lastPlayedAt, sessions, summary_json FROM play_stats
         WHERE user_id = (SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?)`,
      )
      .bind(sessionId, now),
  ] as const

export function formatGames(saves: unknown[], stats: unknown[]): GameRecord[] {
  const saved = new Map((saves as ListedRow[]).map((row) => [row.gameId, toListed(row)]))
  const played = new Map((stats as ({ gameId: GameId } & StatsRow)[]).map(({ gameId, ...row }) => [gameId, toStats(row)]))
  const games: GameRecord[] = GAME_IDS.map((gameId) => ({
    gameId,
    save: saved.get(gameId) ?? null,
    stats: played.get(gameId) ?? null,
  }))
  return games.filter(({ save, stats }) => save || stats)
}

export async function listSaves(db: D1Database, sessionId: string, expectedUser: string | null): Promise<Response> {
  const now = Date.now()
  const [session, saves, stats] = await db.batch([
    db.prepare('SELECT user_id AS id FROM sessions WHERE id = ? AND expires_at > ?').bind(sessionId, now),
    ...sessionSavesQueries(db, sessionId, now),
  ])
  const user = session!.results[0] as { id: string } | undefined
  if (!user || (expectedUser !== null && expectedUser !== user.id)) throw new HttpError(401, { error: 'signed_out' })
  return json({ games: formatGames(saves!.results, stats!.results) })
}

export async function getSave(
  request: Request,
  db: D1Database,
  sessionId: string,
  expectedUser: string | null,
  gameId: GameId,
): Promise<Response> {
  const ifNoneMatch = request.headers.get('If-None-Match')
  const singleIfNoneMatch = matchTag(ifNoneMatch)
  const row = await db
    .prepare(
      `SELECT
         sessions.user_id AS userId,
         game_saves.schema_version AS schemaVersion,
         game_saves.updated_at AS updatedAt,
         game_saves.etag AS etag,
         OCTET_LENGTH(game_saves.payload_json) AS bytes,
         CASE WHEN game_saves.etag = ?4 THEN NULL ELSE game_saves.payload_json END AS payload_json
       FROM sessions
       LEFT JOIN game_saves ON game_saves.user_id = sessions.user_id AND game_saves.game_id = ?3
       WHERE sessions.id = ?1 AND sessions.expires_at > ?2`,
    )
    .bind(sessionId, Date.now(), gameId, singleIfNoneMatch)
    .first<{ userId: string } & ({ etag: null } | SaveRow)>()
  if (!row || (expectedUser !== null && expectedUser !== row.userId)) throw new HttpError(401, { error: 'signed_out' })
  // Having no save yet is normal, and a 404 would put an error in every new player's console.
  if (row.etag === null) return new Response(null, { status: 204 })
  const etagHeader = `"${row.etag}"`
  if (unchangedSince(ifNoneMatch, row.etag)) {
    return new Response(null, { status: 304, headers: { ETag: etagHeader, 'Cache-Control': 'no-store' } })
  }
  const { userId: _, ...save } = row
  return rawJson(saveJson(save), 200, { ETag: etagHeader })
}

/**
 * Replacing a save means naming the etag of the copy being replaced. A PUT without If-Match only ever creates, so no
 * client can overwrite a save it has not seen. Sending what is already stored succeeds, which makes a retry safe.
 */
export async function putSave(request: Request, db: D1Database, sessionId: string, gameId: GameId): Promise<Response> {
  const { schemaVersion, payload } = await readJson(request, MAX_SAVE_BYTES)
  if (!Number.isSafeInteger(schemaVersion) || (schemaVersion as number) < 0) throw new HttpError(400, { error: 'bad_schema_version' })
  if (payload === undefined) throw new HttpError(400, { error: 'missing_payload' })

  const payloadJson = JSON.stringify(payload)
  // Short exponents can expand several times over when the SDK serializes the save again.
  const etagInput = encoder.encode(`${schemaVersion}\n${payloadJson}`)
  if (etagInput.byteLength + COMPACT_ENVELOPE_DELTA > MAX_SAVE_BYTES) {
    throw new HttpError(413, { error: 'too_large', limit: MAX_SAVE_BYTES })
  }
  const etag = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', etagInput)))
  const seen = matchTag(request.headers.get('If-Match'))
  // Logout can finish while the body streams in. Bind the write and its conflict reply to the same live session.
  const now = Date.now()
  const [, stored] = await db.batch([
    db
      .prepare(
        `INSERT INTO game_saves (user_id, game_id, schema_version, payload_json, updated_at, etag)
         SELECT user_id, ?2, ?3, ?4, ?5, ?6 FROM sessions WHERE id = ?1 AND expires_at > ?5
         ON CONFLICT (user_id, game_id) DO UPDATE SET
           schema_version = excluded.schema_version, payload_json = excluded.payload_json,
           updated_at = excluded.updated_at, etag = excluded.etag
         WHERE game_saves.etag = ?7 AND game_saves.etag <> ?6`,
      )
      .bind(sessionId, gameId, schemaVersion, payloadJson, now, etag, seen),
    db
      .prepare(
        `SELECT ${INFO}, CASE WHEN etag = ?3 THEN NULL ELSE payload_json END AS payload_json
         FROM game_saves WHERE user_id = (SELECT user_id FROM sessions WHERE id = ?1 AND expires_at > ?4) AND game_id = ?2`,
      )
      .bind(sessionId, gameId, etag, now),
  ])
  const row = stored!.results[0] as SaveRow | undefined
  if (!row) throw new HttpError(401, { error: 'signed_out' })
  if (row.etag !== etag) return rawJson(`{"error":"conflict","server":${saveJson(row)}}`, 409)
  const { payload_json: _, ...info } = row
  return json(info satisfies SaveInfo)
}

export async function deleteSave(request: Request, db: D1Database, sessionId: string, gameId: GameId): Promise<Response> {
  const expected = request.headers.get('If-Match')
  const now = Date.now()
  const owner = 'SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?'
  const [session, result] = await db.batch([
    db.prepare(owner).bind(sessionId, now),
    db.prepare(`DELETE FROM game_saves WHERE user_id = (${owner}) AND game_id = ? AND (? IS NULL OR etag = ?)`)
      .bind(sessionId, now, gameId, expected, matchTag(expected)),
  ])
  if (!session!.results.length) throw new HttpError(401, { error: 'signed_out' })
  if (expected !== null && !result!.meta.changes) throw new HttpError(409, { error: 'conflict' })
  return new Response(null, { status: 204 })
}

function parseSummary(value: unknown): PlaySummary | null {
  if (value === undefined || value === null) return null
  const { label, progress } = value as Record<string, unknown>
  if (typeof label !== 'string' || !label || label.length > 60) throw new HttpError(400, { error: 'bad_summary' })
  if (progress === undefined) return { label }
  if (typeof progress !== 'number' || progress < 0 || progress > 1) throw new HttpError(400, { error: 'bad_summary' })
  return { label, progress }
}

export async function postStats(request: Request, db: D1Database, sessionId: string, gameId: GameId): Promise<Response> {
  const summary = parseSummary((await readJson(request, 1024)).summary)
  const row = await db
    .prepare(
      `INSERT INTO play_stats (user_id, game_id, last_played_at, sessions, summary_json)
       SELECT user_id, ?2, ?3, 1, ?4 FROM sessions WHERE id = ?1 AND expires_at > ?3
       ON CONFLICT (user_id, game_id) DO UPDATE SET
         last_played_at = excluded.last_played_at, sessions = play_stats.sessions + 1,
         summary_json = COALESCE(excluded.summary_json, play_stats.summary_json)
       RETURNING last_played_at AS lastPlayedAt, sessions, summary_json`,
    )
    .bind(sessionId, gameId, Date.now(), summary && JSON.stringify(summary))
    .first<StatsRow>()
  if (!row) throw new HttpError(401, { error: 'signed_out' })
  return json(toStats(row))
}
