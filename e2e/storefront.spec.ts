import type { Page } from '@playwright/test'
import { agree, API, expect, expectNoSidewaysScroll, getSave, hold, keep, newName, postStats, putSave, signIn, SITE, STORE, test } from './player'

const spotlight = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const card = (page: Page, name: string) => page.getByRole('list', { name: 'Library' }).getByRole('link', { name: new RegExp(`${name}(?! *$)`) }).first()

test('the whole storefront works from the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a keyboard')
  await page.goto(STORE)
  await expect(spotlight(page, 'NIGHTLINE 90')).toBeVisible()
  const play = page.getByRole('region', { name: 'Spotlight' }).getByRole('link', { name: /^Play/ })
  const resting = await play.boundingBox()

  // The first press lands on the shelf, and moving along it changes the spotlight.
  await page.keyboard.press('ArrowRight')
  await expect(card(page, 'NIGHTLINE')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(card(page, 'Fuh You Dev Tycoon')).toBeFocused()
  await expect(spotlight(page, 'Fuh You Dev Tycoon')).toBeVisible()

  // PLAY follows the spotlight without moving, and going past the end of the hero turns to the next game.
  await page.keyboard.press('ArrowUp')
  await expect(play).toBeFocused()
  await expect(play).toHaveAttribute('href', 'https://kaushrajesh.com/fuhdev/')
  expect(await play.boundingBox()).toEqual(resting)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(spotlight(page, 'Wirt Dash')).toBeVisible()

  // Down returns to the chosen card. Enter opens it on PLAY, and Escape comes back to the same card.
  await page.keyboard.press('ArrowDown')
  await expect(card(page, 'Wirt Dash')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${STORE}games/wirt-dash/`)
  await expect(page).toHaveTitle('Wirt Dash on kslop')
  await expect(page.getByRole('link', { name: 'Play Wirt Dash' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(STORE)
  await expect(card(page, 'Wirt Dash')).toBeFocused()

  // Up twice is the menu.
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('link', { name: 'Library' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${STORE}saves/`)
})

test('a finger swipes the spotlight and opens a game', async ({ page, isMobile, browserName }) => {
  test.skip(!isMobile, 'needs a touch screen')
  await page.goto(STORE)
  await expect(spotlight(page, 'NIGHTLINE 90')).toBeVisible()

  if (browserName === 'chromium') {
    const touch = await page.context().newCDPSession(page)
    const send = (type: string, x?: number) =>
      touch.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: x === undefined ? [] : [{ x, y: 260 }] })
    await send('touchStart', 300)
    for (const x of [260, 200, 140]) await send('touchMove', x)
    await send('touchEnd')
    await expect(spotlight(page, 'Cyberworlds')).toBeVisible()
  }
  await page.getByRole('button', { name: 'Fuh You Dev Tycoon' }).tap()
  await expect(spotlight(page, 'Fuh You Dev Tycoon')).toBeVisible()
  await page.getByRole('link', { name: 'Details' }).tap()
  await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
  await page.getByRole('button', { name: 'A hit lands in the fight' }).tap()
  await expect(page.locator('.caption')).toHaveText(/^4 \/ 4A hit lands/)
  await page.goBack()
  await expect(spotlight(page, 'Fuh You Dev Tycoon')).toBeVisible()
})

test('a mouse passing over the shelf changes nothing, and one that rests on a card does', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a mouse')
  await page.clock.install()
  await page.goto(STORE)
  const { x, y } = (await card(page, 'Wirt Dash').boundingBox())!
  await page.clock.pauseAt(Date.now() + 60_000)

  await page.mouse.move(x + 100, y + 100)
  await page.clock.runFor(60)
  await page.mouse.move(100, 200)
  await page.clock.runFor(1000)
  await expect(spotlight(page, 'NIGHTLINE 90')).toBeVisible()

  await page.mouse.move(x + 100, y + 100)
  await page.clock.runFor(120)
  await expect(spotlight(page, 'Wirt Dash')).toBeVisible()

  // Hover changes the spotlight without moving keyboard focus.
  await page.keyboard.press('1')
  await expect(card(page, 'NIGHTLINE')).toBeFocused()
  await page.mouse.move(x + 90, y + 90)
  await page.clock.runFor(120)
  await expect(spotlight(page, 'Wirt Dash')).toBeVisible()
  await page.keyboard.press('1')
  await expect(spotlight(page, 'NIGHTLINE 90')).toBeVisible()
})

