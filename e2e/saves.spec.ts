import type { Page } from '@playwright/test'
import { agree, allowConsole, API, expect, expectNoSidewaysScroll, hold, keep, newName, putSave, signIn, STORE, test } from './player'

const slot = (page: Page, game: string) => page.locator('button.slot').filter({ hasText: game })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const box = (page: Page) => page.getByRole('tabpanel')
const said = (page: Page) => page.locator('.inspector > .keys').getByRole('status')

async function openSaves(page: Page, hash = '') {
  await page.goto(`${STORE}saves/${hash}`)
  await expect(page.locator('.account')).toHaveAttribute('data-status', /guest|signed-in/)
  await expect(page.getByRole('heading', { name: 'What you see in a game' })).toBeVisible()
}

/** The save that is open, in the list and in the address. */
async function expectOpen(page: Page, game: string, id: string) {
  await expect(slot(page, game)).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.slot[aria-expanded=true]')).toHaveCount(1)
  await expect(page).toHaveURL(`${STORE}saves/#${id}`)
}

const NIGHTLINE = { version: 1, career: { stars: { 'hub-0': 1 } } }
const CYBERWORLDS = { zenith: { awakened: true } }
/** Three games with a save, and Wirt Dash with none. */
const keepThree = (page: Page) => keep(page, { nightline90: NIGHTLINE, 'cyberworlds.journey': CYBERWORLDS, 'fuhdev.ride.v1': { route: 2 } })

