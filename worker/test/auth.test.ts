import { createScheduledController } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'
import { API, Browser, fakeGoogle, freshDatabase, signIn, SITE } from './browser'

beforeEach(freshDatabase)
afterEach(() => vi.restoreAllMocks())

const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n
const session = async (browser: Browser) => (await browser.send('/auth/session')).json()

describe('Google sign-in', () => {
  it('sends the player to Google with a state, an S256 challenge and the registered callback', async () => {
    const { consent } = await signIn(new Browser())
    expect(consent.origin + consent.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(consent.searchParams)).toMatchObject({
      client_id: 'client-id',
      redirect_uri: `${API}/auth/google/callback`,
      response_type: 'code',
      scope: 'openid email profile',
      code_challenge_method: 'S256',
    })
    expect(consent.searchParams.get('state')).toMatch(/^[\w-]{43}$/)
    expect(consent.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/)
  })

  it('signs the player in and takes them back to the page they came from', async () => {
    const browser = new Browser()
    const { response, google } = await signIn(browser, `${SITE}/cyberworlds/?w=2#here`)
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe(`${SITE}/cyberworlds/?w=2#here`)
    expect(google.requests[0]!.get('client_secret')).toBe('client-secret')
    expect(await session(browser)).toEqual({
      authenticated: true,
      user: { id: expect.any(String), name: 'Player One', email: 'player@example.test', avatarUrl: 'https://example.test/a.png' },
    })
  })

  it('sets a signed session cookie that scripts, other sites and plain http never see', async () => {
    const browser = new Browser()
    await signIn(browser)
    const cookie = browser.lastSetCookie.find((line) => line.startsWith('__Host-kslop_session='))!
    expect(cookie).toMatch(/^__Host-kslop_session=[\w-]{43}\.[\w-]{43}; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/)
  })

  it('rolls back the profile if D1 cannot create the session', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await env.DB.prepare("CREATE TRIGGER refuse BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'full'); END").run()
    const { response } = await signIn(new Browser())
    expect(response.status).toBe(500)
    expect(await count('users')).toBe(0)
  })

  it('keeps one account per Google user and refreshes its name', async () => {
    const [first, second] = [new Browser(), new Browser()]
    await signIn(first)
    await signIn(second, undefined, { name: 'Renamed' })
    expect(await count('users')).toBe(1)
    expect(await session(first)).toMatchObject({ user: { name: 'Renamed' } })
  })

  it.each([
    ['another site', 'https://evil.example/'],
    ['a lookalike host', 'https://kaushrajesh.com.evil.example/'],
    ['a user-info trick', 'https://kaushrajesh.com@evil.example/'],
    ['another subdomain', 'https://other.kaushrajesh.com/'],
    ['plain http', 'http://kaushrajesh.com/'],
    ['a blob with the site’s origin', `blob:${SITE}/some-id`],
    ['a script', 'javascript:alert(1)'],
    ['a relative path', '/kslop/'],
    ['localhost, which only local config allows', 'http://localhost:5173/kslop/'],
  ])('refuses to return to %s', async (_, target) => {
    const response = await new Browser().visit(`/auth/google/start?return_to=${encodeURIComponent(target)}`)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'bad_return_to' })
    expect(await count('oauth_states')).toBe(0)
  })
})

