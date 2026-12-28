import type { Page } from '@playwright/test'
import { agree, allowConsole, API, expect, expectNoSidewaysScroll, getSave, hold, keep, newName, postStats, putSave, shifted, signIn, STORE, test, watchShifts } from './player'

const HOUR = 3_600_000
const night = (stars: Record<string, number>, rest: object = {}) => ({ version: 1, career: { credits: 10, stars }, ...rest })

const sync = (page: Page) => page.getByRole('region', { name: 'Sync' })
const reading = (page: Page, name: string) => sync(page).locator('.compare > div').filter({ hasText: name })
const differs = (page: Page) => page.getByRole('region', { name: 'What differs' })
const kinds = (page: Page) => differs(page).getByRole('group', { name: 'Show' }).getByRole('button')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
/** What the two copies say at the top of being the later one. */
const newer = (page: Page) => page.getByRole('tab').locator('b')

async function openSaves(page: Page, hash: string) {
  await page.goto(`${STORE}saves/${hash}`)
  await expect(page.locator('.account')).toHaveAttribute('data-status', 'signed-in')
  await expect(page.getByRole('heading', { name: 'What you see in a game' })).toBeVisible()
}

/** Plays on here after the two agreed, `ms` after the cloud's copy was saved. */
async function playOn(page: Page, key: string, save: object, ms: number) {
  const { savedAt, note } = await page.evaluate((key) => {
    const note = JSON.parse(localStorage.getItem(`kslop.sync.${key}`)!)
    return { savedAt: Date.now(), note }
  }, key)
  await keep(page, { [key]: save, [`kslop.sync.${key}`]: { ...note, savedAt: savedAt + ms } })
}

test('a save played on here shows how far ahead it is, then each value that changed', async ({ page }, info) => {
  await signIn(page, newName())
  await agree(page, 'nightline-90', 'nightline90', night({ 'hub-0': 1 }))
  // The settings are this device's own, so they are not part of the difference.
  await playOn(page, 'nightline90', night({ 'hub-0': 3, 'hub-1': 10 }, { volume: 0.2 }), 2 * HOUR)

  const requests: string[] = []
  page.on('request', (request) => requests.push(new URL(request.url()).pathname))
  let answer = () => {}
  const asked = new Promise<void>((resolve) => (answer = resolve))
  await page.route(`${API}/api/saves/nightline-90`, async (route) => {
    await asked
    await route.continue()
  })
  await openSaves(page, '#nightline-90')
  await expect(sync(page)).toContainText('This device has changed since the last sync.')
  await expect(reading(page, 'Progress')).toContainText('This device is 25% further')
  await expect(reading(page, 'Progress')).toContainText('Cloud: 1 of 48 stars')
  await expect(reading(page, 'Progress')).toContainText('This device: 13 of 48 stars')
  await expect(reading(page, 'Saved')).toContainText('This device is 2 hours newer')
  await expect(page.getByRole('tab', { name: /^This device 2 hours newer/ })).toBeVisible()
  await expect(newer(page)).toHaveCount(1)
  // A phone has no room for it beside the name. The memory cards stay level all the same.
  expect(new Set(await page.locator('.sides .meter').evaluateAll((meters) => meters.map((meter) => meter.getBoundingClientRect().y))).size).toBe(1)
  await expect(reading(page, 'Synced size')).toContainText('This device is 11 bytes larger')
  expect(requests.filter((path) => path.includes('/Diff-'))).toEqual([])

  const see = button(page, 'See changes')
  await see.scrollIntoViewIfNeeded()
  const before = await see.boundingBox()
  // The cloud copy is still on its way to the panel above. Both wait for the same answer.
  await see.click()
  await expect(differs(page)).toBeVisible()
  answer()
  await expect(kinds(page)).toHaveText(['All 2', 'Changed 1', 'Device only 1'])
  await expect(differs(page).getByRole('row')).toHaveText(['ValueCloudThis device', 'career › stars › hub-013', 'career › stars › hub-1Not there10'])
  await expect(button(page, 'Hide changes')).toHaveAttribute('aria-expanded', 'true')
  expect(await button(page, 'Hide changes').boundingBox()).toMatchObject({ x: before!.x, y: before!.y })
  expect(requests.filter((path) => path === '/api/saves/nightline-90')).toHaveLength(1)
  expect(requests.filter((path) => path.includes('/Diff-'))).toHaveLength(1)
  await expectNoSidewaysScroll(page)
  await page.unrouteAll({ behavior: 'wait' })
  await sync(page).screenshot({ path: `test-results/screens/compare-device-${info.project.name}.png`, scale: 'device' })

  // In the table the arrows scroll. On the key that opened it, they move.
  await differs(page).focus()
  await page.keyboard.press('ArrowDown')
  await expect(differs(page)).toBeFocused()
  await button(page, 'Hide changes').focus()
  await page.keyboard.press('Enter')
  await expect(differs(page)).toHaveCount(0)
  await expect(see).toBeFocused()
})

