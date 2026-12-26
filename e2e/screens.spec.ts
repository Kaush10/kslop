import { expect, expectNoSidewaysScroll, getSave, newName, postStats, putSave, signIn, STORE, test } from './player'

/** Saves in the shapes the four games really write. */
const NIGHTLINE = { v: 1, money: 45200, career: { stars: { 'hub-0': 3, 'hub-1': 2, 'loop-0': 3, 'loop-1': 1, 'lsd-0': 3 } }, cars: ['classic', 'coupe'] }
const CYBERWORLDS = { zenith: { awakened: true, at: 1 }, forge: { awakened: true, at: 2 }, conduit: { awakened: true, at: 3 } }
const WIRT_DASH = { best: { 'after-hours': 41.2, freefall: 58.03 }, muted: true }

test('every screen fits, loads its art and stays quiet', async ({ page }, info) => {
  test.slow()
  const shot = async (name: string, fullPage = false) => {
    await expectNoSidewaysScroll(page)
    await page.waitForFunction(() => [...document.images].every((image) => image.loading === 'lazy' || (image.complete && image.naturalWidth > 0)))
    await page.waitForTimeout(400)
    await page.screenshot({ path: `test-results/screens/${name}-${info.project.name}.png`, fullPage, scale: 'device' })
  }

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
    await expect(page.getByRole('link', { name: /^Play / })).toBeVisible()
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
