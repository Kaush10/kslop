import type { Page, TestInfo } from '@playwright/test'
import { allowConsole, expect, expectNoSidewaysScroll, hold, shifted, STORE, test, watchShifts } from './player'

const CAPTIONS = [
  'Yelling down the aisle of the 22 Illini',
  'The bus from the side at sunset, with an echo reaching the back row',
  'The echo ring closing on Dev and his friends',
  'A hit lands in the fight outside McDonald’s',
]
const CHUNK = /\/Lightbox-/

const box = (page: Page) => page.getByRole('dialog', { name: 'Fuh You Dev Tycoon screenshots' })
const trigger = (page: Page) => page.getByRole('button', { name: /^View full screen/ })
const thumb = (page: Page, index: number) => page.locator('.thumbs button').nth(index)
const pip = (page: Page, index: number) => box(page).getByRole('button', { name: `${index + 1}. ${CAPTIONS[index]}`, exact: true })
const step = (page: Page, name: 'Previous' | 'Next') => box(page).getByRole('button', { name: `${name} screenshot` })

async function openGame(page: Page) {
  await page.goto(`${STORE}games/fuhdev/`, { waitUntil: 'networkidle' })
  await trigger(page).scrollIntoViewIfNeeded()
}

/** The middle of the picture in the reel, where a finger or a mouse lands. */
async function middle(page: Page) {
  const { x, y, width, height } = (await page.locator('.reel').boundingBox())!
  return { x: x + width / 2, y: y + height / 2 }
}

/** The words and the picture on screen agree. */
async function expectFrame(page: Page, index: number) {
  await expect(box(page).locator('.pips [aria-current="true"]')).toHaveText(String(index + 1))
  await expect(box(page).locator('.bar p')).toHaveText(CAPTIONS[index]!)
  await expect(box(page).getByRole('img', { name: CAPTIONS[index]! })).toBeInViewport({ ratio: 0.99 })
}

/** The page is on a frame: its picture fills the reel, and the caption, the thumbnail and the button all name it. */
async function expectReel(page: Page, index: number) {
  await expect.poll(() => page.locator('.reel').evaluate((reel) => reel.scrollLeft / reel.clientWidth)).toBeCloseTo(index, 1)
  await expect(page.locator('.caption')).toHaveText(`${index + 1} / 4${CAPTIONS[index]}`)
  await expect(thumb(page, index)).toHaveAttribute('aria-current', 'true')
  await expect(trigger(page)).toHaveAccessibleName(`View full screen: ${CAPTIONS[index]}`)
}

const shot = async (page: Page, info: TestInfo, name: string) => {
  await page.screenshot({ path: `test-results/screens/lightbox-${name}-${info.project.name}.png`, scale: 'device', animations: 'disabled' })
}

test('each picture and its full-screen button fill the reel for short and long lists', async ({ page, isMobile }) => {
  test.skip(isMobile, 'checks the layout in each engine')
  await openGame(page)
  const sizes = await page.locator('.reel').evaluate((reel) => {
    const list = reel.querySelector('ul')!
    const picture = list.firstElementChild!
    const button = reel.querySelector('button')!
    return [1, 5].map((count) => {
      list.replaceChildren(...Array.from({ length: count }, () => picture.cloneNode(true)))
      reel.scrollTo({ left: reel.scrollWidth, behavior: 'instant' })
      const { width, left } = reel.getBoundingClientRect()
      const hit = button.getBoundingClientRect()
      return {
        frames: Math.round(reel.scrollWidth / width),
        pictureFits: list.lastElementChild!.clientWidth === reel.clientWidth,
        buttonFits: hit.width === width && Math.abs(hit.left - left) < 1,
      }
    })
  })
  expect(sizes).toEqual([1, 5].map((frames) => ({ frames, pictureFits: true, buttonFits: true })))
})

test('a pending scroll cannot clear the selected screenshot while the reel is hidden', async ({ page }) => {
  await openGame(page)
  await thumb(page, 2).click()
  await expectReel(page, 2)
  await page.locator('.reel').evaluate(async (reel) => {
    reel.scrollTo({ left: 0, behavior: 'instant' })
    reel.style.display = 'none'
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    reel.style.display = ''
  })
  await expectReel(page, 2)
})

