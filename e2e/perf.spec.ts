import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { agree, API, expect, getSave, keep, newName, putSave, shifted, signIn, STORE, test, watchShifts } from './player'

const GAME = `${STORE}a-game/`

test('production bundle, lazy chunk split, and hero preloads stay within budget', async ({}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'build artifact check only needs to run once')

  const sdkBuf = readFileSync(join(process.cwd(), 'packages/sdk/dist/kslop.js'))
  expect(gzipSync(sdkBuf, { level: 9 }).length).toBeLessThanOrEqual(8 * 1024)

  const assetsDir = join(process.cwd(), 'web/dist-e2e/assets')
  const files = readdirSync(assetsDir)
  const entryJs = files.find((name) => /^index-.*\.js$/.test(name))
  const previewJs = files.find((name) => /^Preview-.*\.js$/.test(name))
  const bundleJs = files.find((name) => /^BundlePanel-.*\.js$/.test(name))
  const diffJs = files.find((name) => /^Diff-.*\.js$/.test(name))
  const shortcutsJs = files.find((name) => /^Shortcuts-.*\.js$/.test(name))
  const lightboxJs = files.find((name) => /^Lightbox-.*\.js$/.test(name))
  const savesJs = files.find((name) => /^Saves-.*\.js$/.test(name))
  const gameJs = files.find((name) => /^GameView-.*\.js$/.test(name))
  const supportJs = files.find((name) => /^Support-.*\.js$/.test(name))
  const navJs = files.find((name) => /^nav-.*\.js$/.test(name))
  const sheets = files.filter((name) => name.endsWith('.css'))

  expect(entryJs).toBeTruthy()
  expect(previewJs).toBeTruthy()
  expect(bundleJs).toBeTruthy()
  expect(diffJs).toBeTruthy()
  expect(shortcutsJs).toBeTruthy()
  expect(lightboxJs).toBeTruthy()
  expect(savesJs).toBeTruthy()
  expect(gameJs).toBeTruthy()
  expect(supportJs).toBeTruthy()
  expect(navJs).toBeTruthy()
  expect(sheets).toHaveLength(1)

  const entryJsBuf = readFileSync(join(assetsDir, entryJs!))
  const entryCssBuf = readFileSync(join(assetsDir, sheets[0]!))
  expect(entryJsBuf.length).toBeLessThanOrEqual(230 * 1024)
  expect(gzipSync(entryJsBuf, { level: 9 }).length).toBeLessThanOrEqual(72 * 1024)
  expect(gzipSync(readFileSync(join(assetsDir, gameJs!)), { level: 9 }).length).toBeLessThanOrEqual(6 * 1024)
  expect(gzipSync(readFileSync(join(assetsDir, savesJs!)), { level: 9 }).length).toBeLessThanOrEqual(8 * 1024)
  expect(gzipSync(readFileSync(join(assetsDir, diffJs!)), { level: 9 }).length).toBeLessThanOrEqual(2 * 1024)
  expect(gzipSync(readFileSync(join(assetsDir, shortcutsJs!)), { level: 9 }).length).toBeLessThanOrEqual(1.5 * 1024)
  expect(gzipSync(readFileSync(join(assetsDir, lightboxJs!)), { level: 9 }).length).toBeLessThanOrEqual(1.75 * 1024)
  expect(gzipSync(readFileSync(join(assetsDir, bundleJs!)), { level: 9 }).length).toBeLessThanOrEqual(2 * 1024)
  expect(gzipSync(entryCssBuf, { level: 9 }).length).toBeLessThanOrEqual(6 * 1024)

  for (const id of ['nightline-90', 'cyberworlds', 'fuhdev', 'wirt-dash']) {
    const html = readFileSync(join(process.cwd(), `web/dist-e2e/games/${id}/index.html`), 'utf8')
    expect(html).toContain(`rel="preload" as="image"`)
    expect(html).toContain(`${id}-hero-1200.webp 1200w`)
    expect(html).toContain(`fetchpriority="high"`)
    expect(html).toContain(`rel="modulepreload" crossorigin href="/kslop/assets/${gameJs}"`)
    expect(html).not.toContain(lightboxJs!)
  }
  const page = (path: string) => readFileSync(join(process.cwd(), 'web/dist-e2e', path, 'index.html'), 'utf8')
  expect(page('')).toContain(`href="/kslop/assets/${sheets[0]}"`)
  expect(page('saves')).toContain(`rel="modulepreload" crossorigin href="/kslop/assets/${savesJs}"`)
  expect(page('saves')).toContain(`rel="modulepreload" crossorigin href="/kslop/assets/${previewJs}"`)
  expect(page('saves')).not.toContain(bundleJs!)
  expect(page('saves')).not.toContain(diffJs!)
  expect(page('saves')).not.toContain(shortcutsJs!)
  expect(page('support')).toContain(`rel="modulepreload" crossorigin href="/kslop/assets/${supportJs}"`)
  expect(page('')).not.toContain('modulepreload')
  expect(page('')).not.toContain(diffJs!)
  expect(page('')).not.toContain(shortcutsJs!)
})