test.describe('Page Up and Page Down on Saves', () => {
  test('go round the games from anywhere on the page, and Back still leaves it in one step', async ({ page }) => {
    await page.goto(STORE)
    await keepThree(page)
    await page.reload({ waitUntil: 'networkidle' })
    await page.getByRole('navigation').getByRole('link', { name: 'Saves' }).click()
    await expect(page.getByRole('heading', { name: 'What you see in a game' })).toBeVisible()
    const visited = await page.evaluate(() => history.length)

    // From above the slots, the focus goes to the slot and all of the save comes into view.
    await button(page, 'Export all saves').focus()
    await page.keyboard.press('PageDown')
    await expectOpen(page, 'Cyberworlds', 'cyberworlds')
    await expect(slot(page, 'Cyberworlds')).toBeFocused()
    await expect(slot(page, 'Cyberworlds')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.inspector')).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('PageUp')
    await expectOpen(page, 'NIGHTLINE 90', 'nightline-90')
    await page.keyboard.press('PageUp')
    await expectOpen(page, 'Wirt Dash', 'wirt-dash')
    await expect(slot(page, 'Wirt Dash')).toBeFocused()
    await page.keyboard.press('PageDown')
    await expectOpen(page, 'NIGHTLINE 90', 'nightline-90')

    // From beside them, it stays on the same control for as long as the next save has it.
    for (const control of [button(page, 'Export JSON'), button(page, 'Copy JSON'), box(page)]) {
      await control.focus()
      await page.keyboard.press('PageDown')
      await expectOpen(page, 'Cyberworlds', 'cyberworlds')
      await expect(control).toBeFocused()
      await expect(control).toBeInViewport({ ratio: 1 })
      await expect(box(page)).toContainText('"awakened": true')
      await page.keyboard.press('PageUp')
      await expectOpen(page, 'NIGHTLINE 90', 'nightline-90')
      await expect(control).toBeFocused()
    }
    await button(page, 'Copy JSON').focus()
    await page.keyboard.press('PageUp')
    await expectOpen(page, 'Wirt Dash', 'wirt-dash')
    await expect(page.getByRole('tab', { selected: true })).toBeFocused()

    // Held down, it turns once.
    await page.keyboard.down('PageDown')
    for (let i = 0; i < 3; i++) await page.keyboard.down('PageDown')
    await page.keyboard.up('PageDown')
    await expectOpen(page, 'NIGHTLINE 90', 'nightline-90')

    expect(await page.evaluate(() => history.length)).toBe(visited)
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(STORE)
  })

  test('leave typing, other shortcuts and an open dialog alone', async ({ page }) => {
    await page.goto(STORE)
    await keepThree(page)
    await openSaves(page, '#cyberworlds')
    const still = () => expectOpen(page, 'Cyberworlds', 'cyberworlds')

    await page.evaluate(() => document.querySelector('main')!.insertAdjacentHTML('beforeend', '<input><textarea></textarea><select></select><div contenteditable><b>edit</b></div>'))
    for (const selector of ['input:not([hidden])', 'textarea', 'select', '[contenteditable]']) {
      await page.locator(selector).focus()
      await page.keyboard.press('PageDown')
      await expect(page.locator(selector)).toBeFocused()
      await still()
    }
    await slot(page, 'Cyberworlds').focus()
    const untouched = await page.evaluate(() =>
      [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }, { keyCode: 229 }].map((extra) =>
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true, ...extra }))))
    expect(untouched).toEqual([true, true, true, true, true])
    await still()

    await button(page, 'Delete from this device').click()
    const question = page.getByRole('dialog', { name: 'Delete the Cyberworlds save from this device?' })
    await expect(question.getByRole('button', { name: 'Keep it' })).toBeFocused()
    for (const key of ['PageDown', 'PageUp']) await page.keyboard.press(key)
    await expect(question.getByRole('button', { name: 'Keep it' })).toBeFocused()
    await still()
    await page.keyboard.press('Escape')
    await page.keyboard.press('?')
    await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toBeVisible()
    await page.keyboard.press('PageDown')
    await still()
  })

  test('do not rewrite the page that Back is already on its way to', async ({ page }) => {
    const release = await hold(page, /\/GameView-/)
    await openSaves(page)
    // A tab that was reloaded here has the game's page behind it, and not yet what draws it.
    await page.evaluate(() => {
      history.replaceState({ depth: 0 }, '', '/kslop/games/fuhdev/')
      history.pushState({ depth: 1 }, '', '/kslop/saves/')
    })
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
    await page.keyboard.press('PageDown')
    await expect(slot(page, 'Cyberworlds')).toHaveAttribute('aria-expanded', 'true')
    await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
    release()
    await expect(page.locator('.playbar .play')).toBeVisible()
    await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
  })

  test('queued and rapid turns wrap without exhausting browser history', async ({ page }) => {
    const release = await hold(page, /\/nav-/)
    await openSaves(page)
    await page.evaluate(() => {
      for (let i = 0; i < 105; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }))
    })
    release()
    await expectOpen(page, 'Cyberworlds', 'cyberworlds')
    await expect(slot(page, 'Cyberworlds')).toBeFocused()
    // Once the keys are loaded, each press arrives separately.
    for (let i = 0; i < 105; i++) await page.keyboard.press('PageUp')
    await expectOpen(page, 'NIGHTLINE 90', 'nightline-90')
  })

  test('a reload immediately after two turns opens the second save', async ({ page }) => {
    await openSaves(page, '#nightline-90')
    await page.waitForLoadState('networkidle')
    await page.keyboard.press('PageDown')
    await page.keyboard.press('PageDown')
    await page.reload()
    await expectOpen(page, 'Fuh You Dev Tycoon', 'fuhdev')
  })

  test('a later slot choice wins over a delayed turn or page', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const nav = await hold(page, /\/nav-/)
    const support = await hold(page, /\/Support-/)
    await openSaves(page)
    await slot(page, 'Fuh You Dev Tycoon').focus()
    await page.keyboard.press('PageDown')
    await page.keyboard.press('Enter')
    nav()
    await page.waitForLoadState('networkidle')
    await expectOpen(page, 'Fuh You Dev Tycoon', 'fuhdev')

    const request = page.waitForRequest(/\/Support-/)
    await page.getByRole('navigation').getByRole('link', { name: 'Support' }).click()
    const chunk = await request
    await page.keyboard.press('PageDown')
    await expectOpen(page, 'Wirt Dash', 'wirt-dash')
    support()
    await page.evaluate(async (url) => { await import(url) }, chunk.url())
    await expectOpen(page, 'Wirt Dash', 'wirt-dash')
  })
})

