import type { Page } from '@playwright/test'
import type { GameRecord, KslopClient } from 'kslop'
import { allowConsole, API, expect, expectNoSidewaysScroll, getSave, newName, putSave, signIn, silence, SITE, STORE, test } from './player'

/** `game.html`, loading the SDK file a game would ship, from the same origin as the storefront. */
const GAME = `${STORE}a-game/`

declare global {
  interface Window {
    kslop: KslopClient<{ coins: number }>
  }
}

const score = (page: Page) => page.locator('#score')
const chooser = (page: Page) => page.getByRole('dialog', { name: 'Which save do you want to keep?' })
const deviceCoins = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem('tiny-game')!) as { coins: number }).coins)
const cloudCoins = async (page: Page) => (await getSave(page, 'wirt-dash'))?.payload
const syncNow = (page: Page) => page.evaluate(() => window.kslop.sync())
const status = (page: Page) => page.evaluate(() => window.kslop.state.status)

/** Opens the game, signed in if there is a name, and waits until it takes input. */
async function open(page: Page, name?: string) {
  if (name) await signIn(page, name, GAME)
  else await page.goto(GAME)
  await page.waitForFunction(() => window.kslop)
}

async function reopen(page: Page) {
  await page.reload()
  await page.waitForFunction(() => window.kslop)
}

async function earn(page: Page, coins: number) {
  for (let i = 0; i < coins; i++) await page.keyboard.press('Space')
}

/** Leaves 3 coins on this device and 10 in the cloud, both changed since they last agreed on 1. */
async function moveApart(page: Page) {
  await open(page, newName())
  await earn(page, 1)
  await syncNow(page)
  expect(await cloudCoins(page)).toEqual({ coins: 1 })
  await putSave(page, 'wirt-dash', { coins: 10 }, (await getSave(page, 'wirt-dash'))!.etag)
  await earn(page, 2)
  await syncNow(page)
  await expect(chooser(page)).toBeVisible()
}

test('a guest plays offline and keeps the save across a reload', async ({ page, context }) => {
  await open(page)
  await expect(score(page)).toHaveText('0 coins')
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()

  await context.setOffline(true)
  await earn(page, 3)
  await expect(score(page)).toHaveText('3 coins')
  expect(await deviceCoins(page)).toBe(3)

  await context.setOffline(false)
  await reopen(page)
  await expect(score(page)).toHaveText('3 coins')
  expect(await status(page)).toBe('guest')
})

test('signing in sends the guest save up, and a second device picks it up', async ({ page, browser }) => {
  const name = newName()
  await open(page)
  await earn(page, 4)

  await open(page, name)
  await expect(page.getByRole('button', { name })).toBeVisible()
  await expect(score(page)).toHaveText('4 coins')
  await expect.poll(() => cloudCoins(page)).toEqual({ coins: 4 })

  const other = await browser.newContext()
  await other.addInitScript(silence)
  const phone = await other.newPage()
  await open(phone, name)
  await expect(score(phone)).toHaveText('4 coins')
  await other.close()
})

test('saves made while signed in and offline go up when the connection returns', async ({ page, context }) => {
  await open(page, newName())
  await earn(page, 1)
  await syncNow(page)
  expect(await cloudCoins(page)).toEqual({ coins: 1 })

  await context.setOffline(true)
  await earn(page, 2)
  await syncNow(page)
  expect(await status(page)).toBe('offline')
  await expect(score(page)).toHaveText('3 coins')

  await context.setOffline(false)
  await expect.poll(() => cloudCoins(page)).toEqual({ coins: 3 })
  expect(await status(page)).toBe('synced')
})

test('leaving mid-game sends the last save and the session, and coming back finds nothing to ask', async ({ page }) => {
  await open(page, newName())
  await earn(page, 1)
  await syncNow(page)
  expect(await cloudCoins(page)).toEqual({ coins: 1 })
  // Well inside the wait between uploads.
  await earn(page, 2)
  await page.goto(STORE)
  await expect.poll(() => cloudCoins(page)).toEqual({ coins: 3 })
  // The Library reads progress out of the save, and this one is not a real Wirt Dash save. The session itself went up all the same.
  const session = async () => ((await (await page.request.get(`${API}/api/saves`)).json()) as { games: GameRecord[] }).games[0]!.stats
  await expect.poll(session).toMatchObject({ sessions: 1, summary: { label: '3 coins' } })

  await page.goto(GAME)
  await expect(score(page)).toHaveText('3 coins')
  await expect.poll(() => status(page)).toBe('synced')
  await expect(chooser(page)).toHaveCount(0)
})