test('a shelf hover yields to quick-switch and keeps PLAY focused across the lock', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a mouse')
  await page.clock.install()
  await page.goto(STORE)
  await expect(page.locator('.me')).toHaveText('Sign in')
  const hero = page.getByRole('region', { name: 'Spotlight' })
  await hero.getByRole('link', { name: 'Play NIGHTLINE' }).focus()
  const hover = async (name: string) => {
    const { x, y } = (await card(page, name).boundingBox())!
    await page.mouse.move(x + 80, y + 60)
  }
  await page.clock.pauseAt(Date.now() + 60_000)
  await hover('Wirt Dash')
  await page.keyboard.press('3')
  await page.clock.runFor(120)
  await expect(hero.getByRole('link', { name: 'Play Fuh' })).toBeFocused()
  await hover('Cyberworlds')
  await page.clock.runFor(120)
  await expect(hero.getByRole('button', { name: /^Cyberworlds is locked/ })).toBeFocused()
})

test('the Library still accepts keys when the browser blocks controllers', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a keyboard')
  await page.addInitScript(() => {
    navigator.getGamepads = () => { throw new DOMException('Gamepad access denied', 'SecurityError') }
  })
  await page.goto(STORE)
  await expect(page.locator('.me')).toHaveText('Sign in')
  await page.keyboard.press('2')
  await expect(card(page, 'Cyberworlds')).toBeFocused()
})

test('PLAY remembers the game for next time', async ({ page }) => {
  await page.route('https://kaushrajesh.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>The game</title>' }))
  await page.goto(`${STORE}games/wirt-dash/`)
  await page.getByRole('link', { name: 'Play Wirt Dash' }).click()
  await expect(page).toHaveURL('https://kaushrajesh.com/wirt-dash/')
  await page.goto(STORE)
  await expect(spotlight(page, 'Wirt Dash')).toBeVisible()
  await expect(card(page, 'Wirt Dash')).toContainText('No save yet')
})

