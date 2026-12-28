import type { Page } from '@playwright/test'
import type { SessionWithSaves } from 'kslop/contract'
import { agree, API, expect, expectNoSidewaysScroll, getSave, keep, newName, putSave, signIn, STORE, test } from './player'

const strip = (page: Page) => page.getByRole('region', { name: 'Recent activity' })
const line = (page: Page, game: string) => strip(page).getByRole('listitem').filter({ hasText: game })
/** The part of a line about its save. */
const save = (page: Page, game: string) => line(page, game).locator('span').filter({ has: page.locator('.light') })
const slot = (page: Page, game: string) => page.locator('button.slot').filter({ hasText: game })
const tab = (page: Page, name: RegExp) => page.getByRole('tab', { name })

const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 11, day, hour, minute)

// Every time below can then be written out as a player reads it.
test.use({ timezoneId: 'UTC' })

/** Changes what this device remembers of its last sync. */
const renote = (page: Page, key: string, change: object) =>
  page.evaluate(
    ([key, change]) => localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), ...change })),
    [`kslop.sync.${key}`, change] as const,
  )

test('each line has its status, size and version, and the exact times', async ({ page }) => {
  await page.clock.setFixedTime(at(28, 12))
  await signIn(page, newName())
  // The Worker stamps saves with its own clock.
  await page.route(`${API}/auth/session?*`, async (route) => {
    const response = await route.fetch()
    const session = (await response.json()) as SessionWithSaves
    if (session.authenticated) for (const { save } of session.games) if (save) save.updatedAt = at(28, 5, 49)
    await route.fulfill({ response, json: session })
  })
  await agree(page, 'nightline-90', 'nightline90', { version: 1, career: { stars: { 'hub-0': 1 } } })
  const agreed = await agree(page, 'cyberworlds', 'cyberworlds.journey', { zenith: { awakened: true } })
  await putSave(page, 'cyberworlds', { zenith: { awakened: true }, log: 'x'.repeat(113_834) }, agreed, 2)
  await keep(page, {
    'fuhdev.ride.v1': { route: 2 },
    'kslop.play.nightline-90': { lastPlayedAt: at(28, 9), sessions: 1, summary: null },
    'kslop.play.fuhdev': { lastPlayedAt: at(27, 10, 30), sessions: 1, summary: null },
  })

  const both = async (check: () => Promise<void>) => {
    for (const url of [STORE, `${STORE}saves/`]) {
      await page.goto(url)
      await check()
      await expectNoSidewaysScroll(page)
    }
  }
  await both(async () => {
    await expect(save(page, 'NIGHTLINE 90')).toHaveText('Synced44 bytes, version 1')
    await expect(save(page, 'NIGHTLINE 90')).toHaveAttribute('title', /^Saved to the cloud Dec 28, 2026(,| at) 5:49\sAM$/)
    const played = line(page, 'NIGHTLINE 90').locator('time')
    await expect(played).toHaveText('3 hours ago')
    await expect(played).toHaveAttribute('title', /^Dec 28, 2026(,| at) 9:00\sAM$/)
    await expect(played).toHaveAttribute('datetime', '2026-12-28T09:00:00.000Z')

    await expect(save(page, 'Cyberworlds')).toHaveText('Cloud newer111.2 KB, version 2')
    await expect(save(page, 'Cyberworlds')).toHaveAttribute('title', /^Saved to the cloud Dec 28, 2026(,| at) 5:49\sAM$/)

    // The game has left no note here, so its own version is all there is to go by, and nobody knows when.
    await expect(save(page, 'Fuh You Dev Tycoon')).toHaveText('Local only30 bytes, version 8')
    await expect(save(page, 'Fuh You Dev Tycoon')).not.toHaveAttribute('title')
    await expect(line(page, 'Fuh You Dev Tycoon').locator('time')).toHaveText('yesterday')
    await expect(line(page, 'Fuh You Dev Tycoon').locator('time')).toHaveAttribute('title', /^Dec 27, 2026(,| at) 10:30\sAM$/)

    await expect(save(page, 'Wirt Dash')).toHaveText('No save yetSee the game')
    await expect(save(page, 'Wirt Dash')).not.toHaveAttribute('title')
    await expect(line(page, 'Wirt Dash')).toContainText('Not played yet')
  })

  // Played on here since, by a newer release of the game.
  await keep(page, { nightline90: { version: 1, career: { stars: { 'hub-0': 2, 'hub-1': 3 } } } })
  await renote(page, 'nightline90', { savedAt: at(28, 9, 20), schemaVersion: 2 })
  await both(async () => {
    await expect(save(page, 'NIGHTLINE 90')).toHaveText('Local newer54 bytes, version 2')
    await expect(save(page, 'NIGHTLINE 90')).toHaveAttribute('title', /^Saved on this device Dec 28, 2026(,| at) 9:20\sAM$/)
  })
  await page.unrouteAll({ behavior: 'wait' })
})

