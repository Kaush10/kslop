import {
  type CloudSave,
  type ConflictBody,
  etagOf,
  GAME_IDS,
  type GameId,
  type GameRecord,
  MAX_SAVE_BYTES,
  type PlayStats,
  type PlaySummary,
  type SaveInfo,
} from 'kslop/contract'
import { HttpError, json, readJson } from './http'

export function parseGameId(raw: string): GameId {
  const id = GAME_IDS.find((known) => known === raw)
  if (!id) throw new HttpError(404, { error: 'unknown_game' })
  return id
}

const INFO = 'schema_version AS schemaVersion, updated_at AS updatedAt, etag, LENGTH(CAST(payload_json AS BLOB)) AS bytes'

type SaveRow = SaveInfo & { payload_json: string }

const toSave = ({ payload_json, ...info }: SaveRow): CloudSave => ({ ...info, payload: JSON.parse(payload_json) })

const selectSave = (db: D1Database, userId: string, gameId: GameId) =>
  db.prepare(`SELECT ${INFO}, payload_json FROM game_saves WHERE user_id = ? AND game_id = ?`).bind(userId, gameId)

type StatsRow = Omit<PlayStats, 'summary'> & { summary_json: string | null }

const toStats = ({ summary_json, ...stats }: StatsRow): PlayStats => ({
  ...stats,
  summary: summary_json === null ? null : JSON.parse(summary_json),
})

export async function listSaves(db: D1Database, userId: string): Promise<Response> {
  const [saves, stats] = await db.batch([
    db.prepare(`SELECT game_id AS gameId, ${INFO} FROM game_saves WHERE user_id = ?`).bind(userId),
    db
      .prepare('SELECT game_id AS gameId, last_played_at AS lastPlayedAt, sessions, summary_json FROM play_stats WHERE user_id = ?')
      .bind(userId),
  ])
  const saved = new Map((saves!.results as ({ gameId: GameId } & SaveInfo)[]).map(({ gameId, ...info }) => [gameId, info]))
  const played = new Map((stats!.results as ({ gameId: GameId } & StatsRow)[]).map(({ gameId, ...row }) => [gameId, toStats(row)]))
  const games: GameRecord[] = GAME_IDS.map((gameId) => ({
    gameId,
    save: saved.get(gameId) ?? null,
    stats: played.get(gameId) ?? null,
  }))
  return json({ games: games.filter(({ save, stats }) => save || stats) })
}

export async function getSave(db: D1Database, userId: string, gameId: GameId): Promise<Response> {
  const row = await selectSave(db, userId, gameId).first<SaveRow>()
  // Having no save yet is normal, and a 404 would put an error in every new player's console.
  return row ? json(toSave(row)) : new Response(null, { status: 204 })
}

/**
 * Replacing a save means naming the etag of the copy being replaced. A PUT without If-Match only ever creates, so no
 * client can overwrite a save it has not seen. Sending what is already stored succeeds, which makes a retry safe.
 */
export async function putSave(request: Request, db: D1Database, userId: string, gameId: GameId): Promise<Response> {
  const { schemaVersion, payload } = await readJson(request, MAX_SAVE_BYTES)
  if (!Number.isSafeInteger(schemaVersion) || (schemaVersion as number) < 0) throw new HttpError(400, { error: 'bad_schema_version' })
  if (payload === undefined) throw new HttpError(400, { error: 'missing_payload' })

  const payloadJson = JSON.stringify(payload)
  const etag = await etagOf(schemaVersion as number, payloadJson)
  const seen = request.headers.get('If-Match')?.replaceAll('"', '') ?? null
  const [written, stored] = await db.batch([
    db
      .prepare(
        `INSERT INTO game_saves (user_id, game_id, schema_version, payload_json, updated_at, etag)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (user_id, game_id) DO UPDATE SET
           schema_version = excluded.schema_version, payload_json = excluded.payload_json,
           updated_at = excluded.updated_at, etag = excluded.etag
         WHERE game_saves.etag IN (?6, ?7)
         RETURNING etag`,
      )
      .bind(userId, gameId, schemaVersion, payloadJson, Date.now(), etag, seen),
    selectSave(db, userId, gameId),
  ])
  const row = stored!.results[0] as SaveRow
  if (!written!.results.length) return json({ error: 'conflict', server: toSave(row) } satisfies ConflictBody, 409)
  const { payload_json: _, ...info } = row
  return json(info satisfies SaveInfo)
}

export async function deleteSave(db: D1Database, userId: string, gameId: GameId): Promise<Response> {
  await db.prepare('DELETE FROM game_saves WHERE user_id = ? AND game_id = ?').bind(userId, gameId).run()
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

export async function postStats(request: Request, db: D1Database, userId: string, gameId: GameId): Promise<Response> {
  const summary = parseSummary((await readJson(request, 1024)).summary)
  const row = await db
    .prepare(
      `INSERT INTO play_stats (user_id, game_id, last_played_at, sessions, summary_json) VALUES (?, ?, ?, 1, ?)
       ON CONFLICT (user_id, game_id) DO UPDATE SET
         last_played_at = excluded.last_played_at, sessions = play_stats.sessions + 1,
         summary_json = COALESCE(excluded.summary_json, play_stats.summary_json)
       RETURNING last_played_at AS lastPlayedAt, sessions, summary_json`,
    )
    .bind(userId, gameId, Date.now(), summary && JSON.stringify(summary))
    .first<StatsRow>()
  return json(toStats(row!))
}