test('the storefront opens on the last game with progress, not one only looked at', async ({ page, isMobile }) => {
  await page.goto(STORE)
  await keep(page, {
    'fuhdev.ride.v1': { route: 6 },
    'kslop.launched.fuhdev': Date.now() - 3 * 3_600_000,
    'kslop.launched.wirt-dash': Date.now(),
  })
  await page.reload()
  await expect(spotlight(page, 'Fuh You Dev Tycoon')).toBeVisible()
  await expect(card(page, 'Fuh You Dev Tycoon')).toHaveAttribute('aria-current', 'true')
  await expect(card(page, 'Fuh You Dev Tycoon').getByText('Played 3 hours ago').filter({ visible: true })).toHaveCount(1)
  if (!isMobile) return
  // Whole names and keys a thumb can hit.
  for (const name of await page.locator('.shelf strong, .activity strong').all()) {
    expect(await name.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  }
  for (const link of await page.locator('.topbar a').all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
})

test('the Spotlight says where the game on show stands on one line, and nothing moves from game to game', async ({ page, isMobile, viewport }) => {
  await signIn(page, newName())
  await agree(page, 'nightline-90', 'nightline90', { career: { stars: { 'hub-0': 3, 'hub-1': 2 } } })
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
  await postStats(page, 'cyberworlds', { label: '1 of 7 worlds', progress: 1 / 7 })
  await keep(page, { 'fuhdev.ride.v1': { route: 5 }, 'kslop.launched.fuhdev': Date.now() - 3 * 3_600_000 })
  const readout = page.locator('.readout')
  const phone = [viewport!, { width: 390, height: 664 }, { width: 320, height: 568 }]
  const sizes = !isMobile ? [800, 720, 600, 480, 360].map((height) => ({ width: 1280, height })) : viewport!.width > 640 ? [viewport!] : phone
  for (const size of sizes) {
    await page.setViewportSize(size)
    await page.goto(STORE)
    await expect(page.locator('.me')).toContainText('player-')
    await page.keyboard.press('1')
    const places = new Set<string>()
    for (const [key, name, light, ...says] of [
      ['1', 'NIGHTLINE 90', 'on', 'Synced just now', '5 of 48 stars'],
      ['2', 'Cyberworlds', 'off', 'Rebuilding in UE5'],
      ['3', 'Fuh You Dev Tycoon', 'warn', 'Only on this device', 'Line 6 of 10', 'Played 3 hours ago'],
      ['4', 'Wirt Dash', 'off', 'No save yet'],
    ]) {
      await page.keyboard.press(key!)
      await expect(spotlight(page, name!)).toBeVisible()
      if (name === 'Cyberworlds') {
        const overflow = await page.locator('.hero .locked').evaluate((button) => button.scrollWidth - button.clientWidth)
        expect(overflow, `at ${size.width}px`).toBe(0)
      }
      await expect(readout.locator(':scope > *')).toHaveText(says)
      await expect(readout.locator('.light')).toHaveAttribute('data-light', light!)
      await expect(readout.locator('.progress')).toHaveCount(says.length > 1 ? 1 : 0)
      const { place, shown, line } = await readout.evaluate((node) => {
        const box = node.getBoundingClientRect()
        const at = (selector: string) => Math.round(document.querySelector(selector)!.getBoundingClientRect().top + scrollY)
        return {
          place: [Math.round(box.top + scrollY), ...['.hero .play', '.shelf', '.activity'].map(at), document.documentElement.scrollHeight].join(),
          // The rest has gone to a second line, which is not drawn.
          shown: [...node.children].filter((item) => item.getBoundingClientRect().top < box.bottom).length,
          line: box.height,
        }
      })
      places.add(place)
      expect(line).toBe(21)
      // A phone has no room for when it was played, and the narrowest none for progress. Both are on the card below.
      expect(shown).toBe(Math.min(says.length, size.width < 390 ? 1 : size.width <= 640 ? 2 : 3))
    }
    expect([...places]).toHaveLength(1)
    await expectNoSidewaysScroll(page)
  }
})

test('the Saves tab counts the saves that need a look, and keeps its size', async ({ page }) => {
  await signIn(page, newName())
  const tabs = page.getByRole('navigation').getByRole('link')
  const saves = tabs.nth(1)
  const light = page.locator('.topbar .light')
  const boxes = () => tabs.evaluateAll((links) => links.map((link) => JSON.stringify(link.getBoundingClientRect())))
  await expect(page.locator('.me')).toContainText('player-')
  await expect(saves).toHaveAccessibleName('Saves')
  await expect(light).toHaveCount(0)
  const before = await boxes()

  await keep(page, { 'fuhdev.ride.v1': { route: 5 } })
  await page.reload()
  await expect(saves).toHaveAccessibleName('Saves (1 game needs attention)')
  await agree(page, 'nightline-90', 'nightline90', { career: { stars: { 'hub-0': 1 } } })
  await keep(page, { nightline90: { career: { stars: { 'hub-0': 3 } } } })
  await page.reload()
  await expect(saves).toHaveAccessibleName('Saves (2 games need attention)')
  await expect(saves).toHaveText('Saves')
  await expect(light).toHaveCount(1)
  expect(await boxes()).toEqual(before)
  const [dot, tab] = [(await light.boundingBox())!, (await saves.boundingBox())!]
  expect([dot.width, dot.height]).toEqual([8, 8])
  expect(dot.x > tab.x && dot.y > tab.y && dot.x + dot.width < tab.x + tab.width && dot.y + dot.height < tab.y + tab.height).toBe(true)

  // It goes as each save is settled.
  await saves.click()
  for (const [game, left] of [['Fuh You Dev Tycoon', 'Saves (1 game needs attention)'], ['NIGHTLINE 90', 'Saves']] as const) {
    const slot = page.locator('.slot').filter({ hasText: game })
    if ((await slot.getAttribute('aria-expanded')) !== 'true') await slot.click()
    await page.getByRole('tab', { name: /This device/ }).click()
    await page.getByRole('button', { name: 'Delete from this device' }).click()
    await page.getByRole('button', { name: 'Delete save' }).click()
    await expect(saves).toHaveAccessibleName(left)
  }
  await expect(light).toHaveCount(0)
})

test('Wirt Dash settings alone leave cloud progress visible and need no attention', async ({ page }) => {
  await signIn(page, newName())
  await keep(page, { 'night-shift.set.3': { music: 7, best: {}, trials: {} } })
  await page.reload()
  await expect(page.locator('.me')).toContainText('player-')
  await expect(page.locator('.topbar nav a').nth(1)).toHaveAccessibleName('Saves')
  await putSave(page, 'wirt-dash', { best: { 1: 41 } }, undefined, 3)
  await page.goto(`${STORE}games/wirt-dash/`)
  await expect(page.locator('.playbar')).toContainText('1 of 10 tracks')
})

test('a locked game’s warning follows storage and sign-out in another window', async ({ page, context }) => {
  await signIn(page, newName())
  const saves = page.locator('.topbar nav a').nth(1)
  const other = await context.newPage()
  await other.goto(`${STORE}saves/`)
  await keep(other, { 'cyberworlds.journey': { zenith: { awakened: true } } })
  await expect(saves).toHaveAccessibleName('Saves (1 game needs attention)')
  await expect(saves.locator('.light')).toHaveCount(1)
  const release = await hold(page, `${API}/auth/session?*`)
  await other.getByRole('button', { name: 'Sign out' }).click()
  await expect(other.locator('.me')).toHaveText('Sign in')
  await expect(page.locator('.me')).toHaveText('Sign in')
  await expect(saves).toHaveAccessibleName('Saves')
  await expect(saves.locator('.light')).toHaveCount(0)
  release()
})

test('progress on another device moves the spotlight when the account arrives, unless PLAY is already in hand', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'wirt-dash', { best: { 1: 41 } })
  await postStats(page, 'wirt-dash', { label: '1 of 10 tracks', progress: 0.1 })
  const session = `${API}/auth/session?*`
  for (const held of [false, true]) {
    const release = await hold(page, session)
    const asked = page.waitForRequest(session)
    await page.goto(STORE)
    await asked
    await expect(spotlight(page, 'NIGHTLINE 90')).toBeVisible()
    if (held) {
      await page.getByRole('region', { name: 'Spotlight' }).getByRole('link', { name: 'Play NIGHTLINE' }).focus()
      // Reconnecting can start another session read before the first one answers.
      const recheck = page.waitForRequest(session)
      await page.evaluate(() => dispatchEvent(new Event('online')))
      await recheck
    }
    release()
    await expect(card(page, 'Wirt Dash')).toContainText('1 of 10 tracks')
    await expect(spotlight(page, held ? 'NIGHTLINE 90' : 'Wirt Dash')).toBeVisible()
    await page.unrouteAll({ behavior: 'wait' })
  }
})