test('a save played on elsewhere says the cloud leads, and restoring it still asks first', async ({ page }) => {
  await signIn(page, newName())
  const etag = await agree(page, 'cyberworlds', 'cyberworlds.journey', { zenith: { awakened: true } })
  await playOn(page, 'cyberworlds.journey', { zenith: { awakened: true } }, -72 * HOUR)
  await putSave(page, 'cyberworlds', { zenith: { awakened: true }, forge: { awakened: true } }, etag)
  await openSaves(page, '#cyberworlds')
  await expect(sync(page)).toContainText('The cloud has changed since the last sync.')
  await expect(reading(page, 'Progress')).toContainText('Cloud is 14% further')
  await expect(reading(page, 'Saved')).toContainText('Cloud is 3 days newer')
  await expect(page.getByRole('tab', { name: /^Cloud 3 days newer/ })).toBeVisible()
  await expect(newer(page)).toHaveCount(1)
  await expect(reading(page, 'Synced size')).toContainText('Cloud is 26 bytes larger')
  await button(page, 'See changes').click()
  await expect(differs(page)).toContainText('1 only in the cloud')

  await button(page, 'Restore from cloud').click()
  await expect(page.getByRole('dialog', { name: 'Replace the Cyberworlds save on this device?' })).toBeVisible()
  await button(page, 'Replace save').click()
  await expect(page.getByText('Restored to this device.')).toBeVisible()
  await expect(sync(page)).toHaveCount(0)
  await expect(newer(page)).toHaveCount(0)
})

test('C opens and closes the comparison from anywhere on the page, and only where there is one', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a keyboard')
  await signIn(page, newName())
  await agree(page, 'cyberworlds', 'cyberworlds.journey', { zenith: { awakened: true } })
  await agree(page, 'nightline-90', 'nightline90', night({ 'hub-0': 1 }))
  await keep(page, { nightline90: night({ 'hub-0': 3, 'hub-1': 10 }) })
  await openSaves(page, '#nightline-90')

  // From the top of the page, all of it comes into view with the focus on its key.
  await page.evaluate(() => scrollTo(0, 0))
  await page.keyboard.press('c')
  await expect(button(page, 'Hide changes')).toBeFocused()
  await expect(kinds(page)).toHaveText(['All 2', 'Changed 1', 'Device only 1'])
  await expect(sync(page)).toBeInViewport({ ratio: 1 })

  // From inside the table, the focus is not lost with it.
  await differs(page).focus()
  await page.keyboard.press('Shift+C')
  await expect(differs(page)).toHaveCount(0)
  await expect(button(page, 'See changes')).toBeFocused()

  // Copying some text, or a key held down, is not asking for it. Nor is C over a question.
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Meta+c')
  await expect(differs(page)).toHaveCount(0)
  await page.keyboard.down('c')
  await page.keyboard.down('c')
  await page.keyboard.up('c')
  await expect(differs(page)).toBeVisible()
  await button(page, 'Upload to cloud').click()
  await expect(button(page, 'Keep cloud save')).toBeFocused()
  await page.keyboard.press('c')
  await expect(button(page, 'Keep cloud save')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(differs(page)).toBeVisible()

  // Copies that agree have nothing to compare.
  const synced = page.locator('.slot').filter({ hasText: 'Cyberworlds' })
  await synced.click()
  await expect(synced).toContainText('Synced')
  await synced.focus()
  await page.keyboard.press('c')
  await expect(synced).toBeFocused()
  await expect(differs(page)).toHaveCount(0)
})

