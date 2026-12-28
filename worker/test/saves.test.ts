import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Browser, freshDatabase, signIn } from './browser'

let player: Browser

beforeEach(async () => {
  await freshDatabase()
  player = new Browser()
  await signIn(player)
})
afterEach(() => vi.restoreAllMocks())

const put = (browser: Browser, game: string, payload: unknown, ifMatch?: string, schemaVersion = 1) =>
  browser.send(`/api/saves/${game}`, {
    method: 'PUT',
    body: { schemaVersion, payload },
    ...(ifMatch && { headers: { 'If-Match': `"${ifMatch}"` } }),
  })

const etagOf = async (response: Response) => (await response.json<{ etag: string }>()).etag

describe('cloud saves', () => {
  it('stores a save and gives it back as it was', async () => {
    const payload = { worlds: ['glass-meridian'], pace: 1.5, note: 'naïve ✦', nested: { ok: true, none: null } }
    const written = await put(player, 'cyberworlds', payload, undefined, 7)
    expect(written.status).toBe(200)
    const info = await written.json<{ etag: string; updatedAt: number }>()
    const read = await player.send('/api/saves/cyberworlds')
    expect(read.status).toBe(200)
    expect(read.headers.get('ETag')).toBe(`"${info.etag}"`)
    expect(read.headers.get('Access-Control-Expose-Headers')).toBe('ETag')
    expect(await read.json()).toEqual({ schemaVersion: 7, payload, etag: info.etag, updatedAt: info.updatedAt, bytes: 93 })

    const unchanged = await player.send('/api/saves/cyberworlds', { headers: { 'If-None-Match': `"${info.etag}"` } })
    expect(unchanged.status).toBe(304)
    expect(unchanged.headers.get('ETag')).toBe(`"${info.etag}"`)
    expect(await unchanged.text()).toBe('')

    const stale = await player.send('/api/saves/cyberworlds', { headers: { 'If-None-Match': '"different"' } })
    expect(stale.status).toBe(200)
    expect(await stale.json()).toMatchObject({ etag: info.etag, payload })
  })

  it('checks the player before answering a conditional read or listing', async () => {
    const tag = await etagOf(await put(player, 'fuhdev', { aura: 1 }))
    const headers = { 'If-None-Match': `"old", W/"${tag}"`, 'X-Kslop-User': 'previous' }
    for (const path of ['/api/saves/fuhdev', '/api/saves', '/auth/session?include=saves']) {
      expect((await player.send(path, { headers })).status).toBe(401)
    }
    expect((await player.send('/api/saves/fuhdev', { headers: { 'If-None-Match': headers['If-None-Match'] } })).status).toBe(304)
  })

  it('only replaces or deletes the exact strong tag shown', async () => {
    const path = '/api/saves/fuhdev'
    const tag = await etagOf(await put(player, 'fuhdev', { aura: 1 }))
    const malformed = { 'If-Match': `""${tag}""` }
    expect((await player.send(path, { method: 'PUT', headers: malformed, body: { schemaVersion: 1, payload: {} } })).status).toBe(409)
    const next = await etagOf(await put(player, 'fuhdev', { aura: 2 }, tag))
    const remove = (etag: string) => player.send(path, { method: 'DELETE', headers: { 'If-Match': `"${etag}"` } })
    expect((await remove(tag)).status).toBe(409)
    expect((await remove(next)).status).toBe(204)
  })

  it('replaces a save when the etag matches, and the etag moves on', async () => {
    const first = await etagOf(await put(player, 'fuhdev', { aura: 1 }))
    const replaced = await put(player, 'fuhdev', { aura: 2 }, first)
    expect(replaced.status).toBe(200)
    expect(await etagOf(replaced)).not.toBe(first)
    expect(await (await player.send('/api/saves/fuhdev')).json()).toMatchObject({ payload: { aura: 2 } })
  })

  it.each([
    ['a stale etag', 'stale'],
    ['no etag', undefined],
  ])('answers 409 with the stored save for %s, and leaves it alone', async (_, ifMatch) => {
    const etag = await etagOf(await put(player, 'wirt-dash', { best: { 1: 53.3 } }, undefined, 3))
    const refused = await put(player, 'wirt-dash', { best: {} }, ifMatch, 3)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({
      error: 'conflict',
      server: { schemaVersion: 3, payload: { best: { 1: 53.3 } }, etag, updatedAt: expect.any(Number), bytes: 19 },
    })
    expect(await (await player.send('/api/saves/wirt-dash')).json()).toMatchObject({ etag })
  })

  it('takes the same save twice, so a retry after a lost answer is not a conflict', async () => {
    const first = await etagOf(await put(player, 'fuhdev', { aura: 1 }))
    const written = await (await put(player, 'fuhdev', { aura: 2 }, first)).json()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000)
    expect(await (await put(player, 'fuhdev', { aura: 2 }, first)).json()).toEqual(written)
  })

  it('lets one of two writers from the same copy win', async () => {
    const etag = await etagOf(await put(player, 'fuhdev', { aura: 1 }))
    const answers = await Promise.all([put(player, 'fuhdev', { aura: 2 }, etag), put(player, 'fuhdev', { aura: 3 }, etag)])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
  })

  it('deletes a save, and a game that still holds the old etag can save again', async () => {
    const etag = await etagOf(await put(player, 'nightline-90', { credits: 5 }))
    expect((await player.send('/api/saves/nightline-90', { method: 'DELETE' })).status).toBe(204)
    expect((await player.send('/api/saves/nightline-90')).status).toBe(204)
    expect((await put(player, 'nightline-90', { credits: 6 }, etag)).status).toBe(200)
  })

  it('refuses a save if the session changed since the game checked the account', async () => {
    const response = await player.send('/api/saves/fuhdev', {
      method: 'PUT',
      headers: { 'X-Kslop-User': 'previous-player' },
      body: { schemaVersion: 1, payload: { level: 4 } },
    })
    expect(response.status).toBe(401)
    expect((await player.send('/api/saves/fuhdev')).status).toBe(204)
  })

  it.each([
    ['PUT', '/api/saves/fuhdev', '{"schemaVersion":1,"payload":{"level":2}}'],
    ['POST', '/api/stats/fuhdev', '{"summary":{"label":"Level 2"}}'],
  ])('rejects a streamed %s that finishes after logout', async (method, path, json) => {
    const stream = new IdentityTransformStream()
    const writer = stream.writable.getWriter()
    const write = player.send(path, { method, body: stream.readable })
    await writer.write(new TextEncoder().encode(json))
    expect((await player.send('/auth/logout', { method: 'POST' })).status).toBe(200)
    await writer.close()
    expect((await write).status).toBe(401)
    vi.restoreAllMocks()
    await signIn(player)
    expect(await (await player.send('/api/saves')).json()).toEqual({ games: [] })
  })

  it.each(['/api/saves/fuhdev', '/api/account'])('preserves data when logout wins the race with DELETE %s', async (path) => {
    const tag = await etagOf(await put(player, 'fuhdev', { level: 1 }))
    const id = await env.DB.prepare('SELECT id FROM users').first<string>('id')
    // Revoke the session between the initial account lookup and the deletion.
    await env.DB.prepare('CREATE TRIGGER logout AFTER UPDATE ON rate_limits BEGIN DELETE FROM sessions; END').run()
    const headers = { 'X-Kslop-User': id!, 'If-Match': `"${tag}"` }
    const response = await player.send(path, { method: 'DELETE', headers })
    expect(response.status).toBe(401)
    expect(await env.DB.prepare('SELECT etag FROM game_saves').first('etag')).toBe(tag)
  })

  it('keeps players apart', async () => {
    const other = new Browser()
    vi.restoreAllMocks()
    await signIn(other, undefined, { sub: 'google-2' })
    await put(player, 'fuhdev', { aura: 1 })
    expect((await other.send('/api/saves/fuhdev')).status).toBe(204)
    await other.send('/api/saves/fuhdev', { method: 'DELETE' })
    expect((await player.send('/api/saves/fuhdev')).status).toBe(200)
  })
})