test('Cyberworlds is locked, says why, and links nowhere', async ({ page, isMobile }) => {
  await page.goto(STORE)
  await expect(card(page, 'Cyberworlds')).toContainText('Rebuilding in UE5')
  await page.goto(`${STORE}games/cyberworlds/`)
  const locked = page.getByRole('button', { name: 'Cyberworlds is locked. Rebuilding in UE5' })
  await expect(locked).toHaveText('Rebuilding in UE5')
  if (isMobile) await locked.tap({ force: true })
  else {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await locked.hover()
    const shadow = () => locked.evaluate((button) => getComputedStyle(button).boxShadow)
    const resting = await shadow()
    await page.mouse.down()
    const pressed = await shadow()
    await page.mouse.up()
    expect(pressed).toBe(resting)
  }
  await expect(page).toHaveURL(`${STORE}games/cyberworlds/`)
  await expect(page.getByRole('heading', { name: 'Controls' })).toHaveCount(0)
  expect(await page.locator('a[href*="kaushrajesh.com/cyberworlds"]').count()).toBe(0)
})

test('all three rides in Fuh You Dev Tycoon are one save', async ({ page }) => {
  await page.goto(STORE)
  await page.evaluate(() => {
    localStorage.setItem('fuhdev.ride.v1', JSON.stringify({ route: 1 }))
    localStorage.setItem('fuhdev.ride.v1.2', JSON.stringify({ route: 5 }))
    localStorage.setItem('fuhdev.slot', '1')
  })
  await page.goto(`${STORE}saves/#fuhdev`)
  await expect(page.getByRole('tab', { name: /This device/ })).toContainText('Line 6 of 10')
  await expect(page.getByRole('tabpanel')).toContainText('fuhdev.ride.v1.2')
  await page.getByRole('button', { name: 'Delete from this device' }).click()
  await page.getByRole('button', { name: 'Delete save' }).click()
  await expect(page.getByRole('tab', { name: /This device/ })).toContainText('No save')
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('fuhdev')))).toEqual([])
})