test('a conflict leaves the game running and changes nothing until the player chooses', async ({ page }, info) => {
  await moveApart(page)
  await expect(chooser(page)).toContainText('10 coins')
  await expect(chooser(page)).toContainText('3 coins')
  await expectNoSidewaysScroll(page)
  await page.waitForTimeout(300)
  await page.screenshot({ path: `test-results/screens/sdk-conflict-${info.project.name}.png` })

  await earn(page, 1)
  await expect(score(page)).toHaveText('4 coins')
  expect(await cloudCoins(page)).toEqual({ coins: 10 })
})

test('keeping the cloud save restarts the game on it', async ({ page }) => {
  await moveApart(page)
  await chooser(page).getByRole('button', { name: 'Keep cloud save' }).click()
  await expect(score(page)).toHaveText('10 coins')
  await expect(chooser(page)).toBeHidden()
  expect(await deviceCoins(page)).toBe(10)
  expect(await cloudCoins(page)).toEqual({ coins: 10 })
})

test('uploading the local save replaces the cloud one', async ({ page }) => {
  await moveApart(page)
  await chooser(page).getByRole('button', { name: 'Upload local save' }).click()
  await expect(chooser(page)).toBeHidden()
  await expect.poll(() => cloudCoins(page)).toEqual({ coins: 3 })
  await expect(score(page)).toHaveText('3 coins')
})

test('deciding later keeps both, and the badge asks again', async ({ page }, info) => {
  await moveApart(page)
  await chooser(page).getByRole('button', { name: 'Keep local and decide later' }).click()
  await expect(chooser(page)).toBeHidden()
  expect(await deviceCoins(page)).toBe(3)
  expect(await cloudCoins(page)).toEqual({ coins: 10 })

  await reopen(page)
  await expect.poll(() => status(page)).toBe('conflict')
  await expect(chooser(page)).toBeHidden()
  await page.getByRole('button', { name: /^player-/ }).click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `test-results/screens/sdk-badge-${info.project.name}.png` })
  await page.getByRole('button', { name: 'Choose a save' }).click()
  await expect(chooser(page).getByRole('button', { name: 'Keep cloud save' })).toBeFocused()
  // The game does not hear keys meant for the chooser.
  await page.keyboard.press('Escape')
  await expect(chooser(page)).toBeHidden()
  await expect(score(page)).toHaveText('3 coins')
})

