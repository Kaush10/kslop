import type { Page } from '@playwright/test'
import { allowConsole, expect, hold, keep, STORE, test } from './player'

const PAGE_FILES = /assets\/(Saves|GameView)-/
const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('link', { name })
const savesTitle = (page: Page) => page.getByRole('heading', { level: 1, name: 'Saves' })

test('the Library is up before the other pages are fetched, and opening one then needs nothing more', async ({ page }) => {
  await page.addInitScript(() => addEventListener('load', () => performance.mark('loaded')))
  await page.goto(STORE, { waitUntil: 'networkidle' })
  const { loaded, files } = await page.evaluate(() => ({
    loaded: performance.getEntriesByName('loaded')[0]!.startTime,
    files: performance.getEntriesByType('resource').map(({ name, startTime }) => ({ name, startTime })),
  }))
  const pages = files.filter(({ name }) => PAGE_FILES.test(name))
  expect(pages).toHaveLength(2)
  for (const { startTime } of pages) expect(startTime).toBeGreaterThanOrEqual(loaded)

  const scripts: string[] = []
  page.on('request', (request) => request.resourceType() === 'script' && scripts.push(request.url()))
  await nav(page, 'Saves').click()
  await expect(savesTitle(page)).toBeVisible()
  await page.goBack()
  await page.getByRole('link', { name: 'Details' }).click()
  await expect(page.getByRole('heading', { name: 'Controls' })).toBeVisible()
  expect(scripts.filter((url) => PAGE_FILES.test(url))).toEqual([])
})

test('a page still on its way leaves the last one up, then takes the focus', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a keyboard')
  const release = await hold(page, PAGE_FILES)
  const requested = page.waitForRequest(/assets\/Saves-/)
  await page.goto(STORE)
  const library = page.getByRole('list', { name: 'Library' })
  await expect(library).toBeVisible()
  await nav(page, 'Saves').focus()
  await page.keyboard.press('Enter')
  await requested
  await expect(library).toBeVisible()
  await expect(page).toHaveURL(STORE)

  release()
  await expect(savesTitle(page)).toBeVisible()
  await expect(page).toHaveURL(`${STORE}saves/`)
  await expect(page).toHaveTitle('Saves on kslop')
  await expect(page.locator('.slot[data-first]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(STORE)
  await expect(library).toBeVisible()
})

test('a page still on its way does not replace one chosen since', async ({ page }) => {
  const release = await hold(page, PAGE_FILES)
  await page.goto(STORE)
  await nav(page, 'Saves').click()
  await nav(page, 'Support').click()
  const support = page.getByRole('heading', { name: 'Help make the next one' })
  await expect(support).toBeVisible()
  release()
  await page.waitForLoadState('networkidle')
  await expect(support).toBeVisible()
  await expect(page).toHaveURL(`${STORE}support/`)
})

test('a tab from before a release, whose files are gone, still opens every page', async ({ page }) => {
  allowConsole(page, /status of 404/)
  let released = true
  await page.route(PAGE_FILES, (route) => (released ? route.fulfill({ status: 404, body: '' }) : route.continue()))
  await page.goto(STORE, { waitUntil: 'networkidle' })
  // The next document is the new release, with files that exist.
  page.on('request', (request) => {
    if (request.isNavigationRequest()) released = false
  })
  await nav(page, 'Saves').click()
  await expect(savesTitle(page)).toBeVisible()
  await expect(page.locator('.slots')).toBeVisible()
  await expect(page).toHaveURL(`${STORE}saves/`)
  await page.goBack()
  await expect(page.getByRole('list', { name: 'Library' })).toBeVisible()
})

test('a page opened by its address says so when the rest of it does not come', async ({ page }) => {
  allowConsole(page, /status of 404/)
  await page.route(PAGE_FILES, (route) => route.fulfill({ status: 404, body: '' }))
  await page.goto(`${STORE}saves/`)
  await expect(page.getByRole('alert')).toHaveText('Could not open this page. Check your connection, then refresh.')
  await page.unrouteAll()
  await page.reload()
  await expect(page.locator('.slots')).toBeVisible()
})

test('a named save chosen during Back wins the transition and scrolls into view', async ({ page, viewport }) => {
  await page.setViewportSize({ width: viewport!.width, height: 480 })
  await page.goto(STORE)
  await keep(page, { 'night-shift.set.3': { best: { 1: 41 } } })
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('.card').filter({ hasText: 'Wirt Dash' }).getByRole('link').first().click()
  const manage = page.getByRole('link', { name: 'Manage save' })
  await expect(manage).toBeVisible()
  // The address moves first. The old screen still accepts input until its transition runs.
  await manage.evaluate((link: HTMLAnchorElement) => {
    addEventListener('popstate', () => link.click(), { once: true })
    history.back()
  })
  await expect(page).toHaveURL(`${STORE}saves/#wirt-dash`)
  await expect(page.getByRole('tab', { selected: true })).toBeInViewport()
  await page.goBack()
  await expect(page.getByRole('list', { name: 'Library' })).toBeVisible()
  await page.goForward()
  await expect(page).toHaveTitle('Saves on kslop')
  await expect(page.locator('.slot[aria-expanded=true]')).toContainText('Wirt Dash')
})