describe('what a save may be', () => {
  it('takes 256 KB and refuses one byte more', async () => {
    const room = 256 * 1024 - JSON.stringify({ schemaVersion: 1, payload: '' }).length
    expect((await put(player, 'fuhdev', 'x'.repeat(room))).status).toBe(200)
    const refused = await put(player, 'cyberworlds', 'x'.repeat(room + 1))
    expect(refused.status).toBe(413)
    expect(await refused.json()).toEqual({ error: 'too_large', limit: 262144 })
    expect((await player.send('/api/saves/cyberworlds')).status).toBe(204)
  })

  it.each([
    ['text that is not JSON', '{oops', 'bad_json'],
    ['a number that would be saved as null', '{"schemaVersion":1,"payload":{"score":1e999}}', 'bad_json'],
    ['a bare list', '[]', 'bad_json'],
    ['no payload', '{"schemaVersion":1}', 'missing_payload'],
    ['a schema version that is not a whole number', '{"schemaVersion":1.5,"payload":{}}', 'bad_schema_version'],
  ])('refuses %s', async (_, body, error) => {
    const response = await player.send('/api/saves/fuhdev', { method: 'PUT', body })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error })
  })

  it('bounds the stored copy even when short JSON exponents expand', async () => {
    const body = `{"schemaVersion":1,"payload":[${'1e20,'.repeat(13000)}0]}`
    expect((await player.send('/api/saves/fuhdev', { method: 'PUT', body })).status).toBe(413)
    expect((await player.send('/api/saves/fuhdev')).status).toBe(204)
  })

  it('refuses a game that is not in the catalog', async () => {
    const response = await put(player, 'half-life-3', {})
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'unknown_game' })
  })

  it.each([
    ['GET', '/api/saves'],
    ['GET', '/api/saves/fuhdev'],
    ['PUT', '/api/saves/fuhdev'],
    ['DELETE', '/api/saves/fuhdev'],
    ['POST', '/api/stats/fuhdev'],
  ])('refuses a signed-out %s %s', async (method, path) => {
    expect((await new Browser().send(path, { method })).status).toBe(401)
  })

  it.each([
    ['PUT', '/api/saves/fuhdev'],
    ['DELETE', '/api/saves/fuhdev'],
    ['POST', '/api/stats/fuhdev'],
  ])('refuses a %s to %s from another site even with the cookie', async (method, path) => {
    await put(player, 'fuhdev', { aura: 1 })
    expect((await player.send(path, { method, origin: 'https://evil.example' })).status).toBe(403)
    expect(await (await player.send('/api/saves/fuhdev')).json()).toMatchObject({ payload: { aura: 1 } })
  })
})

