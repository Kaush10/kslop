import type { Page } from '@playwright/test'
import { agree, allowConsole, API, expect, expectNoSidewaysScroll, getSave, hold, keep, newName, postStats, putSave, signIn, STORE, test } from './player'

const strip = (page: Page) => page.getByRole('region', { name: 'Recent activity' })
const line = (page: Page, game: string) => strip(page).getByRole('listitem').filter({ hasText: game })
const card = (page: Page, game: string) => page.getByRole('list', { name: 'Library' }).getByRole('link', { name: game }).first()
const slot = (page: Page, game: string) => page.locator('button.slot').filter({ hasText: game })
const jump = (page: Page, game: string) => strip(page).getByRole('link', { name: `Jump back in to ${game}` })

async function openLibrary(page: Page) {
  // Once it is quiet, the page is listening for keys.
  await page.goto(STORE, { waitUntil: 'networkidle' })
  await expect(strip(page)).toBeVisible()
}

/** Stops every game from opening, so that the storefront is still there for the next press, and keeps count of them. */
const stopGames = (page: Page) =>
  page.addInitScript(() => {
    const started: string[] = []
    Object.assign(window, { started })
    addEventListener('click', (event) => {
      const play = (event.target as Element).closest<HTMLAnchorElement>('a.play')
      if (!play) return
      event.preventDefault()
      started.push(play.pathname)
    })
  })
/** The games started since the page was opened. */
const started = (page: Page) => page.evaluate(() => (window as unknown as { started: string[] }).started)
/** Moves the page's clock past the second in which another press does nothing. */
const later = (page: Page) =>
  page.evaluate(() => {
    const now = performance.now.bind(performance)
    performance.now = () => now() + 2000
  })
/** Sends a key with a modifier to whatever has the focus, and says whether the page left it to the browser. */
const leavesAlone = (page: Page, key: string, modifier: 'altKey' | 'ctrlKey' | 'metaKey') =>
  page.evaluate(
    ([key, modifier]) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, [modifier]: true, bubbles: true, cancelable: true })),
    [key, modifier] as const,
  )

async function openSaves(page: Page, hash = '') {
  await page.goto(`${STORE}saves/${hash}`)
  await expect(page.locator('.account')).toHaveAttribute('data-status', /guest|signed-in/)
  await expect(page.getByRole('heading', { name: 'What you see in a game' })).toBeVisible()
}

test.describe('the activity strip', () => {
  test('says which copy of each save is newer, on the Library and on Saves', async ({ page }) => {
    await signIn(page, newName())
    const night = await agree(page, 'nightline-90', 'nightline90', { version: 1, career: { stars: { 'hub-0': 1 } } })
    await agree(page, 'cyberworlds', 'cyberworlds.journey', { zenith: { awakened: true } })
    await postStats(page, 'cyberworlds', { label: '1 of 7 worlds' })
    await keep(page, { 'fuhdev.ride.v1': { route: 2 } })
    const both = async (states: Record<string, string>) => {
      for (const open of [() => page.goto(STORE), () => openSaves(page)]) {
        await open()
        for (const [game, state] of Object.entries(states)) await expect(line(page, game)).toContainText(state)
        await expectNoSidewaysScroll(page)
      }
    }
    await both({ 'NIGHTLINE 90': 'Synced', Cyberworlds: 'Synced', 'Fuh You Dev Tycoon': 'Local only', 'Wirt Dash': 'No save yet' })
    await expect(line(page, 'Cyberworlds')).toContainText('Played just now')
    await expect(line(page, 'Wirt Dash')).toContainText('Not played yet')

    // One is played on here, the other somewhere else.
    await keep(page, { nightline90: { version: 1, career: { stars: { 'hub-0': 2 } } } })
    await putSave(page, 'cyberworlds', { zenith: { awakened: true }, forge: { awakened: true } }, (await getSave(page, 'cyberworlds'))!.etag)
    await both({ 'NIGHTLINE 90': 'Local newer', Cyberworlds: 'Cloud newer' })
    // The row below says the same as the strip.
    await expect(slot(page, 'NIGHTLINE 90').locator('.light')).toHaveText('Local newer')
    await expect(slot(page, 'NIGHTLINE 90').locator('.light')).toHaveAttribute('data-light', 'warn')

    // Then the first is played somewhere else too.
    await putSave(page, 'nightline-90', { version: 1, career: { stars: { 'hub-0': 3 } } }, night)
    await both({ 'NIGHTLINE 90': 'Copies differ' })
  })

  test('is honest with a guest, and stays the same size when the account arrives', async ({ page }) => {
    await page.goto(STORE)
    await expect(strip(page).getByRole('button', { name: 'Jump back in' })).toBeDisabled()
    await expect(strip(page).getByRole('link', { name: 'Open Saves' })).toHaveAttribute('href', '/kslop/saves/')
    await keep(page, { nightline90: { career: { stars: { 'hub-0': 2 } } } })

    const answer = await hold(page, `${API}/auth/session?*`)
    await page.reload()
    await expect(line(page, 'NIGHTLINE 90')).toContainText('Checking')
    const before = await strip(page).boundingBox()
    answer()
    await expect(line(page, 'NIGHTLINE 90')).toContainText('Local only')
    expect(await strip(page).boundingBox()).toEqual(before)
    await page.unrouteAll({ behavior: 'wait' })
  })

  test('says only what it knows with the API out of reach', async ({ page }) => {
    allowConsole(page, /Failed to load resource|access control checks|ERR_FAILED/)
    await page.route(`${API}/**`, (route) => route.abort())
    await page.goto(STORE)
    await keep(page, { nightline90: { career: { stars: { 'hub-0': 2 } } }, 'kslop.play.nightline-90': { lastPlayedAt: Date.now(), sessions: 1, summary: null } })
    await page.reload()
    await expect(line(page, 'NIGHTLINE 90')).toContainText('On this device')
    await expect(line(page, 'NIGHTLINE 90')).toContainText('Played just now')
    await expect(jump(page, 'NIGHTLINE 90')).toBeVisible()
  })

  test('transitions freshness live when coming back online, on Library and Saves', async ({ page }) => {
    allowConsole(page, /Failed to load resource|access control checks|ERR_FAILED/)
    const player = newName()
    await signIn(page, player)
    await agree(page, 'nightline-90', 'nightline90', { version: 1, career: { stars: { 'hub-0': 1 } } })
    await agree(page, 'cyberworlds', 'cyberworlds.journey', { zenith: { awakened: true } })
    await putSave(page, 'cyberworlds', { zenith: { awakened: true }, forge: { awakened: true } }, (await getSave(page, 'cyberworlds'))!.etag)
    await keep(page, { 'fuhdev.ride.v1': { route: 2 } })

    // Start offline on Library: every local save shows honest offline status.
    await page.route(`${API}/**`, (route) => route.abort())
    await page.goto(STORE)
    await expect(page.locator('.me')).toHaveText('Offline')
    await expect(line(page, 'NIGHTLINE 90')).toContainText('On this device')
    await expect(line(page, 'Cyberworlds')).toContainText('On this device')
    await expect(line(page, 'Fuh You Dev Tycoon')).toContainText('On this device')
    await expect(line(page, 'Wirt Dash')).toContainText('No save yet')

    // Reconnect and fire the browser online event without reloading: freshness updates live.
    await page.unrouteAll({ behavior: 'wait' })
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(page.locator('.me')).toContainText(player)
    await expect(line(page, 'NIGHTLINE 90')).toContainText('Synced')
    await expect(line(page, 'Cyberworlds')).toContainText('Cloud newer')
    await expect(line(page, 'Fuh You Dev Tycoon')).toContainText('Local only')
    await expect(line(page, 'Wirt Dash')).toContainText('No save yet')

    // Repeat offline -> online transition on Saves page.
    await page.route(`${API}/**`, (route) => route.abort())
    await page.goto(`${STORE}saves/`)
    await expect(page.getByRole('heading', { name: 'Cloud saves are out of reach' })).toBeVisible()
    await expect(line(page, 'NIGHTLINE 90')).toContainText('On this device')
    await page.unrouteAll({ behavior: 'wait' })
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(page.getByRole('heading', { name: player })).toBeVisible()
    await expect(line(page, 'NIGHTLINE 90')).toContainText('Synced')
    await expect(line(page, 'Cyberworlds')).toContainText('Cloud newer')
    await expect(line(page, 'Fuh You Dev Tycoon')).toContainText('Local only')
  })

  test('causes zero layout shift across desktop, iPad, and iPhone while freshness hydrates', async ({ page, browserName }) => {
    await signIn(page, newName())
    const night = await agree(page, 'nightline-90', 'nightline90', { version: 1, career: { stars: { 'hub-0': 1 } } })
    await keep(page, { nightline90: { version: 1, career: { stars: { 'hub-0': 2 } } } })
    await putSave(page, 'nightline-90', { version: 1, career: { stars: { 'hub-0': 3 } } }, night)
    await agree(page, 'cyberworlds', 'cyberworlds.journey', { zenith: { awakened: true } })
    await putSave(page, 'cyberworlds', { zenith: { awakened: true }, forge: { awakened: true } }, (await getSave(page, 'cyberworlds'))!.etag)
    await keep(page, { 'fuhdev.ride.v1': { route: 3 } })

    await page.addInitScript(() => {
      const w = window as unknown as { __cls?: number }
      w.__cls = 0
      if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('layout-shift')) {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & { value?: number; hadRecentInput?: boolean })[]) {
            if (!entry.hadRecentInput && entry.value) w.__cls = (w.__cls ?? 0) + entry.value
          }
        }).observe({ type: 'layout-shift', buffered: true })
      }
    })

    for (const url of [STORE, `${STORE}saves/`]) {
      const release = await hold(page, `${API}/auth/session?*`)
      await page.goto(url)
      await expect(line(page, 'NIGHTLINE 90')).toContainText('Checking')
      await expectNoSidewaysScroll(page)

      const measure = () =>
        strip(page).evaluate((el) => {
          const box = el.getBoundingClientRect()
          const rows = [...el.querySelectorAll('li')].map((li) => {
            const r = li.getBoundingClientRect()
            return { y: Math.round(r.y), height: Math.round(r.height) }
          })
          return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height), rows }
        })
      const before = await measure()
      release()

      await expect(line(page, 'NIGHTLINE 90')).toContainText('Copies differ')
      await expect(line(page, 'Cyberworlds')).toContainText('Cloud newer')
      await expect(line(page, 'Fuh You Dev Tycoon')).toContainText('Local only')
      const after = await measure()
      expect(after).toEqual(before)
      await expectNoSidewaysScroll(page)
      if (browserName === 'chromium') {
        expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThanOrEqual(0.001)
      }
      await page.unrouteAll({ behavior: 'wait' })
    }
  })

  test('Jump back in opens the game played last, and never a locked one', async ({ page }) => {
    await page.route('https://kaushrajesh.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>The game</title>' }))
    await page.goto(STORE)
    const now = Date.now()
    await keep(page, { 'kslop.launched.fuhdev': now - 3 * 3_600_000, 'kslop.launched.wirt-dash': now - 26 * 3_600_000, 'kslop.launched.cyberworlds': now })
    await page.reload()
    await expect(line(page, 'Fuh You Dev Tycoon')).toContainText('Played 3 hours ago')
    await expect(line(page, 'Wirt Dash')).toContainText('Played yesterday')
    await expect(strip(page).getByRole('link', { name: 'Open Saves' })).toHaveAttribute('href', '/kslop/saves/#fuhdev')
    await strip(page).getByRole('link', { name: 'Open Saves' }).click()
    await expect(slot(page, 'Fuh You Dev Tycoon')).toHaveAttribute('aria-expanded', 'true')

    await jump(page, 'Fuh You Dev Tycoon').click()
    await expect(page).toHaveURL('https://kaushrajesh.com/fuhdev/')
    await openSaves(page)
    await expect(line(page, 'Fuh You Dev Tycoon')).toContainText('Played just now')
  })
})