test('the address names the save that was chosen, for a reload, a sign-in, a typed address and Back', async ({ page }) => {
  await openSaves(page)
  const signIn = page.getByRole('link', { name: 'Use a test account' })
  await slot(page, 'NIGHTLINE 90').click()
  await expect(signIn).toHaveAttribute('href', new RegExp(`${encodeURIComponent('/saves/#nightline-90')}$`))
  await slot(page, 'Cyberworlds').click()
  await expectOpen(page, 'Cyberworlds', 'cyberworlds')
  await page.reload()
  await expectOpen(page, 'Cyberworlds', 'cyberworlds')

  await slot(page, 'Wirt Dash').click()
  // The links to the page it is on leave the save open, and add nothing to go back through.
  const visited = await page.evaluate(() => history.length)
  await page.getByRole('navigation').getByRole('link', { name: 'Saves' }).click()
  await page.getByRole('link', { name: 'Sign in', exact: true }).click()
  await expectOpen(page, 'Wirt Dash', 'wirt-dash')
  expect(await page.evaluate(() => history.length)).toBe(visited)
  await expect(signIn).toHaveAttribute('href', new RegExp(`${encodeURIComponent('/saves/#wirt-dash')}$`))
  // The page was opened on this one, so its name alone does not say that it is wanted again.
  await page.setViewportSize({ width: 320, height: 568 })
  await page.evaluate(() => {
    scrollTo(0, 0)
    location.hash = '#cyberworlds'
  })
  await expectOpen(page, 'Cyberworlds', 'cyberworlds')
  await expect(page.getByRole('tab', { selected: true })).toBeInViewport()

  await slot(page, 'Fuh You Dev Tycoon').click()
  await page.getByRole('region', { name: 'Recent activity' }).getByRole('link', { name: 'NIGHTLINE 90' }).click()
  await expect(page).toHaveURL(`${STORE}games/nightline-90/`)
  await page.goBack()
  await expectOpen(page, 'Fuh You Dev Tycoon', 'fuhdev')
})

test('closing Shortcuts returns to the slot if a new account removed the opener', async ({ page }) => {
  await openSaves(page, '#fuhdev')
  await button(page, 'Import JSON').focus()
  await page.keyboard.press('?')
  await expect(button(page, 'Close')).toBeFocused()
  const next = newName()
  await page.request.get(`${API}/auth/mock/start?as=${next}`, { maxRedirects: 0 })
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect(page.locator('.account h2')).toHaveText(next)
  await page.keyboard.press('Escape')
  await expect(slot(page, 'Fuh You Dev Tycoon')).toBeFocused()
})

type Copies = { copies: { text: string; settle(ok: boolean): void }[] }
/** Stands in for the clipboard, which belongs to the whole computer, and answers when the test says so. */
const fakeClipboard = () => {
  const copies: Copies['copies'] = []
  Object.assign(window, { copies })
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      writeText: (text: string) =>
        new Promise<void>((resolve, reject) => copies.push({ text, settle: (ok) => (ok ? resolve() : reject(new DOMException('Blocked', 'NotAllowedError'))) })),
    },
  })
}
const copies = (page: Page) => page.evaluate(() => (window as unknown as Copies).copies.map(({ text }) => text))
/** Answers a copy, the last unless told which, and gives the page time to say something about it. */
const settle = (page: Page, ok: boolean, index = -1) =>
  page.evaluate(async ([ok, index]) => {
    ;(window as unknown as Copies).copies.at(index)!.settle(ok)
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  }, [ok, index] as const)