describe('play stats', () => {
  const play = (summary?: unknown) => player.send('/api/stats/cyberworlds', { method: 'POST', body: { summary } })

  it('isolates a corrupt summary from both listings and the next play', async () => {
    await play({ label: 'Started' })
    await env.DB.prepare("UPDATE play_stats SET summary_json = '{'").run()
    for (const path of ['/auth/session?include=saves', '/api/saves']) {
      expect(await (await player.send(path)).json()).toMatchObject({ games: [{ stats: { summary: null, sessions: 1 } }] })
    }
    expect(await (await play()).json()).toMatchObject({ sessions: 2, summary: null })
  })

  it('counts sessions and keeps the latest summary', async () => {
    await play({ label: '2 of 7 worlds', progress: 0.25 })
    await play({ label: '3 of 7 worlds', progress: 0.5 })
    const last = await play()
    expect(await last.json()).toEqual({
      lastPlayedAt: expect.any(Number),
      sessions: 3,
      summary: { label: '3 of 7 worlds', progress: 0.5 },
    })
  })

  it.each([
    ['no label', { progress: 0.5 }],
    ['an empty label', { label: '' }],
    ['a label over 60 characters', { label: 'x'.repeat(61) }],
    ['progress past the end', { label: 'Done', progress: 1.1 }],
  ])('refuses a summary with %s', async (_, summary) => {
    expect((await play(summary)).status).toBe(400)
  })

  it('refuses a summary too big to be one', async () => {
    expect((await play({ label: 'ok', extra: 'x'.repeat(1024) })).status).toBe(413)
  })

  it('lists every game with a save or a session, without the payloads', async () => {
    await put(player, 'fuhdev', { aura: 1 }, undefined, 8)
    await play({ label: '1 of 7 worlds' })
    const expectedGames = [
      { gameId: 'cyberworlds', save: null, stats: { lastPlayedAt: expect.any(Number), sessions: 1, summary: { label: '1 of 7 worlds' } } },
      { gameId: 'fuhdev', save: { schemaVersion: 8, updatedAt: expect.any(Number), etag: expect.any(String), bytes: 10, progress: null }, stats: null },
    ]
    expect(await (await player.send('/api/saves')).json()).toEqual({ games: expectedGames })
    expect(await (await player.send('/auth/session?include=saves')).json()).toEqual({
      authenticated: true,
      user: { id: expect.any(String), name: 'Player One', email: 'player@example.test', avatarUrl: 'https://example.test/a.png' },
      games: expectedGames,
    })
    expect(await (await new Browser().send('/auth/session?include=saves')).json()).toEqual({ authenticated: false })
  })
})

