import { deleteAccount, finishGoogle, getSession, logout, sessionId, startGoogle, startMock } from './auth'
import { type Config, type Env, readConfig } from './config'
import { HttpError, json } from './http'
import { deleteExpired, rateLimit } from './limits'
import { deleteSave, getSave, listSaves, parseGameId, postStats, putSave } from './saves'

async function route(request: Request, config: Config): Promise<Response> {
  const url = new URL(request.url)
  switch (`${request.method} ${url.pathname}`) {
    case 'GET /auth/google/start':
      return startGoogle(url, config, request.headers.get('CF-Connecting-IP') ?? 'unknown')
    case 'GET /auth/google/callback':
      return finishGoogle(request, url, config)
    case 'GET /auth/mock/start':
      return startMock(url, config)
    case 'GET /auth/session':
      return getSession(request, url, config)
    case 'POST /auth/logout':
      return logout(request, config)
  }

  const [, kind, rawId] = url.pathname.match(/^\/api\/(saves|stats)(?:\/([^/]+))?$/) ?? []
  const deletingAccount = request.method === 'DELETE' && url.pathname === '/api/account'
  if (!kind && !deletingAccount) throw new HttpError(404, { error: 'not_found' })
  const expectedUser = request.headers.get('X-Kslop-User')
  const { DB } = config
  const sid = await sessionId(request, config)
  if (!sid) throw new HttpError(401, { error: 'signed_out' })

  // Read paths validate the session and fetch save data in a single D1 round-trip.
  if (kind === 'saves' && request.method === 'GET') {
    if (rawId === undefined) return listSaves(DB, sid, expectedUser)
    return getSave(request, DB, sid, expectedUser, parseGameId(rawId))
  }

  const userId = await DB.prepare('SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?').bind(sid, Date.now()).first<string>('user_id')
  if (!userId || ((deletingAccount || expectedUser !== null) && expectedUser !== userId)) {
    throw new HttpError(401, { error: 'signed_out' })
  }
  if (deletingAccount) return (await rateLimit(DB, 'writes', userId)) ?? deleteAccount(config, userId, sid)
  if (rawId === undefined) throw new HttpError(404, { error: 'not_found' })
  const gameId = parseGameId(rawId)
  const writes: Record<string, () => Promise<Response>> = {
    'PUT saves': () => putSave(request, DB, sid, gameId),
    'DELETE saves': () => deleteSave(request, DB, sid, gameId),
    'POST stats': () => postStats(request, DB, sid, gameId),
  }
  const write = writes[`${request.method} ${kind}`]
  if (!write) throw new HttpError(405, { error: 'method_not_allowed' })
  return (await rateLimit(DB, 'writes', userId)) ?? write()
}

/** Page loads carry no Origin. A script's does, and has to be ours, and so does every request that changes something. */
function checkOrigin(request: Request, config: Config): string | null {
  const origin = request.headers.get('Origin')
  const allowed = origin === null ? request.method === 'GET' : config.allowedOrigins.includes(origin)
  if (!allowed) throw new HttpError(403, { error: 'bad_origin' })
  return origin
}

async function respond(request: Request, env: Env): Promise<Response> {
  let origin: string | null = null
  let response: Response
  try {
    const config = readConfig(env)
    origin = checkOrigin(request, config)
    response = request.method === 'OPTIONS' ? new Response(null, { status: 204 }) : await route(request, config)
  } catch (error) {
    if (error instanceof HttpError) response = json(error.body, error.status)
    else {
      console.error(error)
      response = json({ error: 'internal' }, 500)
    }
  }
  const { headers } = response
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.append('Vary', 'Origin')
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin)
    headers.set('Access-Control-Allow-Credentials', 'true')
    if (response.status === 429) headers.set('Access-Control-Expose-Headers', 'Retry-After')
    else if (headers.has('ETag')) headers.set('Access-Control-Expose-Headers', 'ETag')
    if (request.method === 'OPTIONS') {
      headers.set('Access-Control-Allow-Methods', 'GET, PUT, POST, DELETE')
      headers.set('Access-Control-Allow-Headers', 'Content-Type, If-Match, If-None-Match, X-Kslop-User')
      headers.set('Access-Control-Max-Age', '7200')
    }
  }
  return response
}

export default {
  fetch: respond,
  async scheduled({ scheduledTime }: ScheduledController, { DB }: Env) {
    await DB.batch([
      deleteExpired(DB, 'oauth_states', scheduledTime),
      deleteExpired(DB, 'sessions', scheduledTime),
      deleteExpired(DB, 'rate_limits', scheduledTime),
    ])
  },
} satisfies ExportedHandler<Env>