test('signing in and out from the saves page', async ({ page }) => {
  await page.goto(`${STORE}saves/`)
  await expect(page.getByRole('heading', { name: 'Playing as a guest' })).toBeVisible()
  await page.getByRole('link', { name: 'Use a test account' }).click()
  await expect(page).toHaveURL(`${STORE}saves/`)
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Playing as a guest' })).toBeVisible()
})

test('a sign-in that fails says so once', async ({ page }) => {
  await page.goto(`${STORE}saves/?signin=failed`)
  await expect(page.getByRole('alert')).toHaveText('Google sign-in did not finish. Try it again.')
  await expect(page).toHaveURL(`${STORE}saves/`)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Playing as a guest' })).toBeVisible()
  await expect(page.getByRole('alert')).toBeHidden()
})

test('a save can be read, exported and deleted, with the consequences spelled out', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
  await page.goto(`${STORE}games/cyberworlds/`)
  await expect(page.getByText('In cloud just now')).toBeVisible()

  const exporting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export save' }).click()
  const download = await exporting
  expect(download.suggestedFilename()).toBe('cyberworlds-cloud-save.json')

  await page.getByRole('link', { name: 'Manage save' }).click()
  await expect(page.getByRole('tabpanel')).toContainText('"awakened": true')
  await expectNoSidewaysScroll(page)

  await page.getByRole('tabpanel').focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('tabpanel')).toBeFocused()

  await page.getByRole('button', { name: 'Delete cloud save' }).click()
  const confirm = page.getByRole('dialog', { name: /^Delete the Cyberworlds save from the cloud/ })
  await expect(confirm).toContainText('This is the only copy, and it cannot be brought back.')
  await expect(confirm.getByRole('button', { name: 'Keep it' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirm).toBeHidden()
  await expect(page).toHaveURL(/saves/)
  expect(await getSave(page, 'cyberworlds')).not.toBeNull()

  await page.getByRole('button', { name: 'Delete cloud save' }).click()
  await confirm.getByRole('button', { name: 'Delete save' }).click()
  await expect(confirm).toBeHidden()
  await expect(page.getByRole('tab', { name: /^Cloud/ })).toContainText('No save')
  expect(await getSave(page, 'cyberworlds')).toBeNull()
})

test('the preview shows a real conflict without touching real saves', async ({ page }) => {
  await page.goto(`${STORE}saves/`)
  // The account panel above the buttons grows once the check is done.
  await expect(page.getByRole('heading', { name: 'Playing as a guest' })).toBeVisible()
  await page.getByRole('button', { name: 'Win on both at once' }).click()
  const chooser = page.getByRole('dialog', { name: 'Which save do you want to keep?' })
  await expect(chooser).toContainText('17 of 48 stars')
  await chooser.getByRole('button', { name: 'Keep cloud save' }).click()
  await expect(chooser).toBeHidden()
  await expect(page.locator('.demo dl')).toHaveText('This device17 of 48 starsCloud17 of 48 stars')
  expect(await page.evaluate(() => localStorage.getItem('nightline90'))).toBeNull()

  // Leaving the page ends the pretend session, which is not one of the game's.
  await page.goto(STORE)
  await expect(card(page, 'NIGHTLINE 90')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('kslop.play.nightline-90'))).toBeNull()
})