test('signing out leaves the save on the device and the cloud copy alone', async ({ page }) => {
  await open(page, newName())
  await earn(page, 2)
  // Left alone, a save goes up within the 5 seconds the SDK keeps between uploads.
  await expect.poll(() => cloudCoins(page), { timeout: 10_000 }).toEqual({ coins: 2 })

  await page.getByRole('button', { name: /^player-/ }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  expect(await deviceCoins(page)).toBe(2)

  await earn(page, 1)
  await reopen(page)
  await expect(score(page)).toHaveText('3 coins')
  expect(await status(page)).toBe('guest')
})

test('shared-device empty-slot isolation blocks automatic upload and requires explicit import', async ({ page, browser }) => {
  const playerA = newName()
  const playerB = newName()

  await open(page, playerA)
  await earn(page, 4)
  await syncNow(page)
  expect(await cloudCoins(page)).toEqual({ coins: 4 })

  await page.getByRole('button', { name: playerA }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()

  // Player B signs in on the same browser with an empty cloud slot.
  await open(page, playerB)
  await expect(chooser(page)).toBeVisible()
  await expect(chooser(page)).toContainText(`Import it into ${playerB} or keep it separate.`)
  await expect(chooser(page)).toContainText('No cloud save yet')
  await expect(chooser(page)).toContainText('4 coins')
  expect(await getSave(page, 'wirt-dash')).toBeNull()
  expect(await status(page)).toBe('conflict')

  // Keeping separate leaves local progress untouched and pauses uploads across play and reload.
  await chooser(page).getByRole('button', { name: 'Keep separate' }).click()
  await expect(chooser(page)).toBeHidden()
  await earn(page, 1)
  await expect(score(page)).toHaveText('5 coins')
  await syncNow(page)
  expect(await getSave(page, 'wirt-dash')).toBeNull()
  expect(await status(page)).toBe('conflict')

  await reopen(page)
  await expect.poll(() => status(page)).toBe('conflict')
  await expect(chooser(page)).toBeHidden()
  await expect(score(page)).toHaveText('5 coins')
  expect(await getSave(page, 'wirt-dash')).toBeNull()

  // Explicit import uploads only for Player B and leaves Player A's cloud save intact.
  await page.getByRole('button', { name: playerB }).click()
  await page.getByRole('button', { name: 'Choose a save' }).click()
  await expect(chooser(page)).toBeVisible()
  await chooser(page).getByRole('button', { name: 'Import save' }).click()
  await expect(chooser(page)).toBeHidden()
  await expect.poll(() => status(page)).toBe('synced')
  expect(await cloudCoins(page)).toEqual({ coins: 5 })

  const checkA = await browser.newContext()
  await checkA.addInitScript(silence)
  const pageA = await checkA.newPage()
  await signIn(pageA, playerA, STORE)
  expect(await cloudCoins(pageA)).toEqual({ coins: 4 })
  await checkA.close()
})

test('shared-device populated-slot isolation protects the incoming account cloud save', async ({ page, browser }) => {
  const playerA = newName()
  const playerB = newName()

  // Seed Player B's cloud save from another browser context.
  const seedB = await browser.newContext()
  await seedB.addInitScript(silence)
  const pageB = await seedB.newPage()
  await signIn(pageB, playerB, STORE)
  await putSave(pageB, 'wirt-dash', { coins: 10 })
  await seedB.close()

  // Player A saves on this device and signs out.
  await open(page, playerA)
  await earn(page, 4)
  await syncNow(page)
  expect(await cloudCoins(page)).toEqual({ coins: 4 })
  await page.getByRole('button', { name: playerA }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()

  // Player B signs in on this same browser: cloud save is untouched and chooser asks explicitly.
  await open(page, playerB)
  await expect(chooser(page)).toBeVisible()
  await expect(chooser(page)).toContainText(`Import it into ${playerB} or keep it separate.`)
  await expect(chooser(page)).toContainText('10 coins')
  await expect(chooser(page)).toContainText('4 coins')
  expect(await cloudCoins(page)).toEqual({ coins: 10 })

  await chooser(page).getByRole('button', { name: 'Keep separate' }).click()
  await expect(chooser(page)).toBeHidden()
  await earn(page, 1)
  await syncNow(page)
  expect(await deviceCoins(page)).toBe(5)
  expect(await cloudCoins(page)).toEqual({ coins: 10 })

  // Choosing the cloud save replaces the local save and resumes sync for Player B.
  await page.getByRole('button', { name: playerB }).click()
  await page.getByRole('button', { name: 'Choose a save' }).click()
  await chooser(page).getByRole('button', { name: 'Keep cloud save' }).click()
  await expect(score(page)).toHaveText('10 coins')
  await expect.poll(() => status(page)).toBe('synced')
  expect(await deviceCoins(page)).toBe(10)
  expect(await cloudCoins(page)).toEqual({ coins: 10 })
})

test('cross-tab session switch blocks stale writes via X-Kslop-User and revalidates on focus', async ({ page, context }) => {
  allowConsole(page, /status of 401/)
  const playerA = newName()
  const playerB = newName()

  await open(page, playerA)
  await earn(page, 2)
  await syncNow(page)
  expect(await cloudCoins(page)).toEqual({ coins: 2 })
  const userIdA = await page.evaluate(() => window.kslop.state.user!.id)

  // Another window in the same browser switches the session cookie to Player B without touching game storage.
  const switched = await context.request.get(`${API}/auth/mock/start?as=${playerB}&return_to=${encodeURIComponent(STORE)}`, {
    maxRedirects: 0,
  })
  expect(switched.status()).toBe(302)

  const seenPut: { expectedUser: string | null; status: number }[] = []
  page.on('response', (response) => {
    if (response.request().method() === 'PUT' && response.url().endsWith('/api/saves/wirt-dash')) {
      seenPut.push({
        expectedUser: response.request().headers()['x-kslop-user'] ?? null,
        status: response.status(),
      })
    }
  })

  // Stale Tab 1 writes before any focus/storage event arrives: Worker rejects with 401 on X-Kslop-User mismatch.
  await page.evaluate(async () => {
    window.kslop.save({ coins: 7 })
    await window.kslop.sync()
  })
  await expect.poll(() => seenPut.length).toBe(1)
  expect(seenPut[0]).toEqual({ expectedUser: userIdA, status: 401 })
  expect(await status(page)).toBe('guest')
  expect(await deviceCoins(page)).toBe(7)
  expect(await getSave(page, 'wirt-dash')).toBeNull()

  // Focus revalidation discovers Player B and prompts instead of uploading Player A's save.
  await page.evaluate(() => dispatchEvent(new Event('focus')))
  await expect.poll(() => status(page)).toBe('conflict')
  await expect(chooser(page)).toBeVisible()
  await expect(chooser(page)).toContainText(`Import it into ${playerB} or keep it separate.`)
  expect(await getSave(page, 'wirt-dash')).toBeNull()
})

test('cross-tab storage switch cancels a queued save and keeps stale game memory isolated', async ({ page, context, browser }) => {
  const playerA = newName()
  const playerB = newName()

  const seedB = await browser.newContext()
  await seedB.addInitScript(silence)
  const pageB = await seedB.newPage()
  await signIn(pageB, playerB, STORE)
  await putSave(pageB, 'wirt-dash', { coins: 20 })
  await seedB.close()

  await open(page, playerA)
  await earn(page, 2)
  await syncNow(page)
  expect(await cloudCoins(page)).toEqual({ coins: 2 })

  let tab1Puts = 0
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().endsWith('/api/saves/wirt-dash')) tab1Puts += 1
  })

  // Queue a local save in Tab 1 (inside the 5s debounce window, not uploaded yet).
  await earn(page, 1)
  expect(await deviceCoins(page)).toBe(3)

  // Tab 2 signs in as Player B and keeps Player B's cloud save, firing a real cross-tab storage event.
  const tab2 = await context.newPage()
  await open(tab2, playerB)
  await expect(chooser(tab2)).toBeVisible()
  await chooser(tab2).getByRole('button', { name: 'Keep cloud save' }).click()
  await expect(score(tab2)).toHaveText('20 coins')

  // Tab 1 revalidates on the storage event, cancels its queued PUT, and stays in conflict for Player B.
  await expect.poll(() => status(page)).toBe('conflict')
  expect(tab1Puts).toBe(0)
  expect(await cloudCoins(tab2)).toEqual({ coins: 20 })

  // Even if Tab 1's stale in-memory game saves again, Player B's cloud save is never overwritten.
  await page.evaluate(() => window.kslop.save({ coins: 4 }))
  await syncNow(page)
  expect(tab1Puts).toBe(0)
  expect(await cloudCoins(tab2)).toEqual({ coins: 20 })
  await tab2.close()
})