test('a click or a tap opens the frame on show, and closing leaves the page on the last one', async ({ page, isMobile }, info) => {
  await watchShifts(page)
  await openGame(page)
  const press = (target: ReturnType<typeof trigger>) => (isMobile ? target.tap() : target.click())
  await shot(page, info, 'reel')
  await press(thumb(page, 1))
  await expectReel(page, 1)

  const { x, y } = await middle(page)
  await (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
  await expectFrame(page, 1)
  // The ring is for keys, not for a finger or a mouse.
  await expect(step(page, 'Next')).toBeFocused()
  expect(await page.evaluate(() => document.activeElement!.matches(':focus-visible'))).toBe(false)
  const scrolled = await page.evaluate(() => scrollY)
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'open')

  // The picture is whole, keeps its shape, and stays where it is from one caption to the next.
  const picture = (index: number) => box(page).getByRole('img', { name: CAPTIONS[index]! }).boundingBox()
  const before = (await picture(1))!
  expect(before.width / before.height).toBeCloseTo(1.6, 2)
  await press(step(page, 'Next'))
  await press(step(page, 'Next'))
  await expectFrame(page, 3)
  expect(await picture(3)).toEqual(before)
  await press(step(page, 'Next'))
  await expectFrame(page, 0)
  await press(step(page, 'Previous'))
  await expectFrame(page, 3)
  await shot(page, info, 'stepped')

  await press(box(page).getByRole('button', { name: 'Close' }))
  await expect(box(page)).toHaveCount(0)
  await expect(trigger(page)).toBeFocused()
  await expectReel(page, 3)
  expect(await trigger(page).evaluate((node) => node.matches(':focus-visible'))).toBe(false)
  await shot(page, info, 'closed')
  expect(await page.evaluate(() => scrollY)).toBe(scrolled)
  expect(await shifted(page)).toBeLessThanOrEqual(0.01)
})

test('a number goes straight to its picture, and the page underneath follows', async ({ page, isMobile }) => {
  await openGame(page)
  await trigger(page).click()
  await expect(box(page).getByRole('group', { name: 'Choose a screenshot' }).getByRole('button')).toHaveText(['1', '2', '3', '4'])
  for (const index of [3, 1, 2, 2, 0, 3]) {
    await (isMobile ? pip(page, index).tap() : pip(page, index).click())
    await expectFrame(page, index)
    await expect(pip(page, index)).toHaveAttribute('aria-current', 'true')
  }
  await step(page, 'Next').click()
  await expectFrame(page, 0)
  await pip(page, 2).click()
  await box(page).getByRole('button', { name: 'Close' }).click()
  await expectReel(page, 2)
  await expect(trigger(page)).toBeFocused()
})

test('the space around a picture closes it, and the picture does not', async ({ page, isMobile }) => {
  await openGame(page)
  await trigger(page).click()
  await expectFrame(page, 0)
  const picture = box(page).getByRole('img', { name: CAPTIONS[0]! })
  await picture.click()
  await expectFrame(page, 0)
  if (!isMobile) {
    // With the focus gone from every button, the keys still belong to the pictures.
    await page.keyboard.press('ArrowRight')
    await expectFrame(page, 1)
  }
  await page.mouse.click(10, 10)
  await expect(box(page)).toHaveCount(0)
  await expect(trigger(page)).toBeFocused()
})

