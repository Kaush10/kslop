import type { Page } from '@playwright/test'
import { agree, allowConsole, API, expect, expectNoSidewaysScroll, hold, keep, newName, postStats, signIn, STORE, test } from './player'

const beside = (page: Page, way: 'Previous' | 'Next') => page.getByRole('navigation', { name: 'More games' }).getByRole('link', { name: `${way} game` })
const play = (page: Page) => page.locator('.playbar .play')
const onGame = (page: Page, id: string) => expect(page).toHaveURL(`${STORE}games/${id}/`)
const openGame = (page: Page, id: string) => page.goto(`${STORE}games/${id}/`, { waitUntil: 'networkidle' })

test('the foot of each game leads to the next, all the way round', async ({ page, isMobile }) => {
  await openGame(page, 'nightline-90')
  for (const [id, name] of [['cyberworlds', 'Cyberworlds'], ['fuhdev', 'Fuh You Dev Tycoon'], ['wirt-dash', 'Wirt Dash'], ['nightline-90', 'NIGHTLINE 90']] as const) {
    const next = beside(page, 'Next')
    await expect(next).toHaveAccessibleName(`Next game ${name} No save yet`)
    await (isMobile ? next.tap() : next.click())
    await onGame(page, id)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    expect(await page.evaluate(() => scrollY)).toBe(0)
  }
  await beside(page, 'Previous').click()
  await onGame(page, 'wirt-dash')
})

test('the foot of a game says how the saves either side stand, and keeps its height when the account arrives', async ({ page, isMobile }, info) => {
  allowConsole(page, /Failed to load resource|access control checks|ERR_FAILED/)
  await signIn(page, newName())
  await agree(page, 'nightline-90', 'nightline90', { version: 1, career: { stars: { 'hub-0': 1 } } })
  await keep(page, { 'fuhdev.ride.v1': { route: 2 } })
  await postStats(page, 'cyberworlds', { label: '2 of 7 worlds' })
  for (const width of isMobile ? [undefined] : [1440, 390, 375, 360, 359, 320]) {
    if (width) await page.setViewportSize({ width, height: 900 })
    const answer = await hold(page, `${API}/auth/session?*`)
    await page.goto(`${STORE}games/cyberworlds/`)
    const lights = page.locator('.siblings .light')
    await expect(lights).toHaveText(['Checking', 'Checking'])
    await page.evaluate(() => document.fonts.ready)
    const before = await page.locator('.siblings').boundingBox()
    answer()
    await expect(lights).toHaveText(['Synced', 'Local only'])
    expect(await lights.evaluateAll((all) => all.map((light) => (light as HTMLElement).dataset.light))).toEqual(['on', 'warn'])
    await expect(beside(page, 'Previous')).toHaveAccessibleName('Previous game NIGHTLINE 90 Synced')
    await expect(beside(page, 'Next')).toHaveAccessibleName('Next game Fuh You Dev Tycoon Local only')
    expect(await page.locator('.siblings').boundingBox(), String(width)).toEqual(before)
    await page.unrouteAll({ behavior: 'wait' })
    await page.locator('.siblings').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `test-results/screens/siblings-${width ?? 'own'}-${info.project.name}.png`, scale: 'device' })

    // With no answer, both say the longest thing they can.
    await page.route(`${API}/**`, (route) => route.abort())
    await page.reload()
    await expect(lights).toHaveText(['On this device', 'On this device'])
    expect((await page.locator('.siblings').boundingBox())!.height).toBe(before!.height)
    await page.unrouteAll({ behavior: 'wait' })
  }
})

test('a touch screen starts on the touch controls', async ({ page, isMobile }) => {
  await openGame(page, 'fuhdev')
  await expect(page.locator('.segments [aria-pressed="true"]')).toHaveText(isMobile ? 'Touch' : 'Keyboard')
})

test('both names fit at every width', async ({ page, isMobile }) => {
  test.skip(isMobile, 'sets its own sizes')
  for (const id of ['cyberworlds', 'wirt-dash']) {
    await openGame(page, id)
    for (const width of [320, 390, 640, 834, 1440, 1728]) {
      await page.setViewportSize({ width, height: 900 })
      await expectNoSidewaysScroll(page)
      const [left, right] = await page.locator('.siblings a').evaluateAll((links) => links.map((link) => ({ ...(link.getBoundingClientRect().toJSON() as DOMRect), over: link.scrollWidth - link.clientWidth })))
      expect([left!.over, right!.over]).toEqual([0, 0])
      expect(left!.height).toBeGreaterThanOrEqual(44)
      expect(left!.right).toBeLessThan(right!.left)
    }
  }
})

