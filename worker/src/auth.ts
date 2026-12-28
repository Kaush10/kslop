import type { Session, SessionWithSaves, User } from 'kslop/contract'
import type { Config } from './config'
import { randomToken, sha256, sign, unsign } from './crypto'
import { HttpError, json, readCookie, redirect } from './http'
import { deleteExpired, rateLimit } from './limits'
import { formatGames, sessionSavesQueries } from './saves'

const STATE_SECONDS = 10 * 60
const SESSION_SECONDS = 30 * 24 * 60 * 60

/** __Host- cookies must be Secure and cannot be set for or by any other subdomain. */
const cookieName = (config: Config, name: string) => (config.secure ? `__Host-${name}` : name)

const cookie = (config: Config, name: string, value: string, maxAge: number) =>
  `${cookieName(config, name)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${config.secure ? '; Secure' : ''}`

const home = (config: Config) => `${config.allowedOrigins[0]}/kslop/`

/** Where to send the player afterwards. Only pages on an allowed origin qualify. */
function returnTo(url: URL, config: Config): string {
  const raw = url.searchParams.get('return_to')
  if (raw === null) return home(config)
  const target = allowedReturn(raw, config)
  if (!target) throw new HttpError(400, { error: 'bad_return_to' })
  return target.href
}

function allowedReturn(raw: string, config: Config): URL | undefined {
  const target = URL.canParse(raw) ? new URL(raw) : null
  if (target && ['https:', 'http:'].includes(target.protocol) && !target.username && !target.password && config.allowedOrigins.includes(target.origin)) {
    return target
  }
}

function failed(to: string, reason: 'cancelled' | 'failed', config: Config): Response {
  const target = new URL(to)
  target.searchParams.set('signin', reason)
  return redirect(target.href, [cookie(config, 'kslop_state', '', 0)])
}