test('a swipe moves one frame and stops at either end', async ({ page, isMobile, browserName, viewport }) => {
  test.skip(!isMobile, 'touch')
  await openGame(page)
  await trigger(page).tap()
  await expectFrame(page, 0)
  // Only Chromium can be sent a finger. In WebKit this is the scroll that a finger would cause.
  const devtools = browserName === 'chromium' ? await page.context().newCDPSession(page) : undefined
  const swipe = async (by: number) => {
    // The one before has come to rest.
    await expect.poll(() => box(page).locator('ul').evaluate((strip) => strip.scrollLeft % strip.clientWidth)).toBe(0)
    await (devtools
      ? devtools.send('Input.synthesizeScrollGesture', {
          x: viewport!.width / 2, y: viewport!.height / 2, xDistance: by * viewport!.width * 0.7, speed: 1600, gestureSourceType: 'touch',
        })
      : box(page).locator('ul').evaluate((strip, left) => strip.scrollBy({ left, behavior: 'smooth' }), -by * viewport!.width))
  }
  await swipe(1)
  await expectFrame(page, 0)
  await swipe(-1)
  await expectFrame(page, 1)
  await swipe(-1)
  await expectFrame(page, 2)
  await swipe(1)
  await expectFrame(page, 1)
  await box(page).getByRole('button', { name: 'Close' }).tap()
  await expectReel(page, 1)
})

test('a swipe over the reel still moves it, with the button on top', async ({ page, browserName, isMobile }) => {
  test.skip(!isMobile || browserName !== 'chromium', 'needs a finger')
  await openGame(page)
  const { x, y, width, height } = (await page.locator('.reel').boundingBox())!
  const devtools = await page.context().newCDPSession(page)
  await devtools.send('Input.synthesizeScrollGesture', {
    x: x + width * 0.8, y: y + height / 2, xDistance: -width * 0.6, speed: 1600, gestureSourceType: 'touch',
  })
  await expectReel(page, 1)
  await expect(box(page)).toHaveCount(0)
  await page.touchscreen.tap(x + width / 2, y + height / 2)
  await expectFrame(page, 1)
})

test('a mouse dragged across the picture opens nothing, and a click, a key or a wobble after it still opens', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a mouse')
  const chunks: string[] = []
  page.on('request', (request) => CHUNK.test(request.url()) && chunks.push(request.url()))
  await openGame(page)
  await thumb(page, 1).click()
  await expectReel(page, 1)
  const { x, y } = await middle(page)
  const drag = async (by: number, back = false) => {
    await page.mouse.move(x + by / 2, y)
    await page.mouse.down()
    await page.mouse.move(x - by / 2, y, { steps: 6 })
    if (back) await page.mouse.move(x + by / 2, y)
    await page.mouse.up()
    // Long enough for a dialog to have come, had the drag asked for one.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  }
  const close = async () => {
    await page.keyboard.press('Escape')
    await expect(box(page)).toHaveCount(0)
  }

  await drag(60, true)
  await drag(60)
  expect(chunks).toEqual([])
  await expect(box(page)).toHaveCount(0)
  await expectReel(page, 1)
  await page.mouse.click(x, y)
  await expectFrame(page, 1)
  await close()

  await drag(60)
  await expect(box(page)).toHaveCount(0)
  await trigger(page).press('Enter')
  await expectFrame(page, 1)
  await close()

  // A hand is never quite still.
  await drag(3)
  await expectFrame(page, 1)
  await close()
  await expectReel(page, 1)
})

test('the thumbnails stay put from one caption to the next on a phone', async ({ page, isMobile }) => {
  test.skip(isMobile, 'sets its own sizes')
  const places: Record<number, number> = {}
  const widths = new Set<number>()
  for (const [width, height] of [[320, 568], [390, 844], [640, 900]] as const) {
    await page.setViewportSize({ width, height })
    await openGame(page)
    const tops = new Set<number>()
    for (const index of [0, 1, 2, 3]) {
      await thumb(page, index).click()
      await expectReel(page, index)
      tops.add(await page.locator('.thumbs').evaluate((thumbs) => thumbs.getBoundingClientRect().top + scrollY))
      widths.add(await page.locator('.caption small').evaluate((counter) => counter.getBoundingClientRect().width))
    }
    places[width] = tops.size
  }
  expect(places).toEqual({ 320: 1, 390: 1, 640: 1 })
  await expect(page.locator('.caption small')).toHaveCSS('font-variant-numeric', 'tabular-nums')
  expect(widths.size).toBe(1)
})