test('storefront routes avoid hero over-fetching, redundant API round-trips, and layout shifts', async ({ page, browserName, viewport }) => {
  const syncedSave = { v: 1, money: 45200, career: { stars: { 'hub-0': 3 } } }
  const cloudOnlySave = { zenith: { awakened: true } }

  await signIn(page, newName())
  await putSave(page, 'nightline-90', syncedSave)
  await putSave(page, 'cyberworlds', cloudOnlySave)
  await page.goto('about:blank')

  await page.addInitScript((saveText) => {
    localStorage.setItem('nightline90', saveText)
    const w = window as unknown as { __cls?: number }
    w.__cls = 0
    if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('layout-shift')) {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & { value?: number; hadRecentInput?: boolean })[]) {
          if (!entry.hadRecentInput && entry.value) w.__cls = (w.__cls ?? 0) + entry.value
        }
      }).observe({ type: 'layout-shift', buffered: true })
    }
  }, JSON.stringify(syncedSave))

  const apiRequests: string[] = []
  const heroRequests: string[] = []
  page.on('request', (request) => {
    const url = request.url()
    if (url.startsWith(API)) apiRequests.push(`${request.method()} ${new URL(url).pathname}${new URL(url).search}`)
    if (/-hero-(1200|2400)\.webp$/.test(url)) heroRequests.push(new URL(url).pathname)
  })

  // 1. Home: single session+saves request, only 1 hero fetched on cold load, 1200w on phone.
  await page.goto(STORE, { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { level: 1, name: 'NIGHTLINE 90' })).toBeVisible()
  expect(apiRequests).toEqual(['GET /auth/session?include=saves'])
  expect(heroRequests).toHaveLength(1)
  if ((viewport?.width ?? 1440) <= 640) {
    expect(heroRequests[0]).toContain('-hero-1200.webp')
  }
  if (browserName === 'chromium') {
    expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThanOrEqual(0.01)
  }

  // 2. Game view: single session+saves request, high-priority hero, zero layout shift.
  apiRequests.length = 0
  await page.goto(`${STORE}games/nightline-90/`, { waitUntil: 'networkidle' })
  await expect(page.locator('.banner .stage img.on')).toHaveAttribute('fetchpriority', 'high')
  expect(apiRequests).toEqual(['GET /auth/session?include=saves'])
  if (browserName === 'chromium') {
    expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThanOrEqual(0.01)
  }

  // 3. Saves view: synced save reads from verified local copy (0 extra GETs); cloud-only save caches by ETag.
  apiRequests.length = 0
  await page.goto(`${STORE}saves/#nightline-90`, { waitUntil: 'networkidle' })
  await expect(page.getByRole('tabpanel')).toContainText('45200')
  expect(apiRequests).toEqual(['GET /auth/session?include=saves'])
  if (browserName === 'chromium') {
    expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThanOrEqual(0.01)
  }

  // Open Cyberworlds (cloud-only -> 1 GET), switch back to NIGHTLINE 90 (verified -> 0 GETs), then Cyberworlds again (cached -> 0 GETs).
  apiRequests.length = 0
  await page.locator('.slot').filter({ hasText: 'Cyberworlds' }).click()
  await expect(page.getByRole('tabpanel')).toContainText('"awakened": true')
  expect(apiRequests.filter((line) => line === 'GET /api/saves/cyberworlds')).toHaveLength(1)

  await page.locator('.slot').filter({ hasText: 'NIGHTLINE' }).click()
  await expect(page.getByRole('tabpanel')).toContainText('45200')
  await page.locator('.slot').filter({ hasText: 'Cyberworlds' }).click()
  await expect(page.getByRole('tabpanel')).toContainText('"awakened": true')
  expect(apiRequests.filter((line) => line === 'GET /api/saves/cyberworlds')).toHaveLength(1)
})