test('Escape puts the comparison away before it leaves Saves, and the review with the focus goes first', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a keyboard')
  await signIn(page, newName())
  await agree(page, 'nightline-90', 'nightline90', night({ 'hub-0': 1 }))
  await keep(page, { nightline90: night({ 'hub-0': 3, 'hub-1': 10 }) })
  await openSaves(page, '#nightline-90')
  const see = button(page, 'See changes')
  const review = page.getByRole('region', { name: 'Saves to import' })
  const openReview = async () => {
    const saves = { 'nightline-90': { source: 'device', save: night({ 'hub-0': 2 }) } }
    await page.getByLabel('File with every save').setInputFiles({ name: 'saves.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ saves })) })
    await expect(button(page, 'Import 1 save')).toBeFocused()
  }

  // From its filter, its table, the key that opened it, and the bar at the top.
  for (const from of [button(page, 'Changed 1'), differs(page), button(page, 'Hide changes'), page.getByRole('navigation').getByRole('link', { name: 'Saves' })]) {
    await page.keyboard.press('c')
    await expect(kinds(page)).toHaveText(['All 2', 'Changed 1', 'Device only 1'])
    await from.focus()
    await page.keyboard.press('Escape')
    await expect(differs(page)).toHaveCount(0)
    await expect(see).toBeFocused()
    await expect(see).toHaveCSS('outline-style', 'solid')
    await expect(page).toHaveURL(`${STORE}saves/#nightline-90`)
  }

  await page.keyboard.press('c')
  await openReview()
  await page.keyboard.press('Escape')
  await expect(review).toHaveCount(0)
  await expect(button(page, 'Import bundle')).toBeFocused()
  await expect(differs(page)).toBeVisible()
  await openReview()
  await button(page, 'All 2').focus()
  // Held down, it closes one and no more.
  await page.keyboard.down('Escape')
  await page.keyboard.down('Escape')
  await page.keyboard.up('Escape')
  await expect(differs(page)).toHaveCount(0)
  await expect(see).toBeFocused()
  await expect(review).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(review).toHaveCount(0)

  // A comparison opened after the review still answers for its own focus.
  await openReview()
  await page.locator('.slot').filter({ hasText: 'Cyberworlds' }).click()
  await page.locator('.slot').filter({ hasText: 'NIGHTLINE' }).click()
  await see.press('Enter')
  await expect(differs(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(differs(page)).toHaveCount(0)
  await expect(see).toBeFocused()
  await expect(review).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(review).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(STORE)
})

test('C keeps the toggle above the tabs even when the changes do not fit', async ({ page, isMobile }) => {
  test.skip(isMobile, 'sets its own size')
  await page.setViewportSize({ width: 390, height: 360 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page, newName())
  await agree(page, 'nightline-90', 'nightline90', night({ x: 1 }))
  await keep(page, { nightline90: night({ x: 2 }) })
  await openSaves(page, '#nightline-90')

  const release = await hold(page, /\/Diff-/)
  await page.evaluate(() => scrollTo(0, 0))
  await page.keyboard.press('c')
  const toggle = button(page, 'Hide changes')
  await expect(toggle).toBeFocused()
  const rect = (await toggle.boundingBox())!
  expect(rect.y).toBeGreaterThanOrEqual(0)
  expect(rect.y + rect.height).toBeLessThan((await page.locator('.topbar nav').boundingBox())!.y)

  // Close, reopen and switch games while the first download is still in flight.
  await page.keyboard.press('c')
  await page.keyboard.press('c')
  await expect(toggle).toBeFocused()
  await page.locator('.slot').filter({ hasText: 'Cyberworlds' }).click()
  release()
  await page.locator('.slot').filter({ hasText: 'NIGHTLINE' }).click()
  await expect(button(page, 'See changes')).toBeVisible()
  await page.keyboard.press('c')
  await expect(differs(page)).toContainText('x12')
})

test('the saved times never contradict sync history or invent a missing date', async ({ page }) => {
  await signIn(page, newName())
  await agree(page, 'nightline-90', 'nightline90', night({ x: 1 }))
  await playOn(page, 'nightline90', night({ x: 2 }), -2 * HOUR)
  await openSaves(page, '#nightline-90')
  await expect(sync(page)).toContainText('This device has changed')
  await expect(newer(page)).toHaveCount(0)
  await expect(reading(page, 'Saved').locator('strong')).toHaveText('Not known')

  await page.route(`${API}/auth/session?*`, async (route) => {
    const response = await route.fetch()
    const session = await response.json()
    delete session.games[0].save.updatedAt
    await route.fulfill({ response, json: session })
  })
  await page.reload()
  await expect(reading(page, 'Saved')).toContainText('Cloud: Not known')
  await expect(newer(page)).toHaveCount(0)
})

test('copies that both moved on are compared, and the comparison never lets a stale choice through', async ({ page }, info) => {
  allowConsole(page, /status of 412/)
  await signIn(page, newName())
  const etag = await agree(page, 'nightline-90', 'nightline90', night({ 'hub-0': 1 }))
  await keep(page, { nightline90: night({ 'hub-0': 2 }, { cars: ['classic', 'coupe'] }) })
  await putSave(page, 'nightline-90', night({ 'hub-0': 2 }, { best: { score: 1200 } }), etag)
  await openSaves(page, '#nightline-90')
  await expect(sync(page)).toContainText('The two copies are different.')
  await expect(reading(page, 'Progress')).toContainText('The same')
  // This save was made by a game that keeps no time.
  await expect(reading(page, 'Saved')).toContainText('This device: Not known')
  await expect(newer(page)).toHaveCount(0)
  await button(page, 'See changes').click()
  await expect(kinds(page)).toHaveText(['All 2', 'Cloud only 1', 'Device only 1'])
  await expect(differs(page)).toContainText('best{"score":1200}Not there')
  await expect(differs(page)).toContainText('carsNot there["classic","coupe"]')
  await expectNoSidewaysScroll(page)
  await page.locator('.inspector').screenshot({ path: `test-results/screens/compare-apart-${info.project.name}.png`, scale: 'device' })

  // The cloud moves again while the player is reading.
  await button(page, 'Upload to cloud').click()
  const moved = night({ 'hub-0': 3 })
  await putSave(page, 'nightline-90', moved, (await getSave(page, 'nightline-90'))!.etag)
  await button(page, 'Replace cloud save').click()
  await expect(page.getByText('A save changed while you were choosing, so nothing was replaced.')).toBeVisible()
  expect((await getSave(page, 'nightline-90'))!.payload).toEqual(moved)
  // The open comparison follows the new cloud copy.
  await expect(differs(page)).toContainText('career › stars › hub-032')

  await button(page, 'Upload to cloud').click()
  await button(page, 'Replace cloud save').click()
  await expect(page.getByText('Uploaded to the cloud.')).toBeVisible()
  await expect(sync(page)).toHaveCount(0)
})

test('a comparison narrows to one kind of difference, and the arrows go in and out of its filter', async ({ page, isMobile }, info) => {
  await signIn(page, newName())
  const etag = await agree(page, 'nightline-90', 'nightline90', night({ 'hub-0': 1 }))
  await keep(page, { nightline90: night({ 'hub-0': 3 }, { cars: ['classic', 'coupe'], day: 4 }) })
  await putSave(page, 'nightline-90', night({ 'hub-0': 2 }, { best: { score: 1200 } }), etag)
  await openSaves(page, '#nightline-90')
  await button(page, 'See changes').click()
  await expect(kinds(page)).toHaveText(['All 4', 'Changed 1', 'Cloud only 1', 'Device only 2'])
  const rows = differs(page).locator('tbody tr')
  const [changed, cloud, device] = [['career › stars › hub-023'], ['best{"score":1200}Not there'], ['carsNot there["classic","coupe"]', 'dayNot there4']]
  for (const [name, expected] of [['Changed 1', changed], ['Cloud only 1', cloud], ['Device only 2', device], ['All 4', [...changed, ...cloud, ...device]]] as const) {
    const filter = button(page, name)
    await (isMobile ? filter.tap() : filter.click())
    await expect(filter).toHaveAttribute('aria-pressed', 'true')
    await expect(kinds(page).and(page.locator('[aria-pressed="true"]'))).toHaveCount(1)
    await expect(rows).toHaveText(expected)
  }
  await expectNoSidewaysScroll(page)
  expect(await differs(page).evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0)
  await sync(page).screenshot({ path: `test-results/screens/compare-filter-${info.project.name}.png`, scale: 'device' })
  if (isMobile) return

  await button(page, 'Hide changes').focus()
  await page.keyboard.press('ArrowDown')
  await expect(button(page, 'All 4')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(button(page, 'Cloud only 1')).toBeFocused()
  await expect(rows).toHaveText(cloud)
  await page.keyboard.press('End')
  await page.keyboard.press('End')
  await expect(button(page, 'Device only 2')).toBeFocused()
  await page.keyboard.press('Home')
  await page.keyboard.press('Home')
  await expect(button(page, 'All 4')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(button(page, 'Export JSON')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(button(page, 'All 4')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(button(page, 'Hide changes')).toBeFocused()

  // A newer save takes the filter away with the player on it. The focus stays in the box.
  await page.keyboard.press('ArrowDown')
  await expect(button(page, 'All 4')).toBeFocused()
  await putSave(page, 'nightline-90', night({ 'hub-0': 2 }), (await getSave(page, 'nightline-90'))!.etag)
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect(kinds(page)).toHaveText(['All 3', 'Changed 1', 'Device only 2'])
  await expect(differs(page)).toBeFocused()

  // Leaving from the filter starts the next page at its top.
  await button(page, 'Changed 1').focus()
  await page.getByRole('navigation').getByRole('link', { name: 'Library' }).evaluate((link: HTMLElement) => link.click())
  await expect(page).toHaveURL(STORE)
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

test('the filter keeps each name on one line and its counts in line, down to the narrowest phone', async ({ page, isMobile }) => {
  test.skip(isMobile, 'sets its own sizes')
  await signIn(page, newName())
  const many = (count: number, value: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`run-${i}`, value]))
  const etag = await agree(page, 'nightline-90', 'nightline90', night({ 'hub-0': 1 }))
  await keep(page, { nightline90: night(many(111, 1), { cars: ['classic', 'coupe'], day: 4 }) })
  await putSave(page, 'nightline-90', night(many(111, 2), { best: { score: 1200 } }), etag)
  await openSaves(page, '#nightline-90')
  await button(page, 'See changes').click()
  await expect(kinds(page)).toHaveText(['All 114', 'Changed 111', 'Cloud only 1', 'Device only 2'])
  await expect(kinds(page).first().locator('b')).toHaveCSS('font-variant-numeric', 'tabular-nums')
  const boxes = () => kinds(page).evaluateAll((pills) => pills.map((pill) => { const { x, width, height } = pill.getBoundingClientRect(); return [x, width, height] }))
  for (const width of [320, 390, 641, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await kinds(page).evaluateAll((pills) => pills.map((pill) => {
      const name = document.createRange()
      name.selectNode(pill.firstChild!)
      const words = name.getBoundingClientRect()
      const box = pill.getBoundingClientRect()
      return name.getClientRects().length === 1 && words.left >= box.left && words.right <= box.right
    })), `at ${width}px`).toEqual([true, true, true, true])
    expect(await differs(page).evaluate((box) => box.scrollWidth - box.clientWidth), `at ${width}px`).toBe(0)
    await expectNoSidewaysScroll(page)
    const before = await boxes()
    await button(page, 'Device only 2').click()
    await expect(button(page, 'Device only 2')).toHaveAttribute('aria-pressed', 'true')
    expect(await boxes(), `at ${width}px`).toEqual(before)
    await button(page, 'All 114').click()
  }
})

test('a comparison that cannot be read says so, and works when opened again', async ({ page }) => {
  allowConsole(page, /Failed to load resource|access control checks|ERR_FAILED/)
  await signIn(page, newName())
  await agree(page, 'nightline-90', 'nightline90', night({ 'hub-0': 1 }))
  await keep(page, { nightline90: night({ 'hub-0': 2 }) })
  await page.route(`${API}/api/saves/nightline-90`, (route) => route.abort())
  await openSaves(page, '#nightline-90')
  await button(page, 'See changes').click()
  await expect(differs(page).getByRole('alert')).toContainText('The two could not be compared.')
  await page.unrouteAll({ behavior: 'wait' })
  await button(page, 'Hide changes').click()
  await button(page, 'See changes').click()
  await expect(differs(page)).toContainText('1 changed')
})

test('a game’s page counts sessions on both sides, dates the last one, and goes straight to its save', async ({ page }, info) => {
  await watchShifts(page)
  await signIn(page, newName())
  const playbar = page.locator('.playbar')
  await page.goto(`${STORE}games/wirt-dash/`)
  await expect(playbar).toContainText('None recorded')
  await expect(playbar).toContainText('No save yet')
  await expect(playbar.getByRole('button', { name: 'Manage save' })).toBeDisabled()

  const played = Date.UTC(2026, 11, 20, 18, 30)
  await agree(page, 'nightline-90', 'nightline90', night({ 'hub-0': 1 }))
  await keep(page, { nightline90: night({ 'hub-0': 2 }), 'kslop.play.nightline-90': { lastPlayedAt: played, sessions: 7, summary: null } })

  // The account arrives late, and nothing moves when it does.
  let answer = () => {}
  const asked = new Promise<void>((resolve) => (answer = resolve))
  await page.route(`${API}/auth/session?*`, async (route) => {
    await asked
    await route.continue()
  })
  await page.goto(`${STORE}games/nightline-90/`)
  await expect(playbar).toContainText('Checking')
  await expect(playbar).toContainText('7 on this device')
  const exact = await page.evaluate((at) => new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(at), played)
  await expect(playbar).toContainText(exact)
  await expect(playbar.locator('time')).toHaveAttribute('datetime', new Date(played).toISOString())
  const boxes = () => playbar.locator('dl > div, .key').evaluateAll((nodes) => nodes.map((node) => JSON.stringify(node.getBoundingClientRect())))
  const before = await boxes()
  await postStats(page, 'nightline-90', { label: '1 of 48 stars' })
  await postStats(page, 'nightline-90', { label: '1 of 48 stars' })
  answer()
  await expect(playbar.locator('.light')).toHaveText('Local newer')
  await expect(playbar).toContainText('In cloud just now')
  await expect(playbar).toContainText('2 in the cloud')
  await expect(playbar).toContainText('7 on this device')
  await expect(playbar.locator('time')).toHaveText(['just now', 'just now'])
  const { updatedAt } = await page.evaluate(async (api) => {
    const { games } = await (await fetch(`${api}/auth/session?include=saves`, { credentials: 'include' })).json()
    return games.find(({ gameId }: { gameId: string }) => gameId === 'nightline-90').save
  }, API)
  await expect(playbar.locator('time').last()).toHaveAttribute('datetime', new Date(updatedAt).toISOString())
  await expect(playbar.locator('time').last()).toHaveAttribute('title', /^[A-Z][a-z]{2} \d+, \d{4}/)
  expect(await boxes()).toEqual(before)
  expect(await shifted(page)).toBeLessThanOrEqual(0.001)
  await expectNoSidewaysScroll(page)
  // Nothing in a column runs into the next one.
  expect(await playbar.locator('dd').evaluateAll((nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth).length)).toBe(0)
  await page.screenshot({ path: `test-results/screens/game-sessions-${info.project.name}.png`, scale: 'device' })

  await playbar.getByRole('link', { name: 'Manage save' }).click()
  await expect(page).toHaveURL(`${STORE}saves/#nightline-90`)
  await expect(page.locator('.slot').filter({ hasText: 'NIGHTLINE 90' })).toHaveAttribute('aria-expanded', 'true')
  await expect(sync(page)).toContainText('This device has changed since the last sync.')
})

test('a game’s page says when its save was made, wherever that save is, and nothing moves', async ({ page, viewport }) => {
  await page.goto(STORE)
  await expect(page.locator('.me')).toHaveText('Sign in')
  const save = page.locator('.playbar dl > :last-child')
  const layout = () => page.locator('.playbar, .playbar .play, .playbar .key, .details').evaluateAll((nodes) =>
    nodes.map((node) => { const { left, top, width, height } = node.getBoundingClientRect(); return [left, top + scrollY, width, height] }))
  const at = await page.evaluate(() => Date.now() - 5 * 60_000)
  const exact = await page.evaluate((at) => new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(at), at)
  for (const [width, height] of [[viewport!.width, viewport!.height], [320, 568]] as const) {
    await page.setViewportSize({ width, height })
    // Older games keep no time for a save, so the line says where it is instead.
    await keep(page, { 'cyberworlds.journey': { zenith: { awakened: true } } })
    await page.evaluate(() => localStorage.removeItem('kslop.sync.cyberworlds.journey'))
    await page.goto(`${STORE}games/cyberworlds/`)
    await expect(save).toHaveText('SaveLocal onlySaved on this device')
    const before = await layout()

    await keep(page, { 'kslop.sync.cyberworlds.journey': { userId: null, etag: null, sent: null, deferred: null, savedAt: at, schemaVersion: 1 } })
    await page.reload()
    await expect(save).toHaveText('SaveLocal onlySaved 5 minutes ago')
    await expect(save.locator('time')).toHaveCSS('font-variant-numeric', 'tabular-nums')
    await expect(save.locator('time')).toHaveAttribute('datetime', new Date(at).toISOString())
    await expect(save.locator('time')).toHaveAttribute('title', exact)
    expect(await layout(), `at ${width}px`).toEqual(before)
    expect(await save.locator('dd').evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    await expectNoSidewaysScroll(page)
  }
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
  await page.goto(`${STORE}games/cyberworlds/`)
  await expect(save.locator('.light')).toHaveText('Synced just now')
  await expect(save.locator('time')).toHaveCount(1)
  // The exact time is there to read as well, for a player with no mouse to rest on it.
  await expect(save.locator('small')).toHaveText((await save.locator('time').getAttribute('title'))!)
})

test('Export save on a game’s page says under the keys how it went, and nothing moves', async ({ page, viewport }) => {
  allowConsole(page, /Failed to load resource|access control checks|ERR_FAILED/)
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
  const exporter = page.getByRole('button', { name: 'Export save' })
  const said = page.locator('.playbar').getByRole('status')
  const downloads: string[] = []
  page.on('download', (download) => downloads.push(download.suggestedFilename()))
  const layout = () => page.locator('.playbar, .details').evaluateAll((nodes) =>
    nodes.map((node) => { const { left, top, width, height } = node.getBoundingClientRect(); return [left, top + scrollY, width, height] }))
  /** The line is one line high, and inside the bar. */
  const fits = () => said.evaluate((line) => {
    const text = document.createRange()
    text.selectNodeContents(line)
    const own = line.getBoundingClientRect()
    const bar = line.closest('.playbar')!.getBoundingClientRect()
    return {
      lines: new Set([...text.getClientRects()].map(({ bottom }) => Math.round(bottom))).size,
      inside: own.left >= bar.left && own.right <= bar.right && own.top >= bar.top && own.bottom <= bar.bottom,
    }
  })

  for (const [width, height] of [[viewport!.width, viewport!.height], [320, 568]] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(`${STORE}games/cyberworlds/`)
    await expect(exporter).toBeEnabled()
    await exporter.scrollIntoViewIfNeeded()
    const before = await layout()

    await page.route(`${API}/api/saves/cyberworlds`, (route) => route.abort())
    await exporter.click()
    await expect(said).toHaveText('Could not export. Check your connection.')
    expect(downloads).toEqual([])
    expect(await layout(), `at ${width}px`).toEqual(before)
    expect(await fits(), `at ${width}px`).toEqual({ lines: 1, inside: true })
    await page.unrouteAll({ behavior: 'wait' })

    // Safari leaves a clicked button unfocused, so the key is what shows the focus stays.
    await exporter.press('Enter')
    await expect(said).toHaveText('Exported Cyberworlds (cloud).')
    // The browser reports a download after the page has moved on. This also catches one from the try that failed.
    await expect.poll(() => downloads).toEqual(['cyberworlds-cloud-save.json'])
    await expect(exporter).toBeFocused()
    expect(await layout(), `at ${width}px`).toEqual(before)
    expect(await fits(), `at ${width}px`).toEqual({ lines: 1, inside: true })
    downloads.length = 0
  }
})

test('the Export save error stays visible when the account also goes offline', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
  await page.goto(`${STORE}games/cyberworlds/`)
  const exporter = button(page, 'Export save')
  await expect(exporter).toBeEnabled()
  await page.route(`${API}/**`, (route) => route.abort('internetdisconnected'))
  await exporter.click()
  await expect(page.locator('.me')).toHaveText('Offline')
  await expect(page.locator('.playbar [role=status]')).toHaveText('Could not export. Check your connection.')
})

test('only the current game downloads once while Export save waits for the cloud', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
  await putSave(page, 'fuhdev', { 'fuhdev.ride.v1': { route: 5 } })
  await page.goto(`${STORE}games/cyberworlds/`)
  const downloads: string[] = []
  page.on('download', (file) => downloads.push(file.suggestedFilename()))
  const exporter = button(page, 'Export save')
  const start = async (id: string) => {
    const url = `${API}/api/saves/${id}`
    const release = await hold(page, url)
    const asked = page.waitForRequest(url)
    await exporter.click()
    await asked
    return release
  }
  const first = await start('cyberworlds')
  await page.locator('.siblings [rel=next]').click()
  await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
  const second = await start('fuhdev')
  await exporter.press('Enter')
  const finished = page.waitForEvent('requestfinished', (request) => request.url().endsWith('/api/saves/cyberworlds'))
  first()
  await finished
  second()
  await expect(page.locator('.playbar [role=status]')).toHaveText('Exported Fuh You Dev Tycoon (cloud).')
  await expect.poll(() => downloads).toEqual(['fuhdev-cloud-save.json'])
  await expect(exporter).toBeFocused()
})

test('Export save says it took this device’s copy when that is the only one', async ({ page, context }) => {
  await page.goto(STORE)
  await keep(page, { 'cyberworlds.journey': { zenith: { awakened: true } } })
  await page.goto(`${STORE}games/cyberworlds/`)
  const exporting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export save' }).click()
  expect((await exporting).suggestedFilename()).toBe('cyberworlds-device-save.json')
  await expect(page.locator('.playbar').getByRole('status')).toHaveText('Exported Cyberworlds (device).')

  const other = await context.newPage()
  await other.goto(STORE)
  await other.evaluate(() => localStorage.removeItem('cyberworlds.journey'))
  await expect(page.getByRole('button', { name: 'Export save' })).toBeDisabled()
  await expect(page.locator('.playbar').getByRole('status')).toBeEmpty()
})

test('an open comparison follows edits and sync notes from another tab', async ({ page, context }) => {
  await signIn(page, newName())
  await agree(page, 'nightline-90', 'nightline90', night({ x: 1 }))
  await keep(page, { nightline90: night({ x: 2 }) })
  await openSaves(page, '#nightline-90')
  await button(page, 'See changes').click()
  await expect(differs(page)).toContainText('x12')

  const other = await context.newPage()
  await other.goto(STORE)
  await playOn(other, 'nightline90', night({ x: 2 }), 2 * HOUR)
  await expect(reading(page, 'Saved')).toContainText('This device is 2 hours newer')
  await keep(other, { nightline90: night({ x: 3 }) })
  await expect(differs(page)).toContainText('x13')
  await other.evaluate(() => localStorage.setItem('nightline90', '{'))
  await expect(differs(page)).toHaveCount(0)
  await expect(button(page, 'Upload to cloud')).toHaveCount(0)
})

test('a new cloud copy clears the previous comparison before its values arrive', async ({ page }) => {
  await signIn(page, newName())
  const etag = await agree(page, 'nightline-90', 'nightline90', night({ x: 1 }))
  await keep(page, { nightline90: night({ x: 2 }) })
  await openSaves(page, '#nightline-90')
  await button(page, 'See changes').click()
  await expect(differs(page)).toContainText('x12')
  await putSave(page, 'nightline-90', night({ x: 3 }), etag)
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  await page.route(`${API}/api/saves/nightline-90`, async (route) => {
    await gate
    await route.continue()
  })
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect(sync(page)).toContainText('The two copies are different.')
  await expect(differs(page).getByRole('table')).toHaveCount(0)
  release()
  await expect(differs(page)).toContainText('x32')
})

test('out-of-range dates in storage or the session do not hide the game or its saves', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'nightline-90', night({ x: 1 }))
  const invalid = 8_640_000_000_000_001
  await page.route(`${API}/auth/session?*`, async (route) => {
    const response = await route.fetch()
    const session = await response.json()
    session.games[0].stats = { lastPlayedAt: invalid, sessions: 1, summary: null }
    await route.fulfill({ response, json: session })
  })
  await keep(page, {
    nightline90: night({ x: 2 }),
    'kslop.sync.nightline90': { schemaVersion: 1, userId: null, savedAt: invalid },
    'kslop.play.nightline-90': { lastPlayedAt: invalid, sessions: 2, summary: null },
    'kslop.launched.nightline-90': invalid,
  })
  await page.goto(`${STORE}games/nightline-90/`)
  await expect(page.locator('.playbar')).toContainText('2 on this device')
  await expect(page.locator('.playbar dl > :first-child')).toHaveText('Last playedNot yet')
  await expect(page.locator('.playbar time')).toHaveText('just now')
  await page.goto(`${STORE}saves/#nightline-90`)
  await expect(reading(page, 'Saved')).toContainText('This device: Not known')
  const played = Date.UTC(2026, 11, 28, 9)
  await keep(page, { 'kslop.launched.nightline-90': played })
  await page.goto(STORE)
  await expect(page.locator('.card').first()).toContainText('Copies differ')
  await expect(page.locator('.readout time')).toHaveAttribute('datetime', new Date(played).toISOString())
})