test('real Worker 429 rate limit with Retry-After keeps local saves intact without polling loops', async ({ page }) => {
  test.slow()
  allowConsole(page, /status of 429/)
  await open(page, newName())
  await earn(page, 1)
  await syncNow(page)
  expect(await cloudCoins(page)).toEqual({ coins: 1 })

  // Exhaust the real Worker's 30-write/minute bucket for this dedicated test user.
  const hitLimit = async () => {
    for (let i = 0; i < 65; i++) {
      const response = await page.request.post(`${API}/api/stats/wirt-dash`, {
        headers: { Origin: SITE },
        data: { summary: { label: '1 coin' } },
      })
      if (response.status() === 429) return response
      expect(response.status()).toBe(200)
    }
    throw new Error('Expected Worker write rate limit to trigger 429')
  }

  let limited = await hitLimit()
  let retryAfter = Number(limited.headers()['retry-after'])
  // Avoid flakiness if the fixed 60s window is about to roll over before the browser PUT runs.
  if (retryAfter <= 3) {
    await page.waitForTimeout((retryAfter + 1) * 1000)
    limited = await hitLimit()
    retryAfter = Number(limited.headers()['retry-after'])
  }
  expect(retryAfter).toBeGreaterThan(0)
  expect(limited.headers()['access-control-expose-headers']).toBe('Retry-After')
  expect(await limited.json()).toEqual({ error: 'rate_limited' })

  // Browser SDK hits the real Worker 429: stays playable, marks offline, keeps local save, and does not loop.
  let apiCalls = 0
  page.on('request', (request) => {
    if (request.url().startsWith(API)) apiCalls += 1
  })
  await earn(page, 2)
  await syncNow(page)
  expect(await status(page)).toBe('offline')
  await expect(score(page)).toHaveText('3 coins')
  expect(await deviceCoins(page)).toBe(3)
  expect(await cloudCoins(page)).toEqual({ coins: 1 })

  const callsAfterLimit = apiCalls
  await page.waitForTimeout(3500)
  expect(apiCalls).toBe(callsAfterLimit)
})