test('Right enters the selected copy even when the inspector is below the slot', async ({ page }) => {
  await openSaves(page, '#nightline-90')
  const wirt = slot(page, 'Wirt Dash')
  await wirt.focus()
  await page.keyboard.press('ArrowRight')
  await expect(wirt).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('tab', { selected: true })).toBeFocused()
})

test.describe('the keyboard', () => {
  test.skip(({ isMobile }) => isMobile, 'needs a keyboard')

  test('Home and End reach the ends of the shelf, which is one stop for Tab', async ({ page }) => {
    await openLibrary(page)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('End')
    await expect(card(page, 'Wirt Dash')).toBeFocused()
    await expect(page.locator('.shelf a[tabindex="0"]')).toHaveCount(1)
    await expect(card(page, 'Wirt Dash')).toHaveAttribute('tabindex', '0')
    await page.keyboard.press('Home')
    await expect(card(page, 'NIGHTLINE')).toBeFocused()

    // Down is the strip, clear of the bar along the bottom, and up comes back to the same card.
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown')
    const saves = strip(page).getByRole('link', { name: 'Open Saves' })
    await expect(saves).toBeFocused()
    const [key, legend] = [await saves.boundingBox(), await page.locator('.legend').boundingBox()]
    expect(key!.y + key!.height).toBeLessThan(legend!.y)
    await page.keyboard.press('ArrowUp')
    await expect(card(page, 'Cyberworlds')).toBeFocused()
  })

  test('Up goes from any card to the Spotlight and then the top bar, and Down comes back the same way', async ({ page }) => {
    await openLibrary(page)
    const hero = page.getByRole('region', { name: 'Spotlight' })
    const library = page.getByRole('navigation').getByRole('link', { name: 'Library' })
    for (const [index, name] of ['NIGHTLINE', 'Cyberworlds', 'Fuh You Dev Tycoon', 'Wirt Dash'].entries()) {
      await page.keyboard.press(String(index + 1))
      await expect(card(page, name)).toBeFocused()
      await page.keyboard.press('ArrowUp')
      await expect(hero.locator('.play')).toBeFocused()
      await page.keyboard.press('ArrowUp')
      await expect(library).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(hero.locator('.play')).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(card(page, name)).toBeFocused()
    }
  })

  test('1 to 4 turn to a game, and leave the focus on PLAY if it is there', async ({ page }) => {
    await openLibrary(page)
    const title = (name: string) => page.getByRole('heading', { level: 1, name })
    await page.keyboard.press('3')
    await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()
    await expect(title('Fuh You Dev Tycoon')).toBeVisible()

    // Cyberworlds is locked, which puts a different key in PLAY's place.
    await page.keyboard.press('ArrowUp')
    const hero = page.getByRole('region', { name: 'Spotlight' })
    await page.keyboard.press('4')
    await expect(hero.getByRole('link', { name: 'Play Wirt Dash' })).toBeFocused()
    await page.keyboard.press('2')
    await expect(hero.getByRole('button', { name: /^Cyberworlds is locked/ })).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(hero.getByRole('link', { name: 'Play NIGHTLINE' })).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('3')
    await expect(hero.getByRole('link', { name: 'Details' })).toBeFocused()
    await expect(title('Fuh You Dev Tycoon')).toBeVisible()

    // Everything else those keys are for is left alone.
    await page.keyboard.press('5')
    await page.keyboard.press('Control+1')
    await page.keyboard.press('PageDown')
    await page.keyboard.press('?')
    await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toBeVisible()
    await page.keyboard.press('1')
    await page.keyboard.press('Escape')
    await expect(hero.getByRole('link', { name: 'Details' })).toBeFocused()
    await page.evaluate(() => document.querySelector('main')!.appendChild(document.createElement('input')).focus())
    await page.keyboard.press('1')
    await expect(page.locator('main > input')).toHaveValue('1')
    await expect(title('Fuh You Dev Tycoon')).toBeVisible()
  })

  test('a modifier alone leaves a pending pointer navigation in pointer mode', async ({ page }) => {
    await openLibrary(page)
    const release = await hold(page, /\/Support-/)
    const request = page.waitForRequest(/\/Support-/)
    await page.getByRole('navigation').getByRole('link', { name: 'Support' }).click()
    await request
    await page.keyboard.press('Shift')
    release()
    await expect(page.locator('.support')).toBeVisible()
    await expect(page.locator('.support [data-first]')).not.toBeFocused()
  })

  test('keyboard Back restores the link used for pointer navigation', async ({ page }) => {
    await openLibrary(page)
    const details = page.getByRole('link', { name: 'Details' })
    await details.click()
    await expect(page.locator('.game')).toBeVisible()
    // The browser handles the shortcut. Playwright sends the history change separately.
    expect(await leavesAlone(page, 'ArrowLeft', 'altKey')).toBe(true)
    await page.goBack()
    await expect(details).toBeFocused()
  })

  test('composition keys leave navigation and shortcuts alone', async ({ page }) => {
    await openLibrary(page)
    await page.locator('.hero .play').focus()
    const leftAlone = await page.evaluate(() =>
      ['ArrowLeft', '2', '?'].map((key) => document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, isComposing: true }),
      )),
    )
    expect(leftAlone).toEqual([true, true, true])
    await expect(page.locator('.hero .play')).toHaveAccessibleName('Play NIGHTLINE 90')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('Escape from a direct link keeps the focused card above the legend in a short window', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 360 })
    await page.goto(`${STORE}support/`, { waitUntil: 'networkidle' })
    await page.keyboard.press('Escape')
    const game = card(page, 'NIGHTLINE')
    await expect(game).toBeFocused()
    const box = await game.boundingBox()
    expect(box!.y + box!.height).toBeLessThan((await page.locator('.legend').boundingBox())!.y)
  })

  test('Escape comes back to the card of the game on show from Saves, Support and a game', async ({ page }) => {
    await openLibrary(page)
    for (const [index, name] of ['Saves', 'Support'].entries()) {
      const game = ['Wirt Dash', 'Fuh You Dev Tycoon'][index]!
      await page.keyboard.press(String(4 - index))
      await expect(card(page, game)).toBeFocused()
      const link = page.getByRole('navigation').getByRole('link', { name })
      await link.focus()
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(`${STORE}${name.toLowerCase()}/`)
      await page.keyboard.press('1')
      await page.keyboard.press('Escape')
      await expect(card(page, game)).toBeFocused()
    }
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
    await page.keyboard.press('Escape')
    await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()

    // A save opened by its address leads back to its game.
    await openSaves(page, '#wirt-dash')
    await page.keyboard.press('Escape')
    await expect(card(page, 'Wirt Dash')).toBeFocused()
  })

  test('Back finds Open Saves even when play history arrived on the next page', async ({ page }) => {
    await signIn(page, newName())
    await postStats(page, 'fuhdev', { label: 'Line 2 of 10', progress: 0.1 })
    await page.goto('about:blank')
    const release = await hold(page, `${API}/auth/session?*`)
    await page.goto(STORE)
    const saves = strip(page).getByRole('link', { name: 'Open Saves' })
    await saves.focus()
    await page.keyboard.press('Enter')
    await expect(slot(page, 'NIGHTLINE')).toBeFocused()
    release()
    await expect(jump(page, 'Fuh You Dev Tycoon')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(saves).toBeFocused()
  })

  test('Escape comes back to the control that was used, and scrolls to it', async ({ page }) => {
    await openLibrary(page)
    await keep(page, { 'fuhdev.ride.v1': { route: 2 }, 'kslop.launched.fuhdev': Date.now() })
    await openLibrary(page)
    const details = page.getByRole('link', { name: 'Details' })
    await details.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.playbar .play')).toBeFocused()
    const manage = page.getByRole('link', { name: 'Manage save' })
    await manage.focus()
    await page.keyboard.press('Enter')
    await expect(slot(page, 'Fuh You Dev Tycoon')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(manage).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(details).toBeFocused()

    const saves = strip(page).getByRole('link', { name: 'Open Saves' })
    await saves.focus()
    await page.keyboard.press('Enter')
    await expect(slot(page, 'Fuh You Dev Tycoon')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(saves).toBeFocused()
    await expect(saves).toBeInViewport({ ratio: 1 })

    // The top bar still leads back to the card, whatever was used before it.
    await page.getByRole('navigation').getByRole('link', { name: 'Support' }).focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(`${STORE}support/`)
    await page.keyboard.press('Escape')
    await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()
  })

  test('a second Escape before the Library is back on screen changes nothing', async ({ page }) => {
    await openLibrary(page)
    await page.keyboard.press('3')
    const play = page.locator('.playbar .play')
    await page.keyboard.press('Enter')
    await expect(play).toBeFocused()
    // By then the address is the Library's, and the game is still on screen.
    await page.evaluate(() => {
      addEventListener('popstate', () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), { once: true })
    })
    await page.keyboard.press('Escape')
    await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()
    await expect(page).toHaveURL(STORE)

    // Two at once are one step back, not two, which would leave the site.
    await page.keyboard.press('Enter')
    await expect(play).toBeFocused()
    await page.evaluate(() => {
      for (let i = 0; i < 2; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(play).toBeFocused()
    await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
  })

  test('Escape held down closes the screenshots and stays on the game', async ({ page }) => {
    await openLibrary(page)
    await page.keyboard.press('3')
    await page.keyboard.press('Enter')
    await expect(page.locator('.playbar .play')).toBeFocused()
    const enlarge = page.getByRole('button', { name: /^View full screen/ })
    const box = page.getByRole('dialog', { name: 'Fuh You Dev Tycoon screenshots' })
    await enlarge.focus()
    await page.keyboard.press('Enter')
    await expect(box).toBeVisible()
    await page.keyboard.down('Escape')
    await expect(box).toHaveCount(0)
    await page.keyboard.down('Escape')
    await page.keyboard.up('Escape')
    // Had the page been left, there would be no pictures to open again.
    await page.keyboard.press('Enter')
    await expect(box).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(enlarge).toBeFocused()
    await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
  })

  test('an arrow with a modifier is left to the browser in the Spotlight', async ({ page }) => {
    await openLibrary(page)
    await page.keyboard.press('1')
    await page.keyboard.press('ArrowUp')
    const hero = page.getByRole('region', { name: 'Spotlight' })
    await expect(hero.getByRole('link', { name: 'Play NIGHTLINE' })).toBeFocused()
    for (const modifier of ['altKey', 'metaKey', 'ctrlKey'] as const) {
      expect(await leavesAlone(page, 'ArrowLeft', modifier)).toBe(true)
      await expect(hero.getByRole('link', { name: 'Play NIGHTLINE' })).toBeFocused()
    }
    await page.keyboard.press('ArrowLeft')
    await expect(hero.getByRole('link', { name: 'Play Wirt Dash' })).toBeFocused()
  })

  for (const place of ['its card', 'Details', 'its own page']) {
    test(`P pressed twice on ${place} starts the game once`, async ({ page }) => {
      await stopGames(page)
      if (place === 'its own page') {
        // With nothing in focus yet.
        await page.goto(`${STORE}games/fuhdev/`, { waitUntil: 'networkidle' })
      } else {
        await openLibrary(page)
        await page.keyboard.press('3')
        await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()
        if (place === 'Details') await page.getByRole('link', { name: 'Details' }).focus()
      }
      await page.keyboard.press('p')
      await page.keyboard.press('Shift+P')
      expect(await started(page)).toEqual(['/fuhdev/'])
    })
  }

  test('a stopped launch does not block a different game', async ({ page }) => {
    await stopGames(page)
    await openLibrary(page)
    await page.keyboard.press('1')
    await page.keyboard.press('p')
    await page.keyboard.press('4')
    await page.keyboard.press('p')
    expect(await started(page)).toEqual(['/nightline-90/', '/wirt-dash/'])
  })

  test('holding Enter on a sibling link does not launch the next game', async ({ page }) => {
    await stopGames(page)
    await page.goto(`${STORE}games/fuhdev/`, { waitUntil: 'networkidle' })
    await page.getByRole('link', { name: 'Next game' }).focus()
    await page.keyboard.down('Enter')
    await expect(page.getByRole('link', { name: 'Play Wirt Dash' })).toBeFocused()
    await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    expect(await started(page)).toEqual([])
    await page.keyboard.press('Enter')
    expect(await started(page)).toEqual(['/wirt-dash/'])
  })

  test('a delayed P cannot launch the next card to get focus', async ({ page }) => {
    await stopGames(page)
    const release = await hold(page, /\/nav-/)
    await page.goto(STORE)
    await card(page, 'NIGHTLINE').focus()
    await page.keyboard.press('p')
    await card(page, 'Wirt Dash').focus()
    release()
    await page.keyboard.press('3')
    await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()
    await page.keyboard.press('p')
    expect(await started(page)).toEqual(['/fuhdev/'])
  })

  test('a delayed P cannot launch the next game on the same PLAY link', async ({ page }) => {
    await stopGames(page)
    const release = await hold(page, /\/nav-/)
    await page.goto(STORE)
    const play = page.locator('.hero .play')
    await play.focus()
    await page.keyboard.press('p')
    await page.keyboard.press('ArrowLeft')
    await expect(play).toHaveAccessibleName('Play Wirt Dash')
    await expect(play).toBeFocused()
    release()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('link', { name: 'Details' })).toBeFocused()
    expect(await started(page)).toEqual([])
  })

  test('P opens the game', async ({ page }) => {
    await page.route('https://kaushrajesh.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>The game</title>' }))
    await openLibrary(page)
    await page.keyboard.press('4')
    await expect(card(page, 'Wirt Dash')).toBeFocused()
    await page.keyboard.press('p')
    await expect(page).toHaveURL('https://kaushrajesh.com/wirt-dash/')
  })

  test('P held down starts the game once, and works again if that was stopped', async ({ page }) => {
    await stopGames(page)
    await openLibrary(page)
    await page.keyboard.press('4')
    await expect(card(page, 'Wirt Dash')).toBeFocused()
    await page.keyboard.down('p')
    await later(page)
    await page.keyboard.down('p')
    expect(await started(page)).toEqual(['/wirt-dash/'])
    await page.keyboard.up('p')
    await page.keyboard.press('p')
    expect(await started(page)).toEqual(['/wirt-dash/', '/wirt-dash/'])
  })

  test('P does nothing for a locked game, away from a game or under a dialog, and Ctrl+P still prints', async ({ page }) => {
    await stopGames(page)
    const pressP = async () => {
      await page.keyboard.press('p')
      expect(await started(page)).toEqual([])
    }
    await openLibrary(page)
    await page.keyboard.press('2')
    await expect(card(page, 'Cyberworlds')).toBeFocused()
    await pressP()
    await page.keyboard.press('3')
    await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()
    expect(await leavesAlone(page, 'p', 'ctrlKey')).toBe(true)
    expect(await started(page)).toEqual([])
    await page.keyboard.press('?')
    await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toBeVisible()
    await pressP()
    await page.keyboard.press('Escape')
    await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()
    for (const link of [page.getByRole('navigation').getByRole('link', { name: 'Library' }), strip(page).getByRole('link', { name: 'Open Saves' })]) {
      await link.focus()
      await pressP()
      await expect(link).toBeFocused()
    }

    await page.goto(`${STORE}games/fuhdev/`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: /^View full screen/ }).focus()
    await page.keyboard.press('Enter')
    const box = page.getByRole('dialog', { name: 'Fuh You Dev Tycoon screenshots' })
    await expect(box).toBeVisible()
    await pressP()
    await expect(box).toBeVisible()
  })

  test('the bar along the bottom offers P for a game that can be played, and the other hints stay put', async ({ page }) => {
    await openLibrary(page)
    const play = page.locator('.legend span').filter({ hasText: 'Play' })
    const move = page.locator('.legend span').filter({ hasText: 'Move' })
    await expect(play).toBeHidden()
    const before = await move.boundingBox()
    await page.keyboard.press('1')
    await expect(play).toBeVisible()
    expect(await move.boundingBox()).toEqual(before)
    await line(page, 'NIGHTLINE 90').getByRole('link').focus()
    await expect(play).toBeHidden()
    await page.keyboard.press('2')
    await expect(card(page, 'Cyberworlds')).toBeFocused()
    await expect(play).toBeHidden()
    await page.keyboard.press('Enter')
    await expect(page.locator('.playbar .play')).toBeFocused()
    await expect(play).toBeHidden()
    await page.goto(`${STORE}games/fuhdev/`)
    await expect(play).toBeVisible()
    await page.goto(`${STORE}saves/`)
    await expect(move).toBeVisible()
    await expect(play).toBeHidden()
  })

  test('the bar along the bottom has the keys of the page it is on, in one row on the narrowest screen that shows it', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    const hints = page.locator('.legend > :visible')
    const shows = async (...words: string[]) => {
      // A hint can hold words for more than one place, so this reads what is drawn.
      await expect.poll(async () => (await hints.allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim())).toEqual(['? Shortcuts', ...words])
      const boxes = await hints.evaluateAll((nodes) => nodes.map((node) => [node.getBoundingClientRect(), node.scrollWidth - node.clientWidth] as const))
      for (const [index, [box, over]] of boxes.entries()) {
        expect(over).toBeLessThanOrEqual(0)
        expect(box.height).toBeLessThan(30)
        if (index) expect(box.left).toBeGreaterThan(boxes[index - 1]![0].right)
      }
      expect(boxes.at(-1)![0].right).toBeLessThan(1024)
    }
    const move = '← → ↑ ↓ Move'
    const turn = '1–4 / LB RB Switch'
    await openLibrary(page)
    await shows(move, 'Enter Open', turn)
    await page.keyboard.press('1')
    await shows('P Play', move, 'Enter Details', turn)
    const enter = page.locator('.legend .enter')
    const before = await enter.boundingBox()
    await page.keyboard.press('ArrowUp')
    await expect(page.locator('.hero .play')).toBeFocused()
    await shows('P Play', move, 'Enter Open', turn)
    expect(await enter.boundingBox()).toEqual(before)
    await page.keyboard.press('ArrowRight')
    await shows('P Play', move, 'Enter Details', turn)

    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(`${STORE}games/nightline-90/`)
    await shows('P Play', 'PgUp PgDn / LB RB Prev/Next', 'Esc / B Back')
    await page.keyboard.press('PageDown')
    await expect(page).toHaveURL(`${STORE}games/cyberworlds/`)
    await shows('PgUp PgDn / LB RB Prev/Next', 'Esc / B Back')

    for (const name of ['Saves', 'Support']) {
      await page.getByRole('navigation').getByRole('link', { name }).click()
      await shows(move, 'Enter Select', 'Esc / B Back')
    }
  })

  test('a row on Saves opens to the right and is there to come back to', async ({ page }) => {
    await openSaves(page, '#nightline-90')
    await slot(page, 'NIGHTLINE 90').focus()
    await page.keyboard.press('End')
    await expect(slot(page, 'Wirt Dash')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(slot(page, 'Wirt Dash')).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('tab', { selected: true })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('button', { name: 'Import JSON' })).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(slot(page, 'Wirt Dash')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(slot(page, 'NIGHTLINE 90')).toBeFocused()
  })

  test('a dialog gives focus back, or passes it on when the key that opened it has gone', async ({ page }) => {
    await signIn(page, newName())
    await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
    await openSaves(page, '#cyberworlds')

    const remove = page.getByRole('button', { name: 'Delete cloud save' })
    await remove.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(remove).toBeFocused()

    // With the save gone there is nothing left to delete, so the copy it was in takes over.
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByRole('tab', { selected: true })).toBeFocused()

    const leave = page.getByRole('button', { name: 'Delete account', exact: true })
    await leave.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: 'Keep account' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(leave).toBeFocused()
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Playing as a guest' })).toBeVisible()
    await expect(slot(page, 'Cyberworlds')).toBeFocused()
  })

  test('rapid route switching leaves no stale focus or leaked window listeners', async ({ page }) => {
    await page.addInitScript(() => {
      const counts: Record<string, number> = { keydown: 0, pointerdown: 0 }
      const origAdd = window.addEventListener.bind(window)
      const origRemove = window.removeEventListener.bind(window)
      window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
        if (type in counts) counts[type] = counts[type]! + 1
        return origAdd(type, listener, options)
      }) as typeof window.addEventListener
      window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
        if (type in counts) counts[type] = counts[type]! - 1
        return origRemove(type, listener, options)
      }) as typeof window.removeEventListener
      Object.assign(window, { __listenerCounts: counts })
    })

    await openLibrary(page)
    const initialCounts = await page.evaluate(() => ({ ...(window as unknown as { __listenerCounts: Record<string, number> }).__listenerCounts }))

    const nav = (name: string) => page.getByRole('navigation').getByRole('link', { name })
    for (let i = 0; i < 3; i++) {
      await page.getByRole('link', { name: 'Details' }).click()
      await nav('Saves').click()
      await nav('Support').click()
      await nav('Library').click()
    }
    await expect(page).toHaveURL(STORE)
    await expect(page.getByRole('list', { name: 'Library' })).toBeVisible()

    // Clear click focus (Chromium keeps focus on the clicked nav link; WebKit does not) so ArrowRight targets [data-first].
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())

    // Keyboard navigation after rapid switching lands cleanly on [data-first] and responds once per key press.
    await page.keyboard.press('ArrowRight')
    await expect(card(page, 'NIGHTLINE')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(card(page, 'Cyberworlds')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(`${STORE}games/cyberworlds/`)
    await expect(page.getByRole('button', { name: /^Cyberworlds is locked/ })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(STORE)
    await expect(card(page, 'Cyberworlds')).toBeFocused()

    // No keydown or pointerdown listeners leaked or accumulated during route churn.
    const afterCounts = await page.evaluate(() => ({ ...(window as unknown as { __listenerCounts: Record<string, number> }).__listenerCounts }))
    expect(afterCounts).toEqual(initialCounts)
  })
})