test('turning the screen keeps the frame, in the lightbox and under it', async ({ page, viewport, isMobile }, info) => {
  test.skip(!isMobile, 'a screen that turns')
  await openGame(page)
  await trigger(page).tap()
  await step(page, 'Previous').tap()
  await expectFrame(page, 3)
  await page.setViewportSize({ width: viewport!.height, height: viewport!.width })
  await expectFrame(page, 3)
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'turned')
  await box(page).getByRole('button', { name: 'Close' }).tap()
  await expectReel(page, 3)
})

test('the page keeps its place at every width, with nothing out of the side', async ({ page, isMobile }) => {
  test.skip(isMobile, 'sets its own sizes')
  for (const [width, height] of [[320, 568], [390, 844], [640, 900], [834, 1194], [1024, 768], [1440, 900], [1728, 1117]] as const) {
    await page.setViewportSize({ width, height })
    await openGame(page)
    await expectNoSidewaysScroll(page)
    await trigger(page).press('Enter')
    // Every number is big enough to hit, and none covers its neighbour.
    const numbers = box(page).locator('.pips button')
    await expect(numbers).toHaveCount(CAPTIONS.length)
    const pips = await numbers.evaluateAll((all) => all.map((pip) => pip.getBoundingClientRect().toJSON() as DOMRect))
    expect(Math.min(...pips.map((pip) => pip.width))).toBeGreaterThanOrEqual(24)
    expect(pips.every((pip, index) => pip.height === 44 && (!index || pip.left >= pips[index - 1]!.right - 0.1))).toBe(true)
    const close = box(page).getByRole('button', { name: 'Close' })
    expect(await close.evaluate((button) => button.getBoundingClientRect().top)).toBe(pips[0]!.top)
    for (const [index] of CAPTIONS.entries()) {
      await expectFrame(page, index)
      const bar = await box(page).locator('.bar').evaluate((bar) => [bar.scrollWidth - bar.clientWidth, Math.round(bar.getBoundingClientRect().bottom) - innerHeight])
      expect(bar).toEqual([0, 0])
      await page.keyboard.press('ArrowRight')
    }
    await expectNoSidewaysScroll(page)
  }
})