export async function startGoogle(url: URL, config: Config, ip: string): Promise<Response> {
  const redirectTo = returnTo(url, config)
  const limited = await rateLimit(config.DB, 'google', await sha256(ip))
  if (limited) return limited
  const [state, verifier, now] = [randomToken(), randomToken(), Date.now()]
  await config.DB.batch([
    deleteExpired(config.DB, 'oauth_states', now),
    config.DB.prepare('INSERT INTO oauth_states (state, code_verifier, redirect_to, expires_at) VALUES (?, ?, ?, ?)').bind(
      state,
      verifier,
      redirectTo,
      now + STATE_SECONDS * 1000,
    ),
  ])
  const google = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  google.search = new URLSearchParams({
    client_id: config.GOOGLE_CLIENT_ID,
    redirect_uri: `${config.API_ORIGIN}/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: await sha256(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString()
  // The cookie ties the answer to this browser, so nobody can finish their own sign-in in someone else's.
  return redirect(google.href, [cookie(config, 'kslop_state', state, STATE_SECONDS)])
}

export async function finishGoogle(request: Request, url: URL, config: Config): Promise<Response> {
  const state = url.searchParams.get('state')
  if (!state || readCookie(request, cookieName(config, 'kslop_state')) !== state) {
    // A late callback from another tab must leave the current sign-in intact.
    return redirect(`${home(config)}?signin=failed`)
  }

  // Deleting on read makes each state work once.
  const pending = await config.DB.prepare('DELETE FROM oauth_states WHERE state = ? RETURNING code_verifier, redirect_to, expires_at')
    .bind(state)
    .first<{ code_verifier: string; redirect_to: string; expires_at: number }>()
  if (!pending || pending.expires_at <= Date.now() || !allowedReturn(pending.redirect_to, config)) {
    return failed(home(config), 'failed', config)
  }

  const code = url.searchParams.get('code')
  if (!code) return failed(pending.redirect_to, 'cancelled', config)

  const profile = await exchange(code, pending.code_verifier, config).catch(() => {
    // Network and JSON errors can include parts of the upstream response.
    console.error('google_token_exchange_failed')
  })
  if (!profile) return failed(pending.redirect_to, 'failed', config)
  return signIn(profile, pending.redirect_to, config)
}

/** For local work without Google credentials. `as` picks which test player to be. */
export async function startMock(url: URL, config: Config): Promise<Response> {
  if (!config.mockAuth) throw new HttpError(403, { error: 'mock_auth_disabled' })
  const name = url.searchParams.get('as') ?? 'Test player'
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  return signIn({ sub: `mock:${id}`, email: `${id}@example.test`, name, picture: null }, returnTo(url, config), config)
}

interface Profile {
  sub: string
  email: string
  name: string
  picture: string | null
}

/**
 * Trades the code for an ID token and checks its claims. The token comes straight from Google over TLS, which OpenID
 * Connect Core 3.1.3.7 accepts in place of checking its signature.
 */
async function exchange(code: string, verifier: string, config: Config): Promise<Profile | undefined> {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: config.GOOGLE_CLIENT_ID,
      client_secret: config.GOOGLE_CLIENT_SECRET,
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: `${config.API_ORIGIN}/auth/google/callback`,
    }),
  })
  if (!response.ok) {
    console.error('google_token_exchange_failed', response.status)
    return undefined
  }
  const { id_token } = await response.json<{ id_token?: unknown }>()
  const claims = typeof id_token === 'string' ? readClaims(id_token) : undefined
  if (
    !claims ||
    (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') ||
    claims.aud !== config.GOOGLE_CLIENT_ID ||
    typeof claims.exp !== 'number' ||
    claims.exp * 1000 <= Date.now() ||
    typeof claims.sub !== 'string' || !claims.sub ||
    typeof claims.email !== 'string' || !claims.email
  ) {
    console.error('google_id_token_invalid')
    return undefined
  }
  return {
    sub: claims.sub,
    email: claims.email,
    name: typeof claims.name === 'string' ? claims.name : claims.email.split('@')[0]!,
    picture: typeof claims.picture === 'string' ? claims.picture : null,
  }
}

function readClaims(token: string): Record<string, unknown> | undefined {
  try {
    const bytes = Uint8Array.fromBase64(token.split('.')[1] ?? '', { alphabet: 'base64url' })
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return undefined
  }
}

async function signIn(profile: Profile, redirectTo: string, config: Config): Promise<Response> {
  const now = Date.now()
  const user = config.DB.prepare(
    `INSERT INTO users (id, google_sub, email, display_name, avatar_url, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
     ON CONFLICT (google_sub) DO UPDATE SET
       email = excluded.email, display_name = excluded.display_name, avatar_url = excluded.avatar_url, updated_at = excluded.updated_at`,
  ).bind(crypto.randomUUID(), profile.sub, profile.email, profile.name, profile.picture, now)

  const session = randomToken()
  const signed = await sign(session, config.SESSION_SECRET)
  await config.DB.batch([
    user,
    deleteExpired(config.DB, 'sessions', now),
    config.DB.prepare(
      'INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, (SELECT id FROM users WHERE google_sub = ?), ?, ?)',
    ).bind(session, profile.sub, now + SESSION_SECONDS * 1000, now),
  ])
  return redirect(redirectTo, [
    cookie(config, 'kslop_session', signed, SESSION_SECONDS),
    cookie(config, 'kslop_state', '', 0),
  ])
}

export async function sessionId(request: Request, config: Config): Promise<string | undefined> {
  const token = readCookie(request, cookieName(config, 'kslop_session'))
  return token && unsign(token, config.SESSION_SECRET)
}

export async function getSession(request: Request, url: URL, config: Config): Promise<Response> {
  const id = await sessionId(request, config)
  if (!id) return json({ authenticated: false } satisfies Session)
  const now = Date.now()
  const expected = request.headers.get('X-Kslop-User')
  const userQuery = config.DB.prepare(
    `SELECT users.id, display_name AS name, email, avatar_url AS avatarUrl
     FROM sessions JOIN users ON users.id = sessions.user_id
     WHERE sessions.id = ? AND sessions.expires_at > ?`,
  ).bind(id, now)

  const checkUser = (user: User | null | undefined) => {
    if (user && expected !== null && expected !== user.id) throw new HttpError(401, { error: 'signed_out' })
    return user
  }
  if (url.searchParams.get('include') !== 'saves') {
    const user = checkUser(await userQuery.first<User>())
    return json((user ? { authenticated: true, user } : { authenticated: false }) satisfies Session)
  }

  const [users, saves, stats] = await config.DB.batch([userQuery, ...sessionSavesQueries(config.DB, id, now)])
  const user = checkUser(users!.results[0] as User | undefined)
  if (!user) return json({ authenticated: false } satisfies SessionWithSaves)
  return json({ authenticated: true, user, games: formatGames(saves!.results, stats!.results) } satisfies SessionWithSaves)
}

export async function logout(request: Request, config: Config): Promise<Response> {
  const id = await sessionId(request, config)
  if (id) {
    const expected = request.headers.get('X-Kslop-User')
    const result = await config.DB.prepare('DELETE FROM sessions WHERE id = ?1 AND (?2 IS NULL OR user_id = ?2)').bind(id, expected).run()
    if (expected !== null && !result.meta.changes) throw new HttpError(401, { error: 'signed_out' })
  }
  return json({ authenticated: false } satisfies Session, 200, { 'Set-Cookie': cookie(config, 'kslop_session', '', 0) })
}

export async function deleteAccount(config: Config, userId: string, sessionId: string): Promise<Response> {
  const { DB } = config
  // Foreign keys cascade to every session, save and play record in the same transaction.
  const [deleted] = await DB.batch([
    DB.prepare('DELETE FROM users WHERE id = ? AND id = (SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?)')
      .bind(userId, sessionId, Date.now()),
    DB.prepare('DELETE FROM rate_limits WHERE bucket = ? AND NOT EXISTS (SELECT 1 FROM users WHERE id = ?)').bind(`writes:${userId}`, userId),
  ])
  if (!deleted!.meta.changes) throw new HttpError(401, { error: 'signed_out' })
  return new Response(null, { status: 204, headers: { 'Set-Cookie': cookie(config, 'kslop_session', '', 0) } })
}
