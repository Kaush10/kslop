import type { Page } from '@playwright/test'
import type { KslopClient } from 'kslop'
import { expect, expectNoSidewaysScroll, getSave, newName, putSave, signIn, STORE, test } from './player'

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
  await expect(page.getByRole('list', { name: 'Library' }).getByRole('listitem').filter({ hasText: 'Wirt Dash' })).toContainText('3 coins')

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