test.describe('the shortcuts sheet', () => {
  const sheet = (page: Page) => page.getByRole('dialog', { name: 'Shortcuts' })

  test('opens on ? from any page, is fetched once, and gives the focus back', async ({ page }, info) => {
    const chunks: string[] = []
    page.on('request', (request) => request.url().includes('/Shortcuts-') && chunks.push(request.url()))
    await openLibrary(page)
    expect(chunks).toEqual([])
    await page.keyboard.press('ArrowRight')
    await expect(card(page, 'NIGHTLINE')).toBeFocused()
    await page.keyboard.press('?')
    await expect(sheet(page)).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: 'Close' })).toBeFocused()
    await expect(sheet(page).getByRole('row')).toHaveText(
      ['ActionKeyboardGamepad', 'Move←→↑↓D-padLeft stick', 'First or last in a rowHomeEndNone', 'Switch game in Library1–4LBRB', 'Switch game page or savePgUpPgDnLBRB', 'Switch full-screen picture←→LBRB', 'Jump to picture1–9HomeEndNone', 'Compare save copiesCNone', 'Play the game in focusPX', 'Open or chooseEnterA', 'Go back or closeEscB', 'Show shortcuts?Menu'],
    )
    await expectNoSidewaysScroll(page)
    expect(await sheet(page).evaluate((node) => [node.scrollWidth - node.clientWidth, node.scrollHeight - node.clientHeight])).toEqual([0, 0])
    await page.waitForTimeout(300)
    await page.screenshot({ path: `test-results/screens/shortcuts-${info.project.name}.png`, scale: 'device' })
    if (!info.project.use.isMobile) {
      for (const width of [320, 360, 390, 520, 640, 834, 1024, 1440]) {
        await page.setViewportSize({ width, height: 600 })
        expect(await sheet(page).evaluate((node) => [node.scrollWidth - node.clientWidth, node.scrollHeight - node.clientHeight])).toEqual([0, 0])
      }
    }

    // The arrows stay inside, and Escape closes the sheet, not the page.
    await page.keyboard.press('ArrowDown')
    await expect(sheet(page).getByRole('button', { name: 'Close' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toBeHidden()
    await expect(card(page, 'NIGHTLINE')).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(`${STORE}games/nightline-90/`)
    const play = page.locator('.playbar .play')
    await expect(play).toBeFocused()
    await page.keyboard.press('?')
    await expect(sheet(page)).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(sheet(page)).toBeHidden()
    await expect(play).toBeFocused()
    await expect(page).toHaveURL(`${STORE}games/nightline-90/`)
    // A delayed close event from the first sheet must not dismiss the next one.
    await page.keyboard.press('?')
    await expect(sheet(page)).toBeVisible()
    await page.evaluate(() => {
      for (let i = 0; i < 2; i++) document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))
    })
    await expect(sheet(page).getByRole('button', { name: 'Close' })).toBeFocused()
    await page.goBack()
    await expect(sheet(page)).toHaveCount(0)
    await expect(card(page, 'NIGHTLINE')).toBeFocused()
    expect(chunks).toHaveLength(1)
  })

  test('shows the whole ring round Close, whether or not every row fits', async ({ page, isMobile }) => {
    test.skip(isMobile, 'sets its own sizes')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const [width, height, fits] of [
      [320, 568, false], [320, 600, true], [320, 760, true], [320, 844, true],
      [390, 600, true], [390, 745, true], [390, 760, true], [390, 790, true],
      [1440, 540, false], [1440, 600, true], [1440, 720, true],
    ] as const) {
      await page.setViewportSize({ width, height })
      // The sheet keeps its scroll between openings, so each size starts on a new page.
      await openLibrary(page)
      await page.keyboard.press('?')
      const close = sheet(page).getByRole('button', { name: 'Close' })
      await expect(close).toBeFocused()
      await expect(close).toHaveCSS('outline-style', 'solid')
      expect(await close.evaluate((key) => {
        const box = key.closest('dialog')!
        const { outlineWidth, outlineOffset } = getComputedStyle(key)
        const ring = parseFloat(outlineWidth) + parseFloat(outlineOffset)
        const [inner, outer] = [key.getBoundingClientRect(), box.getBoundingClientRect()]
        return {
          fits: box.scrollHeight === box.clientHeight,
          wide: box.scrollWidth - box.clientWidth,
          whole: inner.top - ring >= outer.top && inner.bottom + ring <= outer.bottom && inner.left - ring >= outer.left && inner.right + ring <= outer.right,
        }
      }), `at ${width}x${height}`).toEqual({ fits, wide: 0, whole: true })
    }
  })

  test('stays shut over another dialog and while someone is typing', async ({ page }) => {
    await signIn(page, newName())
    await agree(page, 'cyberworlds', 'cyberworlds.journey', { zenith: { awakened: true } })
    await keep(page, { 'cyberworlds.journey': { zenith: { awakened: false } } })
    await openSaves(page, '#cyberworlds')
    await page.getByRole('button', { name: 'Delete cloud save' }).click()
    await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused()
    await page.keyboard.press('?')
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.evaluate(() => {
      for (const target of [window, document, document.body.appendChild(document.createTextNode(''))]) {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))
      }
      document.querySelector('main')!.insertAdjacentHTML('beforeend', '<input><textarea></textarea><select></select><div contenteditable><b>edit</b></div>')
    })
    for (const selector of ['input:not([hidden])', 'textarea', 'select', '[contenteditable]']) {
      const field = page.locator(selector)
      await field.focus()
      await page.keyboard.press('?')
      await page.keyboard.press('c')
      if (selector === 'textarea' || selector.startsWith('input')) await expect(field).toHaveValue('?c')
      await page.keyboard.press('ArrowLeft')
      await expect(field).toBeFocused()
    }
    await expect(sheet(page)).toHaveCount(0)
  })

  for (const action of ['navigate', 'type', 'toggle', 'cancel', 'close a confirmation']) {
    test(`drops a delayed request to open when you ${action}`, async ({ page, isMobile }) => {
      test.skip(isMobile, 'keyboard')
      if (action === 'close a confirmation') {
        await signIn(page, newName())
        await openSaves(page)
      } else await openLibrary(page)
      const release = await hold(page, /\/Shortcuts-/)
      const chunk = page.waitForRequest(/\/Shortcuts-/)
      await page.keyboard.press('?')
      const request = await chunk
      if (action === 'navigate') {
        await page.getByRole('link', { name: 'Details' }).click()
        await expect(page.locator('.playbar')).toBeVisible()
      } else if (action === 'type') {
        await page.evaluate(() => document.body.appendChild(document.createElement('input')).focus())
      } else if (action === 'close a confirmation') {
        await page.getByRole('button', { name: 'Delete account', exact: true }).click()
        await page.getByRole('button', { name: 'Keep account' }).click()
      } else {
        await page.keyboard.press(action === 'toggle' ? '?' : 'Escape')
      }
      release()
      await page.evaluate(async (url) => {
        await import(url)
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      }, request.url())
      await expect(sheet(page)).toHaveCount(0)
    })
  }

  test('opens from the bar along the bottom, which the arrows pass over', async ({ page, isMobile }) => {
    await openLibrary(page)
    const open = page.getByRole('contentinfo').getByRole('button', { name: 'Shortcuts' })
    if (isMobile) return expect(open).toBeHidden()
    await open.click()
    await expect(sheet(page)).toBeVisible()
    await sheet(page).getByRole('button', { name: 'Close' }).click()
    await expect(sheet(page)).toHaveCount(0)
    await expect(open).toBeFocused()

    await strip(page).getByRole('link', { name: 'Open Saves' }).focus()
    await page.keyboard.press('ArrowDown')
    await expect(open).not.toBeFocused()
  })
})