test('slow startup timeout and temporary 429 recover cleanly once the API answers again', async ({ page }) => {
  test.slow()
  allowConsole(page, /status of 429/)
  await open(page, newName())
  await earn(page, 2)
  await syncNow(page)
  expect(await cloudCoins(page)).toEqual({ coins: 2 })

  let stallActive = true
  let releaseStall!: () => void
  const stalled = new Promise<void>((resolve) => {
    releaseStall = resolve
  })
  const pendingAborts: Promise<void>[] = []
  await page.route(`${API}/auth/session`, async (route) => {
    if (!stallActive) return route.continue()
    const aborting = stalled.then(() => route.abort('internetdisconnected').catch(() => {}))
    pendingAborts.push(aborting)
    await aborting
  })
  const startedAt = Date.now()
  await reopen(page)
  expect(Date.now() - startedAt).toBeGreaterThanOrEqual(2200)
  await expect(score(page)).toHaveText('2 coins')
  expect(await status(page)).toBe('offline')

  // Player earns coins while stalled/offline, then hits a temporary 429, then recovers cleanly.
  await earn(page, 2)
  expect(await deviceCoins(page)).toBe(4)
  stallActive = false
  releaseStall()
  await Promise.all(pendingAborts)
  await page.unroute(`${API}/auth/session`)

  await page.route(`${API}/api/saves/wirt-dash`, (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': '30',
            'Access-Control-Allow-Origin': SITE,
            'Access-Control-Allow-Credentials': 'true',
            'Access-Control-Expose-Headers': 'Retry-After',
          },
          body: JSON.stringify({ error: 'rate_limited' }),
        })
      : route.continue(),
  )
  await syncNow(page)
  expect(await status(page)).toBe('offline')
  expect(await deviceCoins(page)).toBe(4)

  await page.unroute(`${API}/api/saves/wirt-dash`)
  await syncNow(page)
  expect(await status(page)).toBe('synced')
  expect(await cloudCoins(page)).toEqual({ coins: 4 })
})

test('the badge reports a failed sign-out and lets the player retry', async ({ page, isMobile }) => {
  const name = newName()
  await open(page, name)
  await expect.poll(() => status(page)).toBe('synced')
  await page.route(`${API}/auth/logout`, (route) => route.fulfill({
    status: 503,
    headers: { 'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Credentials': 'true' },
  }), { times: 1 })
  const badge = page.getByRole('button', { name })
  if (isMobile) await badge.tap()
  else await badge.click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('alert')).toContainText('Could not confirm sign-out')
  await expect(badge).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('stale If-Match and If-None-Match recover cleanly when the cloud moves again during a conflict', async ({ page }) => {
  const seen: { method: string; status: number }[] = []
  page.on('response', (response) => {
    if (response.url().endsWith('/api/saves/wirt-dash')) {
      seen.push({ method: response.request().method(), status: response.status() })
    }
  })

  await moveApart(page)
  await expect(chooser(page)).toContainText('10 coins')
  await expect(chooser(page)).toContainText('3 coins')

  // Cloud moves again before "Keep cloud save": conditional GET returns 200 and refreshes the dialog instead of applying stale 10.
  await putSave(page, 'wirt-dash', { coins: 15 }, (await getSave(page, 'wirt-dash'))!.etag)
  const beforeKeep = seen.length
  await chooser(page).getByRole('button', { name: 'Keep cloud save' }).click()
  await expect(chooser(page)).toContainText('15 coins')
  expect(await deviceCoins(page)).toBe(3)
  expect(seen.slice(beforeKeep).some((r) => r.method === 'GET' && r.status === 200)).toBe(true)

  // Cloud moves again before "Upload local save": stale If-Match gets 409 and refreshes the dialog without clobbering 20.
  await putSave(page, 'wirt-dash', { coins: 20 }, (await getSave(page, 'wirt-dash'))!.etag)
  const beforeUpload = seen.length
  await chooser(page).getByRole('button', { name: 'Upload local save' }).click()
  await expect(chooser(page)).toContainText('20 coins')
  expect(await cloudCoins(page)).toEqual({ coins: 20 })
  expect(seen.slice(beforeUpload).some((r) => r.method === 'PUT' && r.status === 409)).toBe(true)

  // Now the shown ETag matches the cloud, so uploading succeeds with 200.
  await chooser(page).getByRole('button', { name: 'Upload local save' }).click()
  await expect(chooser(page)).toBeHidden()
  await expect.poll(() => status(page)).toBe('synced')
  expect(await cloudCoins(page)).toEqual({ coins: 3 })
})