test.describe('Copy JSON', () => {
  test('copies the save in the box and says under the keys how it went, and nothing moves', async ({ page, viewport }) => {
    await page.addInitScript(fakeClipboard)
    await page.goto(STORE)
    await keepThree(page)
    const copy = button(page, 'Copy JSON')
    const layout = () => page.locator('.inspector, .inspector .key, .slot, .preview').evaluateAll((nodes) =>
      nodes.map((node) => { const { left, top, width, height } = node.getBoundingClientRect(); return [left, top + scrollY, width, height] }))
    const widths = viewport!.width === 1440 ? [1440, 1280, 1024, 768, 641] : viewport!.width === 834 ? [834] : [390, 360, 320]
    for (const width of widths) {
      await page.setViewportSize({ width, height: viewport!.height })
      // From the same address, only the hash would change and nothing would load again.
      await page.goto('about:blank')
      await openSaves(page, '#cyberworlds')
      await expect(copy).toBeEnabled()
      await expect(said(page)).toBeEmpty()
      const before = await layout()

      await copy.click()
      await settle(page, false)
      await expect(said(page)).toHaveText('Could not copy.')
      // A key takes a moment to come back up.
      await expect.poll(layout, `at ${width}px`).toEqual(before)
      await copy.press('Enter')
      await expect(said(page)).toBeEmpty()
      await settle(page, true)
      await expect(said(page)).toHaveText('Copied.')
      await expect(copy).toBeFocused()
      expect(await layout(), `at ${width}px`).toEqual(before)
      expect(await copies(page)).toEqual([JSON.stringify(CYBERWORLDS, null, 2), JSON.stringify(CYBERWORLDS, null, 2)])

      // One line, clear of the keys above it and of whatever comes next.
      const line = (await said(page).boundingBox())!
      const [above, below] = await page.evaluate(() => {
        const bottom = Math.max(...[...document.querySelectorAll('.inspector .key')].map((key) => key.getBoundingClientRect().bottom))
        const next = [...document.querySelectorAll('.slot strong, .preview')].map((node) => node.getBoundingClientRect().top).filter((top) => top > bottom)
        return [bottom, Math.min(...next)]
      })
      expect(line.height, `at ${width}px`).toBeLessThan(24)
      expect(line.y, `at ${width}px`).toBeGreaterThan(above!)
      expect(line.y + line.height, `at ${width}px`).toBeLessThan(below!)

      // The rows are the same for either copy, whose Delete keys differ.
      const rows = () => page.locator('.inspector > .keys').evaluate((keys) => new Set([...keys.querySelectorAll('.key')].map((key) => key.getBoundingClientRect().top)).size)
      if (width <= 640) {
        const here = await rows()
        await page.getByRole('tab', { name: /^Cloud/ }).click()
        await expect(button(page, 'Delete cloud save')).toBeVisible()
        expect(await rows(), `at ${width}px`).toBe(here)
      }

      // Beside Export, but for the narrowest phones, where every key has a row to itself.
      const [exporter, copier] = [(await button(page, 'Export JSON').boundingBox())!, (await copy.boundingBox())!]
      if (width >= 360) expect(copier.y).toBe(exporter.y)
      else expect(copier.width).toBe(exporter.width)
      await expectNoSidewaysScroll(page)
    }
  })

  test('brings what it says out from under the bottom bar, once', async ({ page, viewport }) => {
    await page.addInitScript(fakeClipboard)
    await page.goto(STORE)
    await keepThree(page)
    const heights = viewport!.width === 390 ? [844, 740, 700, 568] : viewport!.width === 834 ? [1194, 1112] : [900, 720]
    for (const height of heights) {
      await page.setViewportSize({ width: viewport!.width, height })
      await page.goto('about:blank')
      await openSaves(page, '#cyberworlds')
      await expect(button(page, 'Copy JSON')).toBeEnabled()
      await button(page, 'Copy JSON').click()
      await settle(page, false)
      await expect(said(page)).toHaveText('Could not copy.')
      const { bottom, clear } = await said(page).evaluate((line) => {
        const bars = ['.legend', '.topbar nav'].map((bar) => document.querySelector(bar)!).filter((bar) => bar.checkVisibility() && getComputedStyle(bar).position === 'fixed')
        return { bottom: line.getBoundingClientRect().bottom, clear: Math.min(innerHeight, ...bars.map((bar) => bar.getBoundingClientRect().top)) }
      })
      expect(bottom, `at ${height}px`).toBeLessThanOrEqual(clear)
      // The page stays where the player takes it, even as the account is checked again.
      await page.evaluate(() => scrollTo(0, 0))
      const checked = page.waitForResponse(`${API}/auth/session?*`)
      await page.evaluate(() => dispatchEvent(new Event('online')))
      await checked
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      expect(await page.evaluate(() => scrollY)).toBe(0)
    }
  })

  test('waits for the save, and never copies an error in its place', async ({ page }) => {
    allowConsole(page, /Failed to load resource|access control checks|ERR_FAILED/)
    await page.addInitScript(fakeClipboard)
    await signIn(page, newName())
    await putSave(page, 'cyberworlds', CYBERWORLDS)
    const copy = button(page, 'Copy JSON')
    const release = await hold(page, `${API}/api/saves/cyberworlds`)
    await openSaves(page, '#wirt-dash')
    // There is nothing to copy.
    await expect(copy).toBeDisabled()

    // The focus stays for a save on its way, and a press before it is here does nothing.
    await slot(page, 'Cyberworlds').click()
    await copy.focus()
    await expect(box(page)).toHaveAttribute('aria-busy', 'true')
    await expect(copy).toBeDisabled()
    await page.keyboard.press('Enter')
    release()
    await expect(copy).toBeEnabled()
    await expect(copy).toBeFocused()
    expect(await copies(page)).toEqual([])
    await page.keyboard.press('Enter')
    expect(await copies(page)).toEqual([JSON.stringify(CYBERWORLDS, null, 2)])

    await page.unrouteAll({ behavior: 'wait' })
    await page.route(`${API}/api/saves/cyberworlds`, (route) => route.abort())
    await page.reload()
    await expect(box(page)).toHaveText('This save could not be read. Check your connection, then open it again.')
    await expect(box(page)).toHaveAttribute('aria-busy', 'false')
    await expect(copy).toBeDisabled()
    await copy.focus()
    await page.keyboard.press('Enter')
    expect(await copies(page)).toEqual([])
    await expect(said(page)).toBeEmpty()

    await page.unrouteAll({ behavior: 'wait' })
    await page.evaluate(() => dispatchEvent(new Event('online')))
    await expect(copy).toBeEnabled()
    await expect(box(page)).toContainText('"awakened": true')
  })

  test('a change to the other copy keeps the result without pulling focus back to it', async ({ page }) => {
    await page.addInitScript(fakeClipboard)
    await signIn(page, newName())
    await putSave(page, 'cyberworlds', CYBERWORLDS)
    await openSaves(page, '#cyberworlds')
    await button(page, 'Copy JSON').click()
    await keep(page, { 'cyberworlds.journey': { zenith: { awakened: false } } })
    await page.evaluate(() => dispatchEvent(new Event('online')))
    await expect(button(page, 'See changes')).toBeVisible()
    await button(page, 'Import bundle').focus()
    await page.evaluate(() => scrollTo(0, 0))
    await settle(page, true)
    await expect(said(page)).toHaveText('Copied.')
    expect(await page.evaluate(() => scrollY)).toBe(0)
  })

  test('a matching device save can supply a cloud read before it fails', async ({ page }) => {
    await signIn(page, newName())
    await putSave(page, 'cyberworlds', CYBERWORLDS)
    const url = `${API}/api/saves/cyberworlds`
    let fail!: () => void
    const pending = new Promise<void>((resolve) => { fail = resolve })
    await page.route(url, async (route) => {
      await pending
      await route.abort('internetdisconnected')
    })
    const started = page.waitForRequest(url)
    await openSaves(page, '#cyberworlds')
    await started
    await keep(page, { 'cyberworlds.journey': CYBERWORLDS })
    await page.evaluate(() => dispatchEvent(new StorageEvent('storage', { key: 'cyberworlds.journey' })))
    await expect(slot(page, 'Cyberworlds')).toContainText('Synced')
    await expect(box(page)).toContainText('"awakened": true')
    fail()
    await page.waitForLoadState('networkidle')
    await expect(button(page, 'Copy JSON')).toBeEnabled()
  })

  test('a repeated failure updates the existing live region above the phone tabs', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
    await page.goto(STORE)
    await keepThree(page)
    await openSaves(page, '#cyberworlds')
    const copy = button(page, 'Copy JSON')
    const line = await said(page).elementHandle()
    await copy.press('Enter')
    await expect(said(page)).toHaveText('Could not copy.')
    await copy.evaluate((node) => scrollBy(0, node.getBoundingClientRect().bottom - 480))
    await page.keyboard.press('Enter')
    expect(await line.textContent()).toBe('Could not copy.')
    await expect(copy).toBeInViewport({ ratio: 1 })
    const { y, height } = (await said(page).boundingBox())!
    expect(y + height).toBeLessThanOrEqual((await page.getByRole('navigation').boundingBox())!.y)
  })

  test('says nothing about a copy the player has moved on from', async ({ page }) => {
    await page.addInitScript(fakeClipboard)
    await signIn(page, newName())
    await agree(page, 'cyberworlds', 'cyberworlds.journey', CYBERWORLDS)
    const here = { zenith: { awakened: false } }
    await keep(page, { 'cyberworlds.journey': here, nightline90: NIGHTLINE })
    await openSaves(page, '#cyberworlds')
    const copy = button(page, 'Copy JSON')
    const side = (name: RegExp) => page.getByRole('tab', { name })

    // To the other side, and back to the same one.
    await expect(copy).toBeEnabled()
    await copy.click()
    await side(/^This device/).click()
    await expect(box(page)).toContainText('false')
    await settle(page, true)
    await expect(said(page)).toBeEmpty()
    await copy.click()
    await side(/^Cloud/).click()
    await side(/^This device/).click()
    await expect(copy).toBeEnabled()
    await settle(page, false)
    await expect(said(page)).toBeEmpty()

    // To another game.
    await copy.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('PageUp')
    await expect(slot(page, 'NIGHTLINE 90')).toHaveAttribute('aria-expanded', 'true')
    await settle(page, true)
    await expect(said(page)).toBeEmpty()

    // Of two presses, the last has the say.
    await expect(copy).toBeEnabled()
    await copy.click()
    await copy.click()
    await settle(page, false, -2)
    await expect(said(page)).toBeEmpty()
    await settle(page, true)
    await expect(said(page)).toHaveText('Copied.')
    expect((await copies(page)).map((text) => JSON.parse(text))).toEqual([CYBERWORLDS, here, here, NIGHTLINE, NIGHTLINE])

    // The save moves on in another window, and what was copied is no longer what is shown.
    await keep(page, { nightline90: { version: 2 } })
    await page.evaluate(() => dispatchEvent(new Event('online')))
    await expect(box(page)).toContainText('"version": 2')
    await expect(said(page)).toBeEmpty()
  })

  test('reaches the real clipboard, and says so when the browser has none', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'only headless Chromium has a clipboard apart from the computer’s own')
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto(STORE)
    await keepThree(page)
    await openSaves(page, '#cyberworlds')
    await button(page, 'Copy JSON').click()
    await expect(said(page)).toHaveText('Copied.')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(JSON.stringify(CYBERWORLDS, null, 2))
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
    await button(page, 'Copy JSON').click()
    await expect(said(page)).toHaveText('Could not copy.')
  })
})