test('nothing on the way around animates for someone who asked for less motion', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a keyboard')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openLibrary(page)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('End')
  await expect(card(page, 'Wirt Dash')).toBeFocused()
  expect(await page.evaluate(() => document.getAnimations().filter(({ playState }) => playState === 'running').length)).toBe(0)
})

/** A controller that starts unplugged, and a count of the frames the page asks for. */
const fakePads = () => {
  const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) }
  let pads: unknown[] = [null]
  navigator.getGamepads = () => pads as Gamepad[]
  const request = window.requestAnimationFrame.bind(window)
  const state = { frames: 0, pad, plug: (on: boolean) => {
    pads = [on ? pad : null]
    dispatchEvent(new Event(on ? 'gamepadconnected' : 'gamepaddisconnected'))
  } }
  window.requestAnimationFrame = (run) => {
    state.frames++
    return request(run)
  }
  Object.assign(window, { pads: state })
}
type Pads = { pads: { frames: number; pad: { axes: number[]; buttons: { pressed: boolean }[] }; plug(on: boolean): void } }
const plug = (page: Page, on: boolean) => page.evaluate((on) => (window as unknown as Pads).pads.plug(on), on)
/** Long enough for the page to have looked at the controller. */
const twoFrames = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))

test.describe('a controller', () => {
  test.skip(({ isMobile }) => isMobile, 'one screen size is enough')

  test.beforeEach(({ page }) => page.addInitScript(fakePads))

  const framesIn = async (page: Page, ms: number) => {
    const count = () => page.evaluate(() => (window as unknown as Pads).pads.frames)
    const before = await count()
    await page.waitForTimeout(ms)
    return (await count()) - before
  }
  const press = async (page: Page, button: number) => {
    for (const pressed of [true, false]) {
      await page.evaluate(([button, pressed]) => void ((window as unknown as Pads).pads.pad.buttons[button]!.pressed = pressed), [button, pressed] as const)
      await twoFrames(page)
    }
  }
  const [A, B, X, MENU, DOWN, RIGHT] = [0, 1, 2, 9, 13, 15]

  test('is only listened to while it is connected', async ({ page }) => {
    const chunks: string[] = []
    page.on('request', (request) => request.url().includes('/gamepad-') && chunks.push(request.url()))
    await page.goto(STORE, { waitUntil: 'networkidle' })
    expect(await framesIn(page, 500)).toBe(0)
    expect(chunks).toEqual([])
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    expect(chunks).toHaveLength(1)
    await plug(page, false)
    await expect.poll(() => framesIn(page, 300)).toBe(0)
  })

  test('ignores a wake press when the controller reconnects between frames', async ({ page }) => {
    await openLibrary(page)
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    await page.keyboard.press('1')
    await page.evaluate(() => {
      const { plug, pad } = (window as unknown as Pads).pads
      plug(false)
      pad.buttons[5]!.pressed = true
      plug(true)
    })
    await twoFrames(page)
    await expect(card(page, 'NIGHTLINE')).toBeFocused()
  })

  test('stops polling when controller access is revoked and resumes on reconnect', async ({ page }) => {
    await openLibrary(page)
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    const restore = await page.evaluateHandle(() => {
      const read = navigator.getGamepads
      navigator.getGamepads = () => { throw new DOMException('Blocked', 'SecurityError') }
      return () => { navigator.getGamepads = read }
    })
    await twoFrames(page)
    expect(await framesIn(page, 200)).toBe(0)
    await restore.evaluate((allow) => allow())
    await plug(page, true)
    await twoFrames(page)
    await press(page, RIGHT)
    await expect(card(page, 'NIGHTLINE')).toBeFocused()
  })

  test('a button still down when the player comes back to the page is not a press', async ({ page }) => {
    await openLibrary(page)
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    await press(page, RIGHT)
    for (const [back, game] of [['pageshow', 'Cyberworlds'], ['visibilitychange', 'Fuh You Dev Tycoon']] as const) {
      // Tests run with no page kept for Back, so this is only what a kept page hears on its return.
      await page.evaluate(([back, a]) => {
        ;(window as unknown as Pads).pads.pad.buttons[a]!.pressed = true
        if (back === 'pageshow') dispatchEvent(new PageTransitionEvent(back, { persisted: true }))
        else document.dispatchEvent(new Event(back))
      }, [back, A] as const)
      await twoFrames(page)
      await page.evaluate((a) => void ((window as unknown as Pads).pads.pad.buttons[a]!.pressed = false), A)
      await twoFrames(page)
      // Still on the shelf, which has a next card to move to.
      await press(page, RIGHT)
      await expect(card(page, game)).toBeFocused()
    }
    await press(page, A)
    await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
  })

  test('a release seen on return lets the next press through before the next frame', async ({ page }) => {
    await openLibrary(page)
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    await page.keyboard.press('1')
    await page.evaluate(() => {
      const { pad } = (window as unknown as Pads).pads
      pad.buttons[5]!.pressed = true
      dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
      pad.buttons[5]!.pressed = false
      document.dispatchEvent(new Event('visibilitychange'))
      pad.buttons[5]!.pressed = true
    })
    await twoFrames(page)
    await expect(card(page, 'Cyberworlds')).toBeFocused()
  })

  test('X starts the game in focus once, however long it is held', async ({ page }) => {
    await stopGames(page)
    await openLibrary(page)
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    await press(page, RIGHT)
    await expect(card(page, 'NIGHTLINE')).toBeFocused()
    const hold = (pressed: boolean) =>
      page.evaluate(([x, pressed]) => void ((window as unknown as Pads).pads.pad.buttons[x]!.pressed = pressed), [X, pressed] as const)
    await hold(true)
    await expect.poll(() => started(page)).toEqual(['/nightline-90/'])
    await later(page)
    await twoFrames(page)
    expect(await started(page)).toEqual(['/nightline-90/'])
    await hold(false)
    await twoFrames(page)
    await press(page, X)
    expect(await started(page)).toEqual(['/nightline-90/', '/nightline-90/'])
  })

  test('goes from the shelf to a save and back out, with the ring showing', async ({ page }) => {
    await signIn(page, newName())
    await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
    await page.goto(STORE)
    // A mouse first, which would otherwise hide the ring.
    await page.locator('.pitch').click()
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)

    await press(page, RIGHT)
    await expect(card(page, 'NIGHTLINE')).toBeFocused()
    expect(await card(page, 'NIGHTLINE').evaluate((node) => node.matches(':focus-visible'))).toBe(true)
    await press(page, RIGHT)
    await press(page, A)
    await expect(page).toHaveURL(`${STORE}games/cyberworlds/`)
    await expect(page.getByRole('button', { name: /^Cyberworlds is locked/ })).toBeFocused()
    await press(page, RIGHT)
    await press(page, RIGHT)
    await press(page, A)
    await expect(page).toHaveURL(`${STORE}saves/#cyberworlds`)
    await expect(slot(page, 'Cyberworlds')).toBeFocused()

    // B closes a dialog without leaving the page, then leaves it.
    const remove = page.getByRole('button', { name: 'Delete cloud save' })
    await press(page, RIGHT)
    await press(page, DOWN)
    for (let i = 0; i < 3; i++) await press(page, RIGHT)
    await expect(remove).toBeFocused()
    await press(page, A)
    await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused()
    await press(page, MENU)
    await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused()
    await press(page, B)
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(remove).toBeFocused()
    await press(page, B)
    await expect(page).toHaveURL(`${STORE}games/cyberworlds/`)
  })

  test('keeps the controller in the inspector as a refresh removes filters and then the comparison', async ({ page }) => {
    await signIn(page, newName())
    const cloud = { career: { credits: 1 } }
    await agree(page, 'nightline-90', 'nightline90', cloud)
    await keep(page, { nightline90: { career: { credits: 2 }, day: 4 } })
    await openSaves(page, '#nightline-90')
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    const refresh = async (save: object) => {
      await keep(page, { nightline90: save })
      await page.evaluate(() => dispatchEvent(new Event('online')))
    }
    const diff = page.getByRole('region', { name: 'What differs' })
    await page.getByRole('button', { name: 'See changes' }).focus()
    await press(page, A)
    await expect(diff.getByRole('table')).toBeVisible()
    await press(page, DOWN)
    await expect(diff.getByRole('button', { name: 'All 2' })).toBeFocused()
    await refresh({ career: { credits: 3 } })
    await expect(diff).toContainText('1 changed')
    await expect(diff).toBeFocused()
    await press(page, DOWN)
    await expect(page.getByRole('button', { name: 'Export JSON' })).toBeFocused()
    await diff.focus()
    await refresh(cloud)
    await expect(diff).toHaveCount(0)
    await expect(page.getByRole('tab', { selected: true })).toBeFocused()

    // A sync can also finish while the controller is still on the button that opened the comparison.
    await refresh({ career: { credits: 4 } })
    await page.getByRole('button', { name: 'See changes' }).focus()
    await press(page, A)
    await expect(page.getByRole('button', { name: 'Hide changes' })).toBeFocused()
    await refresh(cloud)
    await expect(diff).toHaveCount(0)
    await expect(page.getByRole('tab', { selected: true })).toBeFocused()
  })

  test('B puts the comparison away from its filter before it leaves Saves', async ({ page }) => {
    await signIn(page, newName())
    await agree(page, 'nightline-90', 'nightline90', { career: { credits: 1 } })
    await keep(page, { nightline90: { career: { credits: 2 }, day: 4 } })
    await openSaves(page, '#nightline-90')
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    const diff = page.getByRole('region', { name: 'What differs' })
    await page.getByRole('button', { name: 'See changes' }).focus()
    await press(page, A)
    await expect(diff.getByRole('table')).toBeVisible()
    await press(page, DOWN)
    await press(page, RIGHT)
    await expect(diff.getByRole('button', { name: 'Changed 1' })).toBeFocused()
    await press(page, B)
    await expect(diff).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'See changes' })).toBeFocused()
    await expect(page.getByRole('button', { name: 'See changes' })).toHaveCSS('outline-style', 'solid')
    await expect(page).toHaveURL(`${STORE}saves/#nightline-90`)
    await press(page, B)
    await expect(page).toHaveURL(STORE)
  })

  test('goes from PLAY to the save on its own page, and B comes back to the key that led there', async ({ page }) => {
    await page.goto(STORE)
    await keep(page, { 'cyberworlds.journey': { zenith: { awakened: true } } })
    await page.goto(`${STORE}games/cyberworlds/`)
    await expect(page.getByRole('button', { name: 'Export save' })).toBeEnabled()
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    const manage = page.getByRole('link', { name: 'Manage save' })
    await press(page, RIGHT)
    await expect(page.locator('.playbar .play')).toBeFocused()
    await press(page, RIGHT)
    await press(page, RIGHT)
    await expect(manage).toBeFocused()
    await press(page, A)
    await expect(page).toHaveURL(`${STORE}saves/#cyberworlds`)
    await expect(page.locator('.slot').filter({ hasText: 'Cyberworlds' })).toBeFocused()
    await expect(page.locator('.slot').filter({ hasText: 'Cyberworlds' })).toHaveAttribute('aria-expanded', 'true')
    await press(page, B)
    await expect(page).toHaveURL(`${STORE}games/cyberworlds/`)
    await expect(manage).toBeFocused()
  })

  test('the shoulders go round the games in the Library, and do nothing under a dialog', async ({ page }) => {
    const [LB, RB, UP] = [4, 5, 12]
    await openLibrary(page)
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    for (const [button, game] of [[LB, 'Wirt Dash'], [RB, 'NIGHTLINE'], [RB, 'Cyberworlds'], [RB, 'Fuh You Dev Tycoon']] as const) {
      await press(page, button)
      await expect(card(page, game)).toBeFocused()
    }
    await press(page, MENU)
    await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toBeVisible()
    await press(page, RB)
    await press(page, B)
    await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()

    const hero = page.getByRole('region', { name: 'Spotlight' })
    await press(page, UP)
    await press(page, LB)
    await expect(hero.getByRole('button', { name: /^Cyberworlds is locked/ })).toBeFocused()
    await press(page, LB)
    await expect(hero.getByRole('link', { name: 'Play NIGHTLINE' })).toBeFocused()
  })

  test('the shoulders go round the games on their own pages, and B goes back the way they came', async ({ page }) => {
    const [LB, RB] = [4, 5]
    const play = page.locator('.playbar .play')
    await openLibrary(page)
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    await press(page, RIGHT)
    await press(page, A)
    await expect(page).toHaveURL(`${STORE}games/nightline-90/`)
    for (const [button, id] of [[LB, 'wirt-dash'], [RB, 'nightline-90'], [RB, 'cyberworlds'], [RB, 'fuhdev']] as const) {
      await press(page, button)
      await expect(page).toHaveURL(`${STORE}games/${id}/`)
      await expect(play).toBeFocused()
    }

    // Under the shortcuts the page stays put.
    const visited = await page.evaluate(() => history.length)
    await press(page, MENU)
    await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toBeVisible()
    await press(page, RB)
    await press(page, B)
    await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toHaveCount(0)
    await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
    expect(await page.evaluate(() => history.length)).toBe(visited)

    for (const id of ['cyberworlds', 'nightline-90', 'wirt-dash', 'nightline-90']) {
      await press(page, B)
      await expect(page).toHaveURL(`${STORE}games/${id}/`)
      await expect(play).toBeFocused()
    }
    await press(page, B)
    await expect(card(page, 'NIGHTLINE')).toBeFocused()
  })

  test('the shoulders go round the saves from beside them, do nothing under a dialog, and B leaves in one press', async ({ page }) => {
    const [LB, RB] = [4, 5]
    await openLibrary(page)
    await keep(page, { nightline90: { career: { credits: 1 } }, 'cyberworlds.journey': { zenith: { awakened: true } } })
    await openLibrary(page)
    await page.getByRole('navigation').getByRole('link', { name: 'Saves' }).click()
    await expect(page.getByRole('heading', { name: 'What you see in a game' })).toBeVisible()
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    for (const [button, game, id] of [[RB, 'Cyberworlds', 'cyberworlds'], [LB, 'NIGHTLINE 90', 'nightline-90'], [LB, 'Wirt Dash', 'wirt-dash'], [RB, 'NIGHTLINE 90', 'nightline-90']] as const) {
      await press(page, button)
      await expect(slot(page, game)).toHaveAttribute('aria-expanded', 'true')
      await expect(slot(page, game)).toBeFocused()
      await expect(page).toHaveURL(`${STORE}saves/#${id}`)
    }
    const remove = page.getByRole('button', { name: 'Delete from this device' })
    await remove.focus()
    await press(page, RB)
    await expect(slot(page, 'Cyberworlds')).toHaveAttribute('aria-expanded', 'true')
    await expect(remove).toBeFocused()
    await press(page, A)
    await expect(page.getByRole('dialog', { name: 'Delete the Cyberworlds save from this device?' })).toBeVisible()
    await press(page, RB)
    await expect(page).toHaveURL(`${STORE}saves/#cyberworlds`)
    await press(page, B)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(remove).toBeFocused()
    await press(page, B)
    await expect(page).toHaveURL(STORE)
  })

  test('a narrow page shows the controls of the controller that is connected, until told otherwise', async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 900 })
    await openLibrary(page)
    const controls = page.getByRole('group', { name: 'Show controls for' })
    const shown = controls.getByRole('button', { pressed: true })
    await page.getByRole('link', { name: 'Details' }).click()
    await expect(shown).toHaveText('Keyboard')
    await page.goBack()
    await plug(page, true)
    await page.getByRole('link', { name: 'Details' }).click()
    await expect(shown).toHaveText('Gamepad')
    await expect(page.getByRole('row', { name: /^Boost/ })).toHaveText('BoostShiftASlide up from Gas')
    await expect(page.getByRole('cell', { name: 'A', exact: true })).toBeVisible()
    await expect(page.getByRole('cell', { name: 'Shift' })).toBeHidden()
    await controls.getByRole('button', { name: 'Touch' }).click()
    await page.getByRole('link', { name: 'Previous game' }).click()
    await expect(page).toHaveURL(`${STORE}games/wirt-dash/`)
    await expect(shown).toHaveText('Touch')
  })

  test('a file with every save is reviewed, confirmed and put away from the controller', async ({ page }) => {
    const [UP, LEFT] = [12, 14]
    const journey = (...worlds: string[]) => Object.fromEntries(worlds.map((world) => [world, { awakened: true }]))
    await openLibrary(page)
    await keep(page, { 'cyberworlds.journey': journey('zenith') })
    await openSaves(page, '#cyberworlds')
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const pick = (name: string) => page.getByRole('checkbox', { name })
    const choose = async () => {
      const saves = {
        cyberworlds: { source: 'device', save: journey('zenith', 'forge') },
        fuhdev: { source: 'device', save: { 'fuhdev.ride.v1': { route: 4 } } },
      }
      await page.getByLabel('File with every save').setInputFiles({ name: 'saves.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ saves })) })
      await expect(button('Import 2 saves')).toBeFocused()
    }

    // B puts the file away from inside it, and from the bar at the top, before it leaves the page.
    await choose()
    await press(page, UP)
    await expect(pick('Fuh You Dev Tycoon')).toBeFocused()
    await press(page, B)
    await expect(button('Import bundle')).toBeFocused()
    await expect(button('Import bundle')).toHaveCSS('outline-style', 'solid')
    await choose()
    await page.getByRole('navigation').getByRole('link', { name: 'Saves' }).focus()
    await press(page, B)
    await expect(page.getByRole('region', { name: 'Saves to import' })).toHaveCount(0)
    await expect(button('Import bundle')).toBeFocused()
    await expect(page).toHaveURL(`${STORE}saves/#cyberworlds`)

    // Above the first game, one key clears them all and brings them all back.
    await choose()
    for (let i = 0; i < 3; i++) await press(page, UP)
    await expect(button('Clear')).toBeFocused()
    await press(page, A)
    await expect(button('Select all')).toBeFocused()
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0)
    await press(page, A)
    await expect(button('Clear')).toBeFocused()
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2)
    await press(page, DOWN)
    await expect(pick('Cyberworlds')).toBeFocused()
    await press(page, DOWN)
    await press(page, A)
    await expect(pick('Fuh You Dev Tycoon')).not.toBeChecked()
    await press(page, DOWN)
    await expect(button('Cancel')).toBeFocused()
    await press(page, RIGHT)
    await expect(button('Import 1 save')).toBeFocused()
    await press(page, A)
    await expect(button('Keep it')).toBeFocused()
    await press(page, RIGHT)
    await expect(button('Replace save')).toBeFocused()
    // B answers no, and leaves the file up.
    await press(page, B)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(button('Import 1 save')).toBeFocused()
    await press(page, LEFT)
    await expect(button('Cancel')).toBeFocused()
    await press(page, RIGHT)
    await press(page, A)
    await press(page, RIGHT)
    await press(page, A)
    await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toHaveText('Imported to this device: Cyberworlds.')
    await expect(button('Import bundle')).toBeFocused()
    expect(await page.evaluate(() => [localStorage.getItem('cyberworlds.journey'), localStorage.getItem('fuhdev.ride.v1')])).toEqual([JSON.stringify(journey('zenith', 'forge')), null])
  })

  test('the D-pad reaches both ends of the shortcuts in a short window', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 360 })
    await openLibrary(page)
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    await press(page, MENU)
    const sheet = page.getByRole('dialog', { name: 'Shortcuts' })
    const close = sheet.getByRole('button', { name: 'Close' })
    await expect(close).toBeFocused()
    await press(page, 12) // Up
    await expect(sheet.getByRole('heading')).toBeInViewport({ ratio: 1 })
    await press(page, DOWN)
    await expect(close).toBeInViewport({ ratio: 1 })
    await press(page, B)
    await expect(sheet).toBeHidden()
    expect(await page.evaluate(() => scrollY)).toBe(0)
  })

  test('Menu toggles the shortcuts and B or Close returns focus to the game', async ({ page }) => {
    await openLibrary(page)
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    await press(page, RIGHT)
    await press(page, RIGHT)
    await press(page, A)
    const locked = page.getByRole('button', { name: /^Cyberworlds is locked/ })
    await expect(locked).toBeFocused()
    const sheet = page.getByRole('dialog', { name: 'Shortcuts' })
    for (const close of [B, A, MENU]) {
      await press(page, MENU)
      await expect(sheet.getByRole('button', { name: 'Close' })).toBeFocused()
      await press(page, close)
      await expect(sheet).toHaveCount(0)
      await expect(locked).toBeFocused()
      await expect(page).toHaveURL(`${STORE}games/cyberworlds/`)
    }
  })

  test('a stick held to one side walks along the shelf, and a button held down acts once', async ({ page }) => {
    await openLibrary(page)
    // Already leaning when it wakes, which is not a choice.
    const lean = async (x: number) => {
      await page.evaluate((x) => void ((window as unknown as Pads).pads.pad.axes[0] = x), x)
      await twoFrames(page)
    }
    await lean(1)
    await plug(page, true)
    await expect.poll(() => framesIn(page, 300)).toBeGreaterThan(0)
    await expect(page.locator('.shelf a:focus')).toHaveCount(0)
    await lean(0)
    await press(page, RIGHT)
    await expect(card(page, 'NIGHTLINE')).toBeFocused()
    await lean(1)
    await expect(card(page, 'Wirt Dash')).toBeFocused()
    await lean(0)

    await page.evaluate(() => void ((window as unknown as Pads).pads.pad.buttons[0]!.pressed = true))
    await expect(page).toHaveURL(`${STORE}games/wirt-dash/`)
    await page.waitForTimeout(700)
    await expect(page).toHaveURL(`${STORE}games/wirt-dash/`)
  })

  test('disconnects and reconnects cleanly mid-session without duplicating chunks or firing wake presses', async ({ page }) => {
    const chunks: string[] = []
    page.on('request', (request) => request.url().includes('/gamepad-') && chunks.push(request.url()))
    await openLibrary(page)

    // Connect and navigate to Cyberworlds game page.
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    expect(chunks).toHaveLength(1)
    await press(page, RIGHT)
    await press(page, RIGHT)
    await press(page, A)
    await expect(page).toHaveURL(`${STORE}games/cyberworlds/`)
    await expect(page.getByRole('button', { name: /^Cyberworlds is locked/ })).toBeFocused()

    // Disconnect mid-session: polling stops completely and button input while unplugged does nothing.
    await plug(page, false)
    await expect.poll(() => framesIn(page, 250)).toBe(0)
    await press(page, B)
    await expect(page).toHaveURL(`${STORE}games/cyberworlds/`)

    // Reconnect mid-session while B is held down: wake press is ignored, polling resumes, no extra chunk fetch.
    await page.evaluate((b) => void ((window as unknown as Pads).pads.pad.buttons[b]!.pressed = true), B)
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    expect(chunks).toHaveLength(1)
    await expect(page).toHaveURL(`${STORE}games/cyberworlds/`)

    // Release B, then press B cleanly to return to Library and keep navigating.
    await page.evaluate((b) => void ((window as unknown as Pads).pads.pad.buttons[b]!.pressed = false), B)
    await twoFrames(page)
    await press(page, B)
    await expect(page).toHaveURL(STORE)
    await expect(card(page, 'Cyberworlds')).toBeFocused()
    expect(await card(page, 'Cyberworlds').evaluate((node) => node.matches(':focus-visible'))).toBe(true)
    await press(page, RIGHT)
    await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()

    // Final disconnect stops RAF loop again.
    await plug(page, false)
    await expect.poll(() => framesIn(page, 250)).toBe(0)
  })

  test('opens the screenshots with A, turns them with the D-pad and shoulders, and leaves with B', async ({ page }) => {
    const [LB, RB, LEFT] = [4, 5, 14]
    await page.goto(`${STORE}games/fuhdev/`, { waitUntil: 'networkidle' })
    await plug(page, true)
    await expect.poll(() => framesIn(page, 200)).toBeGreaterThan(0)
    const enlarge = page.getByRole('button', { name: /^View full screen/ })
    const box = page.getByRole('dialog', { name: 'Fuh You Dev Tycoon screenshots' })
    await page.locator('.playbar .play').focus()
    await press(page, DOWN)
    await expect(enlarge).toBeFocused()
    await expect(enlarge).toHaveAccessibleName('View full screen: Yelling down the aisle of the 22 Illini')

    await press(page, A)
    const frame = box.locator('.pips [aria-current="true"]')
    await expect(frame).toHaveText('1')
    for (const [button, count] of [[RIGHT, 2], [RB, 3], [RB, 4], [RB, 1], [LB, 4], [LEFT, 3], [A, 4]] as const) {
      await press(page, button)
      await expect(frame).toHaveText(String(count))
    }
    await press(page, MENU)
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await press(page, B)
    await expect(box).toHaveCount(0)
    await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
    await expect(enlarge).toBeFocused()
    await expect(enlarge).toHaveAccessibleName('View full screen: A hit lands in the fight outside McDonald’s')
    expect(await page.locator('.reel').evaluate((reel) => getComputedStyle(reel).outlineStyle)).toBe('solid')
  })
})

test('a narrow game page that is already open follows a controller in and out, until a device is chosen', async ({ page, isMobile }) => {
  await page.addInitScript(fakePads)
  await page.setViewportSize({ width: 600, height: 900 })
  await page.goto(`${STORE}games/nightline-90/`, { waitUntil: 'networkidle' })
  const controls = page.getByRole('group', { name: 'Show controls for' })
  const shown = controls.getByRole('button', { pressed: true })
  // A finger is in hand whatever else is plugged in.
  const [alone, plugged, picked] = isMobile ? ['Touch', 'Touch', 'Keyboard'] : ['Keyboard', 'Gamepad', 'Touch']
  await expect(shown).toHaveText(alone)
  for (const [on, device] of [[true, plugged], [false, alone], [true, plugged]] as const) {
    await plug(page, on)
    await twoFrames(page)
    await expect(shown).toHaveText(device)
  }
  await controls.getByRole('button', { name: picked }).click()
  for (const on of [false, true]) {
    await plug(page, on)
    await twoFrames(page)
    await expect(shown).toHaveText(picked)
  }
})