test('the Spotlight and the cards have the exact time a game was played, under the mouse too', async ({ page, isMobile }) => {
  await page.clock.setFixedTime(at(28, 12))
  await page.goto(STORE)
  await keep(page, {
    'fuhdev.ride.v1': { route: 2 },
    'kslop.play.fuhdev': { lastPlayedAt: at(27, 10, 30), sessions: 1, summary: null },
    'kslop.play.cyberworlds': { lastPlayedAt: at(28, 9), sessions: 1, summary: null },
  })
  await page.reload()
  const card = (game: string) => page.locator('.card').filter({ hasText: game })
  for (const [place, says, title, iso] of [
    [page.locator('.readout'), 'yesterday', /^Dec 27, 2026(,| at) 10:30\sAM$/, '2026-12-27T10:30:00.000Z'],
    [card('Fuh You Dev Tycoon'), 'yesterday', /^Dec 27, 2026(,| at) 10:30\sAM$/, '2026-12-27T10:30:00.000Z'],
    [card('Cyberworlds'), '3 hours ago', /^Dec 28, 2026(,| at) 9:00\sAM$/, '2026-12-28T09:00:00.000Z'],
  ] as const) {
    const time = place.locator('time').filter({ visible: true })
    // The Spotlight on a phone has no room for it. Its card does.
    await expect(time).toHaveText(says)
    await expect(time).toHaveAttribute('title', title)
    await expect(time).toHaveAttribute('datetime', iso)
    if (isMobile) continue
    // Nothing lies over it, or its title would never show.
    await time.scrollIntoViewIfNeeded()
    expect(await time.evaluate((node) => {
      const { left, top, width, height } = node.getBoundingClientRect()
      return document.elementFromPoint(left + width / 2, top + height / 2) === node
    })).toBe(true)
  }
  const link = card('Cyberworlds').getByRole('link').first()
  await expect(link).toHaveAccessibleName(/Played 3 hours ago/)
  if (!isMobile) {
    // On a narrow shelf only the time fits on the picture.
    await page.setViewportSize({ width: 1100, height: 800 })
    await expect(link).toHaveAccessibleName(/Played 3 hours ago/)
  }
  await expect(card('NIGHTLINE 90').locator('time')).toHaveCount(0)
})

test('play times age together while the Library stays open', async ({ page }) => {
  const now = at(28, 12)
  await page.clock.install({ time: now })
  await page.goto(STORE)
  await keep(page, { 'kslop.launched.fuhdev': now })
  await page.reload({ waitUntil: 'networkidle' })
  const times = page.locator('time:visible')
  await expect(times).toHaveText(['just now', 'just now', 'just now'])
  await page.clock.fastForward(120_000)
  await expect(times).toHaveText(['2 minutes ago', '2 minutes ago', '2 minutes ago'])
  await expect(times.first()).toHaveAttribute('datetime', new Date(now).toISOString())
})

test('longer save and play times do not move the next card on a phone', async ({ page, isMobile }) => {
  test.skip(isMobile, 'sets its own sizes')
  const now = Date.now()
  await page.clock.install({ time: now })
  await signIn(page, newName())
  await putSave(page, 'nightline-90', { career: { stars: { x: 1 } } })
  await keep(page, { 'kslop.launched.nightline-90': now })
  await page.reload({ waitUntil: 'networkidle' })
  const card = page.locator('.card').first()
  const layout = async () => {
    const positions = []
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 })
      positions.push(await page.locator('.card, .card > a > .played').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top)))
    }
    return positions
  }
  await expect(card).toContainText('In cloud just now')
  const before = await layout()
  await page.clock.fastForward(12 * 60_000)
  await expect(card).toContainText('In cloud 12 minutes ago')
  await expect(card.locator('time:visible')).toHaveText('12 minutes ago')
  expect(await layout()).toEqual(before)
})

