import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Browser, freshDatabase, signIn } from './browser'

beforeEach(freshDatabase)
afterEach(() => vi.restoreAllMocks())

it('admits five simultaneous Google starts per IP per ten minutes and bounds cleanup', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(600_500)
  const start = (ip: string) => new Browser().send('/auth/google/start', { headers: { 'CF-Connecting-IP': ip } })
  const answers = await Promise.all(Array.from({ length: 6 }, () => start('192.0.2.1')))
  expect(answers.map(({ status }) => status).sort()).toEqual([302, 302, 302, 302, 302, 429])
  const refused = answers.find(({ status }) => status === 429)!
  expect(refused.headers.get('Retry-After')).toBe('600')
  expect(await refused.json()).toEqual({ error: 'rate_limited' })
  expect(await env.DB.prepare('SELECT COUNT(*) FROM oauth_states').first('COUNT(*)')).toBe(5)
  expect((await start('192.0.2.2')).status).toBe(302)

  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 17)
     INSERT INTO oauth_states SELECT CAST(i AS TEXT), '', '', 1 FROM n`,
  ).run()
  clock.mockReturnValue(1_200_000)
  expect((await start('192.0.2.1')).status).toBe(302)
  expect(await env.DB.prepare('SELECT COUNT(*) FROM oauth_states WHERE expires_at = 1').first('COUNT(*)')).toBe(1)
})

it('shares the write budget across games and sessions of one player, leaving reads and other players alone', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(600_000)
  const player = new Browser()
  const second = new Browser()
  const other = new Browser()
  await signIn(player)
  await signIn(second)
  await signIn(other, undefined, { sub: 'google-2' })

  const save = (browser: Browser) => browser.send('/api/saves/fuhdev', { method: 'PUT', body: { schemaVersion: 1, payload: { level: 1 } } })
  const play = () => second.send('/api/stats/cyberworlds', { method: 'POST', body: {} })
  for (let i = 0; i < 15; i++) {
    expect((await save(player)).status).toBe(200)
    expect((await play()).status).toBe(200)
  }
  clock.mockReturnValue(652_500)
  const { user } = await (await player.send('/auth/session')).json<{ user: { id: string } }>()
  const remove = () => player.send('/api/account', { method: 'DELETE', headers: { 'X-Kslop-User': user.id } })
  for (const response of [await save(player), await play(), await second.send('/api/saves/fuhdev', { method: 'DELETE' }), await remove()]) {
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('8')
  }
  expect((await player.send('/api/saves/fuhdev')).status).toBe(200)
  expect((await save(other)).status).toBe(200)
  clock.mockReturnValue(660_000)
  expect(await (await play()).json()).toMatchObject({ sessions: 16 })
  expect((await remove()).status).toBe(204)
  expect((await other.send('/api/saves/fuhdev')).status).toBe(200)
})