describe('progress in the list of saves', () => {
  const listed = async () => {
    const response = await player.send('/auth/session?include=saves')
    expect(response.status).toBe(200)
    const { games } = await response.json<{ games: { gameId: string; save: { progress: unknown } }[] }>()
    return Object.fromEntries(games.map(({ gameId, save }) => [gameId, save.progress]))
  }

  it('comes from each save itself, whatever the last session said', async () => {
    await put(player, 'nightline-90', { version: 2, best: { score: 9 }, career: { credits: 5, stars: { 'hub-0': 3, 'loop-1': 2 } } })
    await put(player, 'cyberworlds', { zenith: { awakened: true }, forge: { awakened: false } })
    await put(player, 'fuhdev', { 'fuhdev.ride.v1': { route: 1 }, 'fuhdev.ride.v1.2': { route: 5 }, 'fuhdev.slot': 1 })
    await put(player, 'wirt-dash', { best: { 1: 41.2 }, tapes: { 1: 'x'.repeat(100_000) }, scores: { 1: 5, 2: 0 } })
    await player.send('/api/stats/nightline-90', { method: 'POST', body: { summary: { label: '40 of 48 stars', progress: 0.8 } } })
    expect(await listed()).toEqual({
      'nightline-90': { label: '5 of 48 stars', progress: 5 / 48 },
      cyberworlds: { label: '1 of 7 worlds', progress: 1 / 7 },
      fuhdev: { label: 'Line 6 of 10', progress: 0.5 },
      'wirt-dash': { label: '2 of 10 tracks', progress: 0.2 },
    })
  })

  it('keeps both listings usable with malformed and partial game fields', async () => {
    await put(player, 'nightline-90', { career: { stars: { a: 2, b: -8, c: 1.5 } } })
    await put(player, 'cyberworlds', [{ awakened: true }])
    await put(player, 'fuhdev', { 'fuhdev.slot': { toString: null } })
    await put(player, 'wirt-dash', { best: [null, 2], scores: { 2: 0 } })
    expect(await listed()).toEqual({
      'nightline-90': { label: '2 of 48 stars', progress: 2 / 48 },
      cyberworlds: null,
      fuhdev: null,
      'wirt-dash': { label: '1 of 10 tracks', progress: 0.1 },
    })
    const list = await (await player.send('/api/saves')).json()
    expect(list).toMatchObject({ games: expect.arrayContaining([{ gameId: 'fuhdev', save: expect.objectContaining({ progress: null }), stats: null }]) })
  })

  it('follows a save that replaces another', async () => {
    const etag = await etagOf(await put(player, 'cyberworlds', { zenith: { awakened: true } }))
    await put(player, 'cyberworlds', { zenith: { awakened: true }, forge: { awakened: true } }, etag)
    expect(await listed()).toEqual({ cyberworlds: { label: '2 of 7 worlds', progress: 2 / 7 } })
  })

  it.each([
    ['nothing', 'null'],
    ['text', '"hello"'],
    ['a list', '[1,2]'],
    ['nested past what SQLite reads', '['.repeat(1500) + ']'.repeat(1500)],
  ])('is null for a save that is %s, and the player can still sign in', async (_, payload) => {
    for (const game of ['nightline-90', 'cyberworlds', 'fuhdev', 'wirt-dash']) {
      const body = `{"schemaVersion":1,"payload":${payload}}`
      expect((await player.send(`/api/saves/${game}`, { method: 'PUT', body })).status).toBe(200)
    }
    expect(await listed()).toEqual({ 'nightline-90': null, cyberworlds: null, fuhdev: null, 'wirt-dash': null })
  })
})