describe('a sign-in that does not check out', () => {
  const start = async (browser: Browser) => {
    const response = await browser.visit(`/auth/google/start?return_to=${encodeURIComponent(`${SITE}/fuhdev/`)}`)
    return new URL(response.headers.get('Location')!).searchParams
  }
  const expectRefused = async (browser: Browser, response: Response, location: string) => {
    expect(response.headers.get('Location')).toBe(location)
    expect(await count('sessions')).toBe(0)
    expect(await session(browser)).toEqual({ authenticated: false })
  }

  it('refuses a state nobody asked for', async () => {
    const browser = new Browser()
    await expectRefused(browser, await browser.visit('/auth/google/callback?code=abc&state=made-up'), `${SITE}/kslop/?signin=failed`)
  })

  it("refuses another browser's state, so nobody can be signed in to an attacker's account", async () => {
    const [attacker, victim] = [new Browser(), new Browser()]
    const google = fakeGoogle()
    const consent = await start(attacker)
    google.challenge = consent.get('code_challenge')!
    const response = await victim.visit(`/auth/google/callback?code=abc&state=${consent.get('state')}`)
    await expectRefused(victim, response, `${SITE}/kslop/?signin=failed`)
  })

  it('keeps the active sign-in when an older tab returns first', async () => {
    const browser = new Browser()
    const old = await start(browser)
    const current = await start(browser)
    await browser.visit(`/auth/google/callback?state=${old.get('state')}`)
    expect(browser.jar.get('__Host-kslop_state')).toBe(current.get('state'))
  })

  it('uses each state once', async () => {
    const browser = new Browser()
    const { consent } = await signIn(browser)
    const state = consent.searchParams.get('state')!
    browser.jar.set('__Host-kslop_state', state)
    const replay = await browser.visit(`/auth/google/callback?code=abc&state=${state}`)
    expect(replay.headers.get('Location')).toBe(`${SITE}/kslop/?signin=failed`)
    expect(await count('sessions')).toBe(1)
  })

  it('refuses a state older than ten minutes', async () => {
    const browser = new Browser()
    const google = fakeGoogle()
    const consent = await start(browser)
    google.challenge = consent.get('code_challenge')!
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60 * 1000)
    const response = await browser.visit(`/auth/google/callback?code=abc&state=${consent.get('state')}`)
    await expectRefused(browser, response, `${SITE}/kslop/?signin=failed`)
  })

  it('checks the return origin again if the allowlist changes during sign-in', async () => {
    const browser = new Browser()
    const consent = await start(browser)
    const home = 'https://new.example.test'
    browser.vars.ALLOWED_ORIGINS = home
    const response = await browser.visit(`/auth/google/callback?error=access_denied&state=${consent.get('state')}`)
    expect(response.headers.get('Location')).toBe(`${home}/kslop/?signin=failed`)
  })

  it('refuses when the PKCE verifier does not match', async () => {
    const browser = new Browser()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const google = fakeGoogle()
    const consent = await start(browser)
    google.challenge = 'a-different-challenge'
    const response = await browser.visit(`/auth/google/callback?code=abc&state=${consent.get('state')}`)
    await expectRefused(browser, response, `${SITE}/fuhdev/?signin=failed`)
    expect(log).toHaveBeenCalledExactlyOnceWith('google_token_exchange_failed', 400)
  })

  it('does not log the reason a token request threw', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('upstream details'))
    const browser = new Browser()
    const consent = await start(browser)
    const response = await browser.visit(`/auth/google/callback?code=abc&state=${consent.get('state')}`)
    await expectRefused(browser, response, `${SITE}/fuhdev/?signin=failed`)
    expect(log).toHaveBeenCalledExactlyOnceWith('google_token_exchange_failed')
  })

  it('goes back quietly when the player cancels', async () => {
    const browser = new Browser()
    const consent = await start(browser)
    const response = await browser.visit(`/auth/google/callback?error=access_denied&state=${consent.get('state')}`)
    await expectRefused(browser, response, `${SITE}/fuhdev/?signin=cancelled`)
  })

  it.each([
    ['another app', { aud: 'someone-else' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['the past', { exp: 1000 }],
  ])('refuses an ID token from %s', async (_, claims) => {
    const browser = new Browser()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { response } = await signIn(browser, `${SITE}/kslop/`, claims)
    await expectRefused(browser, response, `${SITE}/kslop/?signin=failed`)
    expect(log).toHaveBeenCalledExactlyOnceWith('google_id_token_invalid')
  })
})

describe('sessions', () => {
  it('ignores a cookie whose signature was changed', async () => {
    const browser = new Browser()
    await signIn(browser)
    const token = browser.jar.get('__Host-kslop_session')!
    browser.jar.set('__Host-kslop_session', token + '.extra')
    expect(await session(browser)).toEqual({ authenticated: false })
    const last = token.at(-2) === 'A' ? 'B' : 'A'
    browser.jar.set('__Host-kslop_session', token.slice(0, -2) + last + token.at(-1))
    expect(await session(browser)).toEqual({ authenticated: false })
    browser.jar.set('__Host-kslop_session', token)
    expect(await session(browser)).toMatchObject({ authenticated: true })
  })

  it('ignores a cookie signed with another secret', async () => {
    const elsewhere = new Browser({ SESSION_SECRET: 'another-secret' })
    await signIn(elsewhere)
    const browser = new Browser()
    browser.jar.set('__Host-kslop_session', elsewhere.jar.get('__Host-kslop_session')!)
    expect(await session(elsewhere)).toMatchObject({ authenticated: true })
    expect(await session(browser)).toEqual({ authenticated: false })
  })

  it('ends after 30 days', async () => {
    const browser = new Browser()
    await signIn(browser)
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 29 * 86_400_000)
    expect(await session(browser)).toMatchObject({ authenticated: true })
    clock.mockReturnValue(now + 31 * 86_400_000)
    expect(await session(browser)).toEqual({ authenticated: false })
  })

  it('signs out this browser only, and the old cookie stops working', async () => {
    const [here, there] = [new Browser(), new Browser()]
    await signIn(here)
    await signIn(there)
    const token = here.jar.get('__Host-kslop_session')!
    const logout = await here.send('/auth/logout', { method: 'POST' })
    expect(logout.status).toBe(200)
    expect(await logout.json()).toEqual({ authenticated: false })
    expect(here.jar.has('__Host-kslop_session')).toBe(false)
    here.jar.set('__Host-kslop_session', token)
    expect(await session(here)).toEqual({ authenticated: false })
    expect(await session(there)).toMatchObject({ authenticated: true })
  })

  it('bounds expiry cleanup even when no one signs in', async () => {
    const browser = new Browser()
    await signIn(browser)
    const rows = 'WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 17)'
    await env.DB.batch([
      env.DB.prepare(`${rows} INSERT INTO sessions SELECT CAST(i AS TEXT), users.id, 1, 0 FROM n, users`),
      env.DB.prepare(`${rows} INSERT INTO oauth_states SELECT CAST(i AS TEXT), '', '', 1 FROM n`),
    ])
    await worker.scheduled(createScheduledController(), env)
    expect(await count('sessions')).toBe(2)
    expect(await count('oauth_states')).toBe(1)
    expect(await session(browser)).toMatchObject({ authenticated: true })
    await signIn(new Browser())
    expect(await count('sessions')).toBe(2)
    expect(await count('oauth_states')).toBe(0)
  })

  it('refuses to run without a signing secret', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await new Browser({ SESSION_SECRET: '' }).send('/auth/session')).status).toBe(500)
  })
})

