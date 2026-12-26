import type { Page, TestInfo } from '@playwright/test'
import { API, expect, expectNoSidewaysScroll, getSave, newName, postStats, putSave, signIn, SITE, STORE, test } from './player'

/** Saves in the shapes the four games really write. */
const NIGHTLINE = { v: 1, money: 45200, career: { stars: { 'hub-0': 3, 'hub-1': 2, 'loop-0': 3, 'loop-1': 1, 'lsd-0': 3 } }, cars: ['classic', 'coupe'] }
const CYBERWORLDS = { zenith: { awakened: true, at: 1 }, forge: { awakened: true, at: 2 }, conduit: { awakened: true, at: 3 } }
const WIRT_DASH = { best: { 'after-hours': 41.2, freefall: 58.03 }, muted: true }

/** The bars that stay put on a real screen would land in the middle of a picture of the whole page. */
const LOOSE_BARS = '.legend { display: none } @media (max-width: 640px) { .topbar nav { display: none } }'

/** Takes pictures at twice the size, once the page fits and its art is in. */
const camera = (page: Page, info: TestInfo) => async (name: string, fullPage = false) => {
  await expectNoSidewaysScroll(page)
  await page.waitForFunction(() => [...document.images].every((image) => image.loading === 'lazy' || (image.complete && image.naturalWidth > 0)))
  await page.waitForTimeout(400)
  await page.screenshot({ path: `test-results/screens/${name}-${info.project.name}.png`, fullPage, style: fullPage ? LOOSE_BARS : '', scale: 'device' })
}

test('a guest can open every page with nothing but the static files', async ({ page }, info) => {
  test.slow()
  const shot = camera(page, info)
  const outside: string[] = []
  await page.route(
    (url) => url.origin !== SITE,
    (route) => {
      outside.push(new URL(route.request().url()).origin)
      return route.abort('internetdisconnected')
    },
  )
  await page.goto(STORE)
  await expect(page.getByRole('heading', { name: 'NIGHTLINE 90' })).toBeVisible()
  await shot('offline-home', true)
  for (const id of ['nightline-90', 'fuhdev', 'wirt-dash', 'cyberworlds']) {
    await page.goto(`${STORE}games/${id}/`)
    await expect(page.locator('.playbar .play')).toBeVisible()
    await shot(`offline-game-${id}`, true)
  }
  await page.goto(`${STORE}saves/`)
  await expect(page.getByRole('heading', { name: 'Cloud saves are out of reach' })).toBeVisible()
  await shot('offline-saves', true)
  await page.getByRole('button', { name: 'Win on both at once' }).click()
  await expect(page.getByRole('dialog', { name: 'Which save do you want to keep?' })).toBeVisible()
  await shot('offline-conflict')
  await page.goto(`${STORE}support/`)
  await expect(page.getByRole('link', { name: 'Back kslop on Patreon' })).toHaveAttribute('href', 'https://www.patreon.com/c/kaush10')
  await expect(page.getByRole('link', { name: 'Join the Discord' })).toHaveAttribute('href', 'https://discord.gg/Evjv4QyGyX')
  await shot('offline-support', true)
  // The account check is the only thing any page asks of the network.
  expect([...new Set(outside)]).toEqual([API])
})

test('every screen fits, loads its art and stays quiet', async ({ page }, info) => {
  test.slow()
  const shot = camera(page, info)

  await page.goto(STORE)
  await expect(page.getByRole('heading', { name: 'NIGHTLINE 90' })).toBeVisible()
  await shot('home-guest')

  const name = newName()
  await signIn(page, name)
  await putSave(page, 'nightline-90', NIGHTLINE)
  await putSave(page, 'cyberworlds', CYBERWORLDS)
  await postStats(page, 'nightline-90', { label: '12 of 48 stars', progress: 0.25 })
  await postStats(page, 'cyberworlds', { label: '3 of 7 worlds', progress: 3 / 7 })
  await page.evaluate(
    ([nightline, wirt]) => {
      localStorage.setItem('nightline90', nightline!)
      localStorage.setItem('night-shift.set.3', wirt!)
    },
    [JSON.stringify(NIGHTLINE), JSON.stringify(WIRT_DASH)],
  )
  await page.reload()
  await expect(page.getByText('Only on this device')).toBeVisible()
  await shot('home', true)
  for (const game of ['Cyberworlds', 'Fuh You Dev Tycoon', 'Wirt Dash']) {
    // The shelf on a mouse, the ticks under the art on a touch screen.
    const tick = page.getByRole('group', { name: 'Choose a game' }).getByRole('button', { name: game })
    if (await tick.isVisible()) await tick.tap()
    else await page.getByRole('list', { name: 'Library' }).getByRole('link', { name: game, exact: false }).first().hover()
    await expect(page.getByRole('heading', { name: game })).toBeVisible()
    await shot(`home-${game.replaceAll(' ', '-')}`)
  }

  for (const id of ['cyberworlds', 'fuhdev', 'wirt-dash', 'nightline-90']) {
    await page.goto(`${STORE}games/${id}/`)
    await expect(page.locator('.playbar .play')).toBeVisible()
    await shot(`game-${id}`, true)
  }

  await page.goto(`${STORE}saves/#nightline-90`)
  await expect(page.getByRole('tabpanel')).toContainText('45200')
  await shot('saves', true)
  await page.getByRole('button', { name: 'Delete cloud save' }).click()
  await shot('delete')
  await page.getByRole('button', { name: 'Keep it' }).click()
  expect(await getSave(page, 'nightline-90')).not.toBeNull()

  await page.getByRole('button', { name: 'Win on both at once' }).click()
  await expect(page.getByRole('dialog', { name: 'Which save do you want to keep?' })).toBeVisible()
  await shot('conflict')

  await page.goto(`${STORE}support/`)
  await shot('support', true)
})