test('the library still works when the API is down', async ({ page }) => {
  await page.route('http://localhost:8787/**', (route) => 
    route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Credentials': 'true' } }),
  )
  await page.goto(`${STORE}saves/`)
  await expect(page.getByRole('heading', { name: 'Cloud saves are out of reach' })).toBeVisible()
  await page.unrouteAll()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Playing as a guest' })).toBeVisible()
})

test('storefront status stays honest across missing, matching, and diverged local saves', async ({ page }) => {
  const cloudSave = { v: 1, money: 45200, career: { stars: { 'hub-0': 3 } } }
  const sameLengthDiverged = { v: 1, money: 45201, career: { stars: { 'hub-0': 3 } } }
  expect(JSON.stringify(sameLengthDiverged).length).toBe(JSON.stringify(cloudSave).length)

  await signIn(page, newName())
  await putSave(page, 'nightline-90', cloudSave)

  const expectStanding = async (label: 'In cloud just now' | 'Synced just now', inBrief: string = label) => {
    await page.goto(STORE)
    await expect(card(page, 'NIGHTLINE 90')).toContainText(inBrief)
    await page.goto(`${STORE}games/nightline-90/`)
    await expect(page.locator('.playbar').getByText(label)).toBeVisible()
    await page.goto(`${STORE}saves/#nightline-90`)
    await expect(page.locator('.slot').filter({ hasText: 'NIGHTLINE 90' })).toContainText(inBrief)
  }

  // Cloud save exists, no local save on this device.
  await expectStanding('In cloud just now')

  // Exact matching local save proves hash agreement -> Synced.
  await page.evaluate((text) => localStorage.setItem('nightline90', text), JSON.stringify(cloudSave))
  await expectStanding('Synced just now')

  // Diverged local save with identical byte length must drop back to In cloud, and its card and slot say why the light is amber.
  await page.evaluate((text) => localStorage.setItem('nightline90', text), JSON.stringify(sameLengthDiverged))
  await expectStanding('In cloud just now', 'Copies differ')

  // Restore exact match, then delete local copy from Saves page -> live transition to In cloud.
  await page.evaluate((text) => localStorage.setItem('nightline90', text), JSON.stringify(cloudSave))
  await page.reload()
  const slot = page.locator('.slot').filter({ hasText: 'NIGHTLINE 90' })
  await expect(slot).toContainText('Synced just now')
  await page.getByRole('tab', { name: /This device/ }).click()
  await page.getByRole('button', { name: 'Delete from this device' }).click()
  await page.getByRole('button', { name: 'Delete save' }).click()
  await expect(slot).toContainText('In cloud just now')
})

test('cold-load and idle pages make zero failed requests and zero background polling loops', async ({ page }) => {
  const failed: string[] = []
  const requests: string[] = []
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`)
  })
  page.on('request', (request) => {
    requests.push(`${request.method()} ${request.url()}`)
  })

  for (const url of [STORE, `${STORE}games/nightline-90/`, `${STORE}saves/`, `${STORE}support/`, `${STORE}a-game/`]) {
    await page.goto(url)
    await page.waitForLoadState('networkidle')
  }
  expect(failed).toEqual([])

  // Stay idle on the storefront and verify no hidden polling loop fires.
  await page.goto(STORE)
  await expect(spotlight(page, 'NIGHTLINE 90')).toBeVisible()
  await page.waitForLoadState('networkidle')
  const countAfterLoad = requests.length
  await page.waitForTimeout(3500)
  expect(requests.slice(countAfterLoad)).toEqual([])
  expect(failed).toEqual([])
})