describe('permanent account deletion', () => {
  it('requires the session, an allowed origin and the matching account from the confirmation', async () => {
    const browser = new Browser()
    await signIn(browser)
    const method = 'DELETE'
    const path = '/api/account'
    const id = await env.DB.prepare('SELECT id FROM users').first<string>('id')
    const headers = { 'X-Kslop-User': id! }
    expect((await new Browser().send(path, { method, headers })).status).toBe(401)
    expect((await browser.send(path, { method, headers, origin: null })).status).toBe(403)
    expect((await browser.send(path, { method, headers, origin: 'https://evil.example' })).status).toBe(403)
    expect((await browser.send(path, { method })).status).toBe(401)
    const stale = { 'X-Kslop-User': 'previous-player' }
    expect((await browser.send(path, { method, headers: stale })).status).toBe(401)
    expect((await browser.send('/auth/logout', { method: 'POST', headers: stale })).status).toBe(401)
    expect(await session(browser)).toMatchObject({ authenticated: true })
    expect((await browser.send(path, { method, headers })).status).toBe(204)
    expect(browser.lastSetCookie).toEqual(['__Host-kslop_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure'])
    expect(await count('users')).toBe(0)
  })
})

describe('origins', () => {
  it.each([
    ['another site', 'https://evil.example'],
    ['another subdomain', 'https://other.kaushrajesh.com'],
    ['no origin at all', null],
  ])('refuses to sign out for %s', async (_, origin) => {
    const browser = new Browser()
    await signIn(browser)
    expect((await browser.send('/auth/logout', { method: 'POST', origin })).status).toBe(403)
    expect(await session(browser)).toMatchObject({ authenticated: true })
  })

  it('does not admit an empty Origin through a trailing comma in the allowlist', async () => {
    const browser = new Browser({ ALLOWED_ORIGINS: `${SITE},` })
    const response = await browser.send('/auth/logout', { method: 'POST', headers: { Origin: '' } })
    expect(response.status).toBe(403)
  })

  it('lets the site read with cookies and tells other sites nothing', async () => {
    const ours = await new Browser().send('/auth/session')
    expect(ours.headers.get('Access-Control-Allow-Origin')).toBe(SITE)
    expect(ours.headers.get('Access-Control-Allow-Credentials')).toBe('true')
    const theirs = await new Browser().send('/auth/session', { origin: 'https://evil.example' })
    expect(theirs.status).toBe(403)
    expect(theirs.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('answers the preflight for a save', async () => {
    const preflight = await new Browser().send('/api/saves/fuhdev', { method: 'OPTIONS' })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('Access-Control-Allow-Methods')).toBe('GET, PUT, POST, DELETE')
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type, If-Match, If-None-Match, X-Kslop-User')
    expect((await new Browser().send('/api/saves/fuhdev', { method: 'OPTIONS', origin: 'https://evil.example' })).status).toBe(403)
  })
})

describe('mock sign-in', () => {
  const local = { DEV_ALLOW_MOCK_AUTH: '1', API_ORIGIN: 'http://localhost:8787', ALLOWED_ORIGINS: 'http://localhost:5173' }

  it('signs in a named test player on a local Worker', async () => {
    const browser = new Browser(local)
    const response = await browser.visit(`/auth/mock/start?as=Second%20player&return_to=${encodeURIComponent('http://localhost:5173/kslop/saves/')}`)
    expect(response.headers.get('Location')).toBe('http://localhost:5173/kslop/saves/')
    expect(await (await browser.send('/auth/session', { origin: 'http://localhost:5173' })).json()).toMatchObject({
      authenticated: true,
      user: { name: 'Second player', email: 'second-player@example.test' },
    })
  })

  it.each([
    ['the flag is missing', { ...local, DEV_ALLOW_MOCK_AUTH: '' }],
    ['the flag is set on the deployed Worker', { DEV_ALLOW_MOCK_AUTH: '1' }],
  ])('refuses when %s', async (_, vars) => {
    const response = await new Browser(vars).visit('/auth/mock/start')
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'mock_auth_disabled' })
    expect(await count('users')).toBe(0)
  })
})