test('a line on the Library opens that save, or the game when there is none', async ({ page }) => {
  await page.goto(STORE)
  await keep(page, { 'night-shift.set.3': { best: { 1: 41 } } })
  await page.reload()
  await expect(save(page, 'Wirt Dash')).toHaveText('Local only17 bytes, version 3')
  await line(page, 'Wirt Dash').getByRole('link').click()
  await expect(page).toHaveURL(`${STORE}saves/#wirt-dash`)
  // It is the last of the four, which on a phone starts below the screen.
  await expect(slot(page, 'Wirt Dash')).toHaveAttribute('aria-expanded', 'true')
  await expect(slot(page, 'Wirt Dash')).toBeInViewport({ ratio: 0.9 })
  await expect(tab(page, /^This device/)).toBeInViewport({ ratio: 0.9 })

  await page.goto(STORE)
  await line(page, 'Fuh You Dev Tycoon').getByRole('link').click()
  await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
})

test('a line on Saves opens the game, as the save is already on the page', async ({ page }) => {
  await page.goto(STORE)
  await keep(page, { 'night-shift.set.3': { best: { 1: 41 } } })
  await page.goto(`${STORE}saves/`)
  await expect(save(page, 'Wirt Dash')).toHaveText('Local only17 bytes, version 3')
  await line(page, 'Wirt Dash').getByRole('link').click()
  await expect(page).toHaveURL(`${STORE}games/wirt-dash/`)
})

test('both copies of a save show their version, even when nothing else sets them apart', async ({ page }) => {
  await signIn(page, newName())
  await agree(page, 'cyberworlds', 'cyberworlds.journey', { zenith: { awakened: true } })
  await renote(page, 'cyberworlds.journey', { schemaVersion: 2 })
  await page.goto(`${STORE}saves/#cyberworlds`)
  await expect(tab(page, /^Cloud/)).toContainText('28 bytes of 256 KB, version 1')
  await expect(tab(page, /^This device/)).toContainText('28 bytes, version 2')
  await expect(save(page, 'Cyberworlds')).toHaveText('Local newer28 bytes, version 2')
  await expect(slot(page, 'Cyberworlds')).toContainText('Local newer')
})

test('Back to a save finds the page where it was left', async ({ page, viewport }) => {
  // Short enough to scroll on every screen, and for the save to start below it.
  await page.setViewportSize({ width: viewport!.width, height: 480 })
  await page.goto(`${STORE}saves/#wirt-dash`)
  await expect(slot(page, 'Wirt Dash')).toHaveAttribute('aria-expanded', 'true')
  await page.evaluate(() => scrollTo(0, 40))
  // A real click would scroll to the link first.
  await page.getByRole('navigation').getByRole('link', { name: 'Library' }).dispatchEvent('click')
  await expect(page).toHaveURL(STORE)
  await expect(page.getByRole('list', { name: 'Library' })).toBeVisible()
  await page.goBack()
  await expect(slot(page, 'Wirt Dash')).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(40)
})

test('the strip keeps its size and place when the account brings a save this device has not seen', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
  expect(await getSave(page, 'cyberworlds')).not.toBeNull()
  for (const url of [STORE, `${STORE}saves/`]) {
    let answer = () => {}
    const asked = new Promise<void>((resolve) => (answer = resolve))
    await page.route(`${API}/auth/session?*`, async (route) => {
      await asked
      await route.continue()
    })
    await page.goto(url)
    await expect(save(page, 'Cyberworlds')).toHaveText('CheckingSee the game')
    const before = await strip(page).boundingBox()
    answer()
    await expect(save(page, 'Cyberworlds')).toHaveText('In cloud28 bytes, version 1')
    expect(await strip(page).boundingBox()).toEqual(before)
    await page.unrouteAll({ behavior: 'wait' })
  }
})

test('a controller can leave the box that shows a save, which only real arrow keys scroll', async ({ page }) => {
  await page.goto(`${STORE}saves/#wirt-dash`, { waitUntil: 'networkidle' })
  const box = page.getByRole('tabpanel')
  await box.focus()
  await page.keyboard.press('ArrowDown')
  await expect(box).toBeFocused()
  await box.evaluate((node) => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })))
  await expect(slot(page, 'Wirt Dash')).toBeFocused()
})