test('SDK uses ETag/304 on unchanged rechecks, picks up remote edits on 200, and keeps shared devices isolated', async ({ page }) => {
  const playerA = newName()
  const playerB = newName()

  await signIn(page, playerA, GAME)
  await page.waitForFunction(() => (window as unknown as { kslop?: unknown }).kslop)
  await page.keyboard.press('Space')
  await page.evaluate(() => (window as unknown as { kslop: { sync(): Promise<void> } }).kslop.sync())
  const first = await getSave(page, 'wirt-dash')
  expect(first?.payload).toEqual({ coins: 1 })

  const getResponses: { status: number; ifNoneMatch: string | null }[] = []
  page.on('response', (response) => {
    if (response.request().method() === 'GET' && response.url().endsWith('/api/saves/wirt-dash')) {
      getResponses.push({
        status: response.status(),
        ifNoneMatch: response.request().headers()['if-none-match'] ?? null,
      })
    }
  })

  // Reloading when cloud has not moved sends a single conditional GET and hits the Worker 304 fast path.
  await page.reload()
  await page.waitForFunction(() => (window as unknown as { kslop?: unknown }).kslop)
  await expect(page.locator('#score')).toHaveText('1 coins')
  expect(getResponses).toEqual([{ status: 304, ifNoneMatch: `"${first!.etag}"` }])

  // When another device updates the cloud save, conditional GET returns 200 and adopts the newer save.
  await putSave(page, 'wirt-dash', { coins: 9 }, first!.etag)
  const beforeUpdate = getResponses.length
  await page.reload()
  await page.waitForFunction(() => (window as unknown as { kslop?: unknown }).kslop)
  await expect(page.locator('#score')).toHaveText('9 coins')
  expect(getResponses.slice(beforeUpdate).some((r) => r.status === 200)).toBe(true)

  // Shared-device switch to Player B must not send Player A's If-None-Match or overwrite Player B's empty slot.
  await page.getByRole('button', { name: playerA }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()

  const beforeSwitch = getResponses.length
  await signIn(page, playerB, GAME)
  await page.waitForFunction(() => (window as unknown as { kslop?: unknown }).kslop)
  await expect(page.getByRole('dialog', { name: 'Which save do you want to keep?' })).toBeVisible()
  expect(getResponses.slice(beforeSwitch).at(-1)).toEqual({ status: 204, ifNoneMatch: null })
  expect(await getSave(page, 'wirt-dash')).toBeNull()
})

test('lazy chunk transitions stay warm across Library, GameView, and Saves while BundlePanel loads on demand', async ({ page }) => {
  await page.goto(STORE, { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { level: 1, name: 'NIGHTLINE 90' })).toBeVisible()

  const fetched: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'script') fetched.push(new URL(request.url()).pathname)
  })

  // Library -> GameView -> Saves -> Library reuses preloaded chunks without re-fetching them.
  await page.getByRole('link', { name: 'Details' }).click()
  await expect(page.getByRole('heading', { name: 'Controls' })).toBeVisible()
  await page.getByRole('navigation').getByRole('link', { name: 'Saves' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Saves' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'What you see in a game' })).toBeVisible()
  expect(fetched.filter((path) => /\/(GameView|Saves|BundlePanel|Diff|Shortcuts|Lightbox)-/.test(path))).toEqual([])

  // BundlePanel chunk loads on demand only when a bundle file is chosen.
  await page.getByLabel('File with every save').setInputFiles({
    name: 'kslop-saves-test.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ saves: { cyberworlds: { source: 'cloud', save: { zenith: { awakened: true } } } } })),
  })
  await expect(page.getByRole('region', { name: 'Saves to import' })).toBeVisible()
  expect(fetched.some((path) => /\/BundlePanel-/.test(path))).toBe(true)

  await page.getByRole('navigation').getByRole('link', { name: 'Library' }).click()
  await expect(page.getByRole('list', { name: 'Library' })).toBeVisible()
})