test.describe('from the keyboard', () => {
  test.skip(({ isMobile }) => isMobile, 'needs a keyboard')

  test('steps, goes round, jumps to the ends and gives the focus back', async ({ page }, info) => {
    const chunks: string[] = []
    page.on('request', (request) => CHUNK.test(request.url()) && chunks.push(request.url()))
    await openGame(page)
    expect(chunks).toEqual([])
    await page.locator('.playbar .play').focus()
    await page.keyboard.press('ArrowDown')
    await expect(trigger(page)).toBeFocused()
    await shot(page, info, 'reel-focus')

    await page.keyboard.press('Enter')
    await expect(step(page, 'Next')).toBeFocused()
    await expectFrame(page, 0)
    for (const [key, index] of [['ArrowLeft', 3], ['ArrowRight', 0], ['End', 3], ['Home', 0], ['PageDown', 1], ['PageUp', 0]] as const) {
      await page.keyboard.press(key)
      await expectFrame(page, index)
    }
    // Faster than the page can draw, every press still counts.
    await page.evaluate(() => {
      for (let i = 0; i < 6; i++) document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })
    await expectFrame(page, 2)
    await expect(step(page, 'Next')).toBeFocused()
    await shot(page, info, 'keyboard')

    // Neither the shortcuts sheet nor the page's own keys answer while it is open.
    const scrolled = await page.evaluate(() => scrollY)
    for (const key of ['?', 'ArrowDown', 'ArrowUp']) await page.keyboard.press(key)
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expectFrame(page, 2)
    expect(await page.evaluate(() => scrollY)).toBe(scrolled)

    await page.keyboard.press('Escape')
    await expect(box(page)).toHaveCount(0)
    await expect(page).toHaveURL(`${STORE}games/fuhdev/`)
    await expect(trigger(page)).toBeFocused()
    await expectReel(page, 2)

    // Back to the same frame, from the same file, and the keys around it work as before.
    await page.keyboard.press('Enter')
    await expectFrame(page, 2)
    await page.keyboard.press('Escape')
    await page.keyboard.press('ArrowRight')
    await expect(thumb(page, 2)).toBeFocused()

    // A step and Escape in the same instant still leaves the page on the frame stepped to.
    await trigger(page).press('Enter')
    await expectFrame(page, 2)
    await page.evaluate(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
      document.querySelector('dialog')!.close()
    })
    await expectReel(page, 3)
    await page.keyboard.press('?')
    await expect(page.getByRole('dialog', { name: 'Shortcuts' })).toBeVisible()
    expect(chunks).toHaveLength(1)
  })

  test('1 to 9 jump to a picture that is there, from any control', async ({ page }) => {
    await openGame(page)
    await trigger(page).press('Enter')
    await expectFrame(page, 0)
    for (const [key, index] of [['3', 2], ['1', 0], ['4', 3], ['5', 3], ['9', 3], ['0', 3], ['Control+1', 3], ['2', 1]] as const) {
      await page.keyboard.press(key)
      await expectFrame(page, index)
      await expect(step(page, 'Next')).toBeFocused()
    }

    await page.evaluate(() => {
      const key = new KeyboardEvent('keydown', { key: '4', bubbles: true, cancelable: true })
      key.preventDefault()
      document.activeElement!.dispatchEvent(key)
    })
    await expectFrame(page, 1)

    // The numbers are stops of their own. From one, a key turns the picture and takes the ring along.
    await pip(page, 3).focus()
    await page.keyboard.press('Enter')
    await expectFrame(page, 3)
    for (const [key, index] of [['ArrowRight', 0], ['3', 2], ['PageUp', 1], ['End', 3]] as const) {
      await page.keyboard.press(key)
      await expectFrame(page, index)
      await expect(pip(page, index)).toBeFocused()
    }
    await page.keyboard.press('Escape')
    await expect(box(page)).toHaveCount(0)
    await expect(trigger(page)).toBeFocused()
    await expectReel(page, 3)
  })

  test('1 to 9, Home and End jump to a picture on the page too, and nowhere else on it', async ({ page }) => {
    await openGame(page)
    // From the picture itself, the ring stays where it is.
    await trigger(page).focus()
    for (const [key, index] of [['3', 2], ['5', 2], ['0', 2], ['Control+1', 2], ['Home', 0], ['End', 3]] as const) {
      await page.keyboard.press(key)
      await expectReel(page, index)
      await expect(trigger(page)).toBeFocused()
    }
    // From a thumbnail, it goes with the picture.
    await thumb(page, 3).focus()
    for (const [key, index] of [['2', 1], ['End', 3], ['Home', 0]] as const) {
      await page.keyboard.press(key)
      await expectReel(page, index)
      await expect(thumb(page, index)).toBeFocused()
    }
    // The strip can be dragged away from the thumbnail in focus. Its own number brings it back.
    await page.locator('.reel').evaluate((reel) => reel.scrollTo({ left: 2 * reel.clientWidth, behavior: 'instant' }))
    await expectReel(page, 2)
    await page.keyboard.press('1')
    await expectReel(page, 0)
    await expect(thumb(page, 0)).toBeFocused()

    await page.locator('.playbar .play').focus()
    await page.keyboard.press('3')
    await page.waitForTimeout(300)
    await expectReel(page, 0)

    // Straight on to full screen, it opens the picture the key named.
    await trigger(page).focus()
    await page.keyboard.press('4')
    await page.keyboard.press('Enter')
    await expectFrame(page, 3)
  })

  test('Enter opens the frame on screen at the press, even if the reel moves while loading', async ({ page }) => {
    const release = await hold(page, CHUNK)
    await openGame(page)
    const loading = page.waitForRequest(CHUNK)
    await trigger(page).press('End')
    await trigger(page).press('Enter')
    await loading
    await page.locator('.reel').evaluate((reel) => reel.scrollTo({ left: 0, behavior: 'instant' }))
    await expectReel(page, 0)
    release()
    await expectFrame(page, 3)
    await page.keyboard.press('Escape')
    await expectReel(page, 3)
  })

  test('closing before a scroll event keeps the picture already on screen', async ({ page }) => {
    await openGame(page)
    await trigger(page).press('Enter')
    await expectFrame(page, 0)
    await box(page).evaluate((dialog: HTMLDialogElement) => {
      const strip = dialog.querySelector('ul')!
      strip.scrollTo({ left: strip.clientWidth * 2, behavior: 'instant' })
      dialog.close()
    })
    await expect(box(page)).toHaveCount(0)
    await expectReel(page, 2)
    await trigger(page).press('Enter')
    await expectFrame(page, 2)
  })

  test('reopening before the previous close event arrives keeps the new dialog open', async ({ page }) => {
    await openGame(page)
    await trigger(page).press('Enter')
    await expectFrame(page, 0)
    await page.keyboard.press('End')
    await expectFrame(page, 3)
    await page.evaluate(() => {
      document.querySelector('dialog')!.close()
      document.querySelector<HTMLButtonElement>('.enlarge')!.click()
    })
    await expectFrame(page, 3)
    await page.keyboard.press('ArrowRight')
    await expectFrame(page, 0)
  })

  test('keys reaching the page without a button target still turn the pictures', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openGame(page)
    await trigger(page).press('Enter')
    await expectFrame(page, 0)
    await page.evaluate(() => {
      ;(document.activeElement as HTMLElement).blur()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true, cancelable: true }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', cancelable: true }))
    })
    await expectFrame(page, 2)
    await page.keyboard.press('Escape')
    await expectReel(page, 2)
  })

  test('going back while it is open leaves nothing behind', async ({ page }) => {
    await page.goto(STORE, { waitUntil: 'networkidle' })
    await page.getByRole('link', { name: 'Details' }).click()
    await trigger(page).press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('list', { name: 'Library' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe('visible')
    await expect(page.getByRole('link', { name: 'Details' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('.shelf a:focus')).toHaveCount(1)
  })

  for (const action of ['click twice', 'move on', 'leave']) {
    test(`a delayed lightbox ${action === 'click twice' ? 'opens once' : 'stays closed'} when you ${action}`, async ({ page }) => {
      let release!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      let requests = 0
      await page.route(CHUNK, async (route) => {
        requests++
        await gate
        await route.continue()
      })
      await openGame(page)
      if (action === 'click twice') {
        await trigger(page).dblclick()
        release()
        await expectFrame(page, 0)
        expect(requests).toBe(1)
        return
      }
      const chunk = page.waitForRequest(CHUNK)
      await trigger(page).press('Enter')
      const request = await chunk
      if (action === 'move on') {
        await page.keyboard.press('ArrowRight')
        await expect(thumb(page, 0)).toBeFocused()
        // Naming another picture after leaving the trigger must not revive the cancelled opening.
        await page.keyboard.press('End')
        await expect(thumb(page, 3)).toBeFocused()
        await page.keyboard.press('Home')
        await page.keyboard.press('ArrowLeft')
        await expect(trigger(page)).toBeFocused()
      } else {
        await page.keyboard.press('Escape')
        await expect(page.getByRole('list', { name: 'Library' })).toBeVisible()
      }
      release()
      await page.evaluate(async (url) => {
        await import(url)
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      }, request.url())
      await expect(page.getByRole('dialog')).toHaveCount(0)
    })
  }
})

test('says so when the rest of it does not come, and the reel still works', async ({ page }) => {
  allowConsole(page, /status of 404/)
  await page.route(CHUNK, (route) => route.fulfill({ status: 404, body: '' }))
  await openGame(page)
  await trigger(page).click()
  await expect(page.getByRole('alert')).toHaveText('Could not open this full screen. Check your connection, then refresh.')
  await expectNoSidewaysScroll(page)
  await thumb(page, 2).click()
  await expectReel(page, 2)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('nothing moves by itself for someone who asked for less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openGame(page)
  await trigger(page).click()
  await step(page, 'Next').click()
  await expectFrame(page, 1)
  expect(await page.evaluate(() => document.getAnimations().filter(({ playState }) => playState === 'running').length)).toBe(0)
})
