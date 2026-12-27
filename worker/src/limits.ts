import { json } from './http'

const windows = {
  google: { limit: 5, duration: 600_000 },
  writes: { limit: 30, duration: 60_000 },
}

export function deleteExpired(db: D1Database, table: 'oauth_states' | 'sessions' | 'rate_limits', now: number) {
  return db.prepare(
    `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE expires_at <= ? ORDER BY expires_at LIMIT 16)`,
  ).bind(now)
}

export async function rateLimit(db: D1Database, scope: keyof typeof windows, key: string): Promise<Response | null> {
  const { limit, duration } = windows[scope]
  const now = Date.now()
  const expires = now - (now % duration) + duration

  // One atomic admission across isolates. Rejected requests leave the counter untouched.
  const admitted = await db.prepare(
    `INSERT INTO rate_limits (bucket, hits, expires_at) VALUES (?1, 1, ?2)
     ON CONFLICT (bucket) DO UPDATE SET
       hits = CASE WHEN expires_at < ?2 THEN 1 ELSE hits + 1 END,
       expires_at = ?2
     WHERE expires_at < ?2 OR (expires_at = ?2 AND hits < ?3)
     RETURNING hits`,
  ).bind(`${scope}:${key}`, expires, limit).first<{ hits: number }>()

  if (!admitted) {
    return json({ error: 'rate_limited' }, 429, { 'Retry-After': String(Math.ceil((expires - now) / 1000)) })
  }
  if (admitted.hits === 1) {
    await deleteExpired(db, 'rate_limits', now).run()
  }
  return null
}