test('Diff and Shortcuts chunks load strictly on demand with zero CLS and no redundant API calls', async ({ page, browserName }) => {
  await watchShifts(page)
  await signIn(page, newName())
  await agree(page, 'nightline-90', 'nightline90', { version: 1, career: { credits: 10, stars: { 'hub-0': 1 } } })
  await keep(page, { nightline90: { version: 1, career: { credits: 40, stars: { 'hub-0': 3 } } } })

  await page.goto('about:blank')
  const scripts: string[] = []
  const apiRequests: string[] = []
  page.on('request', (request) => {
    const url = request.url()
    if (request.resourceType() === 'script') scripts.push(new URL(url).pathname)
    if (url.startsWith(API)) apiRequests.push(`${request.method()} ${new URL(url).pathname}${new URL(url).search}`)
  })

  // Cold Library load fetches neither Diff nor Shortcuts.
  await page.goto(STORE, { waitUntil: 'networkidle' })
  await expect(page.getByRole('heading', { level: 1, name: 'NIGHTLINE 90' })).toBeVisible()
  expect(scripts.filter((path) => /\/(Diff|Shortcuts)-/.test(path))).toEqual([])
  expect(apiRequests).toEqual(['GET /auth/session?include=saves'])

  // Opening Shortcuts via '?' fetches Shortcuts-*.js once, triggers 0 API calls, and stays CLS-free.
  apiRequests.length = 0
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toBeVisible()
  expect(scripts.filter((path) => /\/Shortcuts-/.test(path))).toHaveLength(1)
  expect(scripts.filter((path) => /\/Diff-/.test(path))).toEqual([])
  expect(apiRequests).toEqual([])
  if (browserName === 'chromium') expect(await shifted(page)).toBeLessThanOrEqual(0.01)

  // Closing and re-opening reuses the loaded Shortcuts chunk without another fetch.
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toBeHidden()
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()
  expect(scripts.filter((path) => /\/Shortcuts-/.test(path))).toHaveLength(1)

  // Cold Saves load with a diverged save still never fetches Diff-*.js until "See changes" is clicked.
  scripts.length = 0
  apiRequests.length = 0
  await page.goto(`${STORE}saves/#nightline-90`, { waitUntil: 'networkidle' })
  await expect(page.getByRole('region', { name: 'Sync' })).toContainText('This device has changed since the last sync.')
  expect(scripts.filter((path) => /\/(Diff|Shortcuts)-/.test(path))).toEqual([])
  expect(apiRequests.filter((line) => line === 'GET /api/saves/nightline-90')).toHaveLength(1)

  // Opening Compare fetches Diff-*.js once and reuses the cached cloud save (0 extra GETs).
  await page.getByRole('button', { name: 'See changes', exact: true }).click()
  await expect(page.getByRole('region', { name: 'What differs' })).toContainText('career › stars › hub-0')
  expect(scripts.filter((path) => /\/Diff-/.test(path))).toHaveLength(1)
  expect(apiRequests.filter((line) => line === 'GET /api/saves/nightline-90')).toHaveLength(1)
  if (browserName === 'chromium') expect(await shifted(page)).toBeLessThanOrEqual(0.01)

  // Hiding and re-opening Compare makes zero extra script or API requests.
  await page.getByRole('button', { name: 'Hide changes', exact: true }).click()
  await page.getByRole('button', { name: 'See changes', exact: true }).click()
  await expect(page.getByRole('region', { name: 'What differs' })).toContainText('career › stars › hub-0')
  expect(scripts.filter((path) => /\/Diff-/.test(path))).toHaveLength(1)
  expect(apiRequests.filter((line) => line === 'GET /api/saves/nightline-90')).toHaveLength(1)
})
