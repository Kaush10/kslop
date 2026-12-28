import { readD1Migrations } from '@cloudflare/vitest-plugin'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare'
import { stripVTControlCharacters } from 'node:util'
import { API, expect, SITE, STORE, test } from './player'

test('Google failures redirect the browser safely and log only the exchange code', async ({ page }) => {
  // Isolate the token endpoint and capture workerd logs without a live Google client.
  const { outputFiles } = await build({ entryPoints: ['worker/src/index.ts'], bundle: true, write: false, format: 'esm' })
  const logs: string[] = []
  let status = 400
  const worker = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: outputFiles[0]!.text,
    compatibilityDate: '2026-12-01',
    bindings: { SESSION_SECRET: 'test', GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test', API_ORIGIN: API, ALLOWED_ORIGINS: SITE },
    d1Databases: ['DB'],
    outboundService: () => new Response('private upstream response', { status }),
    handleStructuredLogs: ({ message }) => logs.push(stripVTControlCharacters(message)),
  }))
  try {
    const db = await worker.getD1Database('DB')
    for (const { queries } of await readD1Migrations('worker/migrations')) await db.batch(queries.map((sql) => db.prepare(sql)))
    const origin = (await worker.ready).origin
    for (status of [400, 200]) {
      const start = await page.request.get(`${origin}/auth/google/start?return_to=${encodeURIComponent(STORE + 'saves/')}`, { maxRedirects: 0 })
      const state = new URL(start.headers().location!).searchParams.get('state')
      await page.goto(`${origin}/auth/google/callback?state=${state}&code=test`)
      await expect(page).toHaveURL(`${STORE}saves/`)
      await expect(page.getByRole('alert')).toHaveText('Google sign-in did not finish. Try it again.')
    }
    expect(logs).toEqual(['google_token_exchange_failed 400', 'google_token_exchange_failed'])
    expect(await db.prepare('SELECT COUNT(*) AS n FROM sessions').first('n')).toBe(0)
  } finally {
    await worker.dispose()
  }
})