test.describe('from the keyboard', () => {
  test.skip(({ isMobile }) => isMobile, 'needs a keyboard')

  test('Page Up and Page Down turn to a game once a press, and start on its PLAY', async ({ page }) => {
    await openGame(page, 'nightline-90')
    // A mouse was the last thing used, so the first press also has to bring the focus with it.
    await page.locator('.caption').click()
    for (const [key, id] of [['PageDown', 'cyberworlds'], ['PageDown', 'fuhdev'], ['PageUp', 'cyberworlds'], ['PageUp', 'nightline-90'], ['PageUp', 'wirt-dash'], ['PageDown', 'nightline-90']] as const) {
      await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
      await page.keyboard.press(key)
      await onGame(page, id)
      await expect(play(page)).toBeFocused()
      expect(await page.evaluate(() => scrollY)).toBe(0)
    }

    // Held down, it turns once.
    await page.keyboard.down('PageDown')
    await onGame(page, 'cyberworlds')
    await expect(play(page)).toBeFocused()
    for (let i = 0; i < 3; i++) await page.keyboard.down('PageDown')
    await page.keyboard.up('PageDown')
    await onGame(page, 'cyberworlds')
    await expect(play(page)).toBeFocused()

    // Back is the way that was come, one game at a time, and starts on PLAY there too.
    await page.keyboard.press('Escape')
    await onGame(page, 'nightline-90')
    await expect(play(page)).toBeFocused()
  })

  test('without motion the first Page Down still moves the focus', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openGame(page, 'nightline-90')
    await page.locator('.caption').click()
    await page.keyboard.press('PageDown')
    await onGame(page, 'cyberworlds')
    await expect(play(page)).toBeFocused()
  })

  test('rapid turns and Back before the next paint keep every stop in history', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 360 })
    await openGame(page, 'nightline-90')
    await page.evaluate(async () => {
      scrollTo(0, document.body.scrollHeight)
      const back = new Promise<void>((resolve) => addEventListener('popstate', () => resolve(), { once: true }))
      for (const key of ['PageDown', 'PageDown', 'PageDown', 'Escape']) {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      }
      await back
    })
    // The address changes before the old game's focused PLAY is replaced.
    await onGame(page, 'fuhdev')
    await expect(page.getByRole('link', { name: 'Play Fuh You Dev Tycoon' })).toBeFocused()
    await expect(play(page)).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await onGame(page, 'cyberworlds')
    await expect(page.getByRole('button', { name: /^Cyberworlds is locked/ })).toBeFocused()
    await page.goBack()
    await onGame(page, 'nightline-90')
    await expect(page.getByRole('link', { name: 'Play NIGHTLINE 90' })).toBeFocused()
    await expect(play(page)).toBeInViewport({ ratio: 1 })
    const [button, legend] = await Promise.all([play(page).boundingBox(), page.locator('.legend').boundingBox()])
    expect(button!.y + button!.height).toBeLessThan(legend!.y)
  })

  test('the pictures and the shortcuts keep Page Down while they are open', async ({ page }) => {
    await openGame(page, 'fuhdev')
    await page.locator('.enlarge').press('Enter')
    const frame = page.locator('.pips [aria-current="true"]')
    await expect(frame).toHaveText('1')
    await page.keyboard.press('PageDown')
    await expect(frame).toHaveText('2')
    await page.keyboard.press('Escape')
    await page.keyboard.press('?')
    await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toBeVisible()
    // In a short window the sheet scrolls, for as long as the key is down.
    const left = await page.evaluateHandle(() => {
      const left: boolean[] = []
      addEventListener('keydown', (event) => left.push(!event.defaultPrevented))
      return left
    })
    for (let i = 0; i < 3; i++) await page.keyboard.down('PageDown')
    await page.keyboard.up('PageDown')
    expect(await left.jsonValue()).toEqual([true, true, true])
    const visited = await page.evaluate(() => history.length)
    await page.keyboard.press('Escape')
    await expect(page.locator('.enlarge')).toBeFocused()
    await onGame(page, 'fuhdev')
    expect(await page.evaluate(() => history.length)).toBe(visited)
  })

  test('the arrows reach the games at the foot, and Escape comes back to the one used', async ({ page }) => {
    await openGame(page, 'fuhdev')
    await page.locator('.thumbs button').last().focus()
    await page.keyboard.press('ArrowDown')
    await expect(beside(page, 'Next')).toBeFocused()
    await expect(beside(page, 'Next')).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('ArrowLeft')
    await expect(beside(page, 'Previous')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(beside(page, 'Next')).toBeFocused()
    await page.keyboard.press('Enter')
    await onGame(page, 'wirt-dash')
    await expect(play(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await onGame(page, 'fuhdev')
    await expect(beside(page, 'Next')).toBeFocused()
    await expect(beside(page, 'Next')).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('ArrowUp')
    await expect(page.locator('.showcase :focus')).toHaveCount(1)
  })
})
