import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import type { GameId, Json, KslopClient } from 'kslop'
import { allowConsole, API, expect, expectNoSidewaysScroll, getSave, hold, newName, postStats, putSave, signIn, SITE, STORE, test } from './player'

/** What NIGHTLINE 90 keeps in one key: the driver's progress, among settings and a ghost that never leave the device. */
const progress = (stars: number) => ({
  version: 2,
  car: 'gt90',
  best: { score: 900, combo: 4, topMph: 120, miles: 3 },
  career: { credits: 10, stars: { 'hub-0': stars } },
})
const { version, car, best, career } = progress(3)
const DEVICE = { version, quality: 1, car, volume: 0.2, best: { ...best, replay: { path: [1, 2, 3] } }, career }

const notice = (page: Page) => page.getByRole('status').filter({ hasText: /\S/ })
const tab = (page: Page, name: RegExp) => page.getByRole('tab', { name })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const slot = (page: Page, name: string) => page.locator('.slot').filter({ hasText: name })
const stored = (page: Page, key: string) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!) as Json, key)
const keep = (page: Page, key: string, save: Json) => page.evaluate(([key, text]) => localStorage.setItem(key!, text!), [key, JSON.stringify(save)])

async function open(page: Page, game: GameId) {
  // From the same page, only the hash would change and nothing would be read again.
  await page.goto('about:blank')
  await page.goto(`${STORE}saves/#${game}`)
  await expect(page.locator('.account')).toHaveAttribute('data-status', /guest|signed-in/)
  // The last part of the page to load. WebKit reports an error if a test leaves before it has.
  await expect(page.getByRole('heading', { name: 'What you see in a game' })).toBeVisible()
}

const jsonFile = (content: unknown, name = 'backup.json') => ({
  name,
  mimeType: 'application/json',
  buffer: Buffer.from(typeof content === 'string' ? content : JSON.stringify(content, null, 2)),
})

/** Keep interception on across Escape and a second pick. Playwright enables it asynchronously on the first listener. */
function offerFile(page: Page, contents: unknown) {
  const file = jsonFile(contents)
  page.on('filechooser', (chooser) => chooser.setFiles(file))
}

const choose = (page: Page, save: unknown, name?: string) => page.getByLabel(/ save file$/).setInputFiles(jsonFile(save, name))
const bundleName = 'kslop-saves-2026-12-25T10-30-00.json'
const chooseBundle = (page: Page, bundle: unknown, name = bundleName) =>
  page.getByLabel('File with every save').setInputFiles(jsonFile(bundle, name))
const incoming = (page: Page) => page.getByRole('region', { name: 'Saves to import' })
const pick = (page: Page, name: string) => incoming(page).getByRole('checkbox', { name })

/** Every game's place in the Library, reached the way a player leaves the Saves page. */
async function library(page: Page) {
  await page.getByRole('navigation').getByRole('link', { name: 'Library' }).click()
  return (name: string) => page.locator('.card').filter({ hasText: name })
}

async function exported(page: Page, name: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, name).click()])
  return { name: download.suggestedFilename(), text: await readFile(await download.path(), 'utf8') }
}

/** What the SDK a game ships makes of this device: where it ends up, and what it leaves in the cloud. */
const play = (page: Page, gameId: GameId, localStorageKey: string) =>
  page.evaluate(
    async ([gameId, localStorageKey, apiBase, sdk]) => {
      const { createKslopClient } = (await import(sdk!)) as typeof import('kslop')
      const client: KslopClient<unknown> = createKslopClient({ gameId: gameId as GameId, schemaVersion: 2, localStorageKey: localStorageKey!, apiBase: apiBase!, onCloudSave() {} })
      await client.getSession()
      const { status } = client.state
      client.destroy()
      return status
    },
    [gameId, localStorageKey, API, `${SITE}/kslop/a-game/kslop.js`],
  )

test('an exported save comes back byte for byte on an empty device', async ({ page }) => {
  await page.goto(STORE)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  const file = await exported(page, 'Export JSON')
  await button(page, 'Delete from this device').click()
  await button(page, 'Delete save').click()
  await expect(tab(page, /This device/)).toContainText('No save')

  await choose(page, file.text, file.name)
  const preview = page.getByRole('region', { name: 'Save to import' })
  await expect(preview).toContainText('3 of 48 stars')
  await expect(preview).toContainText(`${JSON.stringify(DEVICE).length} bytes`)
  await expect(preview).toContainText('There is no save on this device yet.')
  await expectNoSidewaysScroll(page)
  expect(await stored(page, 'nightline90')).toBeNull()

  await button(page, 'Import save').dblclick()
  await expect(notice(page)).toHaveText('Imported to this device.')
  await expect(tab(page, /This device/)).toContainText('3 of 48 stars')
  expect(await page.evaluate(() => localStorage.getItem('nightline90'))).toBe(JSON.stringify(DEVICE))
})

test('an import over a save asks first, keeps this device’s settings and leaves the cloud alone', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(1), undefined, 2)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')

  await choose(page, progress(2))
  const review = page.getByRole('region', { name: 'Save to import' })
  for (const words of ['Differs from this device', 'Imports as version 2.', 'Replaces the save on this device: 3 of 48 stars', 'The cloud save stays as it is.'])
    await expect(review).toContainText(words)
  await button(page, 'Import save').click()
  const confirm = page.getByRole('dialog', { name: 'Replace the NIGHTLINE 90 save on this device?' })
  await expect(confirm).toContainText('2 of 48 stars')
  await expect(confirm).toContainText('3 of 48 stars')
  await expectNoSidewaysScroll(page)
  await confirm.getByRole('button', { name: 'Keep it' }).click()
  await expect(confirm).toHaveCount(0)
  await expect(button(page, 'Import save')).toBeFocused()
  await expect(button(page, 'Import save')).toHaveCSS('outline-style', 'none')
  expect(await stored(page, 'nightline90')).toEqual(DEVICE)

  await button(page, 'Import save').click()
  await confirm.getByRole('button', { name: 'Replace save' }).click()
  await expect(confirm).toHaveCount(0)
  await expect(notice(page)).toHaveText('Imported to this device.')
  // The best run is the same one, so its ghost stays too.
  expect(await stored(page, 'nightline90')).toEqual({ ...progress(2), quality: 1, volume: 0.2, best: DEVICE.best })
  expect((await getSave(page, 'nightline-90'))!.payload).toEqual(progress(1))
})

test('a game asks about an imported save that differs from the cloud, and not once it is uploaded', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } }, undefined, 1)
  await open(page, 'cyberworlds')
  await button(page, 'Restore from cloud').click()
  await expect(notice(page)).toHaveText('Restored to this device.')
  expect(await play(page, 'cyberworlds', 'cyberworlds.journey')).toBe('synced')

  const imported = { zenith: { awakened: false } }
  await choose(page, imported)
  await button(page, 'Import save').click()
  await button(page, 'Replace save').click()
  await expect(notice(page)).toHaveText('Imported to this device.')
  expect(await play(page, 'cyberworlds', 'cyberworlds.journey')).toBe('conflict')
  expect((await getSave(page, 'cyberworlds'))!.payload).toEqual({ zenith: { awakened: true } })

  await open(page, 'cyberworlds')
  await button(page, 'Upload to cloud').click()
  await button(page, 'Replace cloud save').click()
  await expect(slot(page, 'Cyberworlds')).toContainText('Synced')
  expect((await getSave(page, 'cyberworlds'))!.payload).toEqual(imported)
  expect(await play(page, 'cyberworlds', 'cyberworlds.journey')).toBe('synced')
})

test('files that are not this game’s save are turned away and change nothing', async ({ page }) => {
  await page.goto(STORE)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  const alert = page.getByRole('alert')
  let good: Json = progress(1)
  const refused = async (save: unknown, reason: RegExp) => {
    // A good file clears the last complaint, and the bad one after it takes the preview away.
    await choose(page, good)
    await expect(button(page, 'Import save')).toBeVisible()
    await expect(alert).toBeHidden()
    await choose(page, save)
    await expect(alert).toHaveText(reason)
    await expect(button(page, 'Import save')).toBeHidden()
  }

  await refused('{"career":', /could not be read as JSON/)
  await refused([progress(1)], /not a NIGHTLINE.90 save/)
  await refused('null', /not a NIGHTLINE.90 save/)
  await refused({ best: { 1: 41 }, scores: { 1: 2 } }, /not a NIGHTLINE.90 save/)
  await refused({ ...progress(1), notes: 'x'.repeat(256 * 1024) }, /too large\. A save can be up to 256 KB/)
  await refused(' '.repeat(5 * 1024 * 1024), /too large/)
  expect(await stored(page, 'nightline90')).toEqual(DEVICE)

  await slot(page, 'Fuh You Dev Tycoon').click()
  const ride = { 'fuhdev.ride.v1': { route: 2 } }
  good = ride
  await refused({ ...ride, 'kslop.sync.fuhdev.ride.v1': { userId: 'someone' } }, /not a Fuh You Dev Tycoon save/)
  await refused({ ...ride, 'fuhdev.slot': 7 }, /not a Fuh You Dev Tycoon save/)
  await refused({ 'fuhdev.slot': 0 }, /not a Fuh You Dev Tycoon save/)
  await slot(page, 'Wirt Dash').click()
  good = { best: { 1: 41 } }
  await refused(DEVICE, /not a Wirt Dash save/)
})

test('importing a save kept under several keys replaces all of them', async ({ page }) => {
  await page.goto(STORE)
  await keep(page, 'fuhdev.ride.v1', { route: 1 })
  await keep(page, 'fuhdev.ride.v1.3', { route: 9 })
  await open(page, 'fuhdev')
  await choose(page, { 'fuhdev.ride.v1': { route: 2 }, 'fuhdev.ride.v1.2': { route: 6 }, 'fuhdev.slot': 1 })
  await expect(page.getByRole('region', { name: 'Save to import' })).toContainText('Line 7 of 10')
  await button(page, 'Import save').click()
  await button(page, 'Replace save').dblclick()
  await expect(notice(page)).toHaveText('Imported to this device.')
  await expect(tab(page, /This device/)).toContainText('Line 7 of 10')
  expect(await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith('fuhdev'))))).toEqual({
    'fuhdev.ride.v1': '{"route":2}',
    'fuhdev.ride.v1.2': '{"route":6}',
    'fuhdev.slot': '1',
  })
})

test('a save on one side only takes one click to copy across, without its settings', async ({ page }) => {
  await signIn(page, newName())
  await keep(page, 'nightline90', DEVICE)
  await putSave(page, 'fuhdev', { 'fuhdev.ride.v1': { route: 4 } }, undefined, 8)
  await open(page, 'nightline-90')
  const sync = page.getByRole('region', { name: 'Sync' })
  await expect(sync).toContainText('This save is only on this device.')
  await expect(sync.getByRole('button')).toHaveText(['Upload to cloud'])
  await button(page, 'Upload to cloud').click()
  await expect(notice(page)).toHaveText('Uploaded to the cloud.')
  await expect(slot(page, 'NIGHTLINE 90')).toContainText('Synced')
  await expect(sync).toBeHidden()
  expect((await getSave(page, 'nightline-90'))!.payload).toEqual(progress(3))

  await slot(page, 'Fuh You Dev Tycoon').click()
  await expect(sync).toContainText('This save is only in the cloud.')
  await expect(sync.getByRole('button')).toHaveText(['Restore from cloud'])
  await button(page, 'Restore from cloud').click()
  await expect(slot(page, 'Fuh You Dev Tycoon')).toContainText('Synced')
  expect(await stored(page, 'fuhdev.ride.v1')).toEqual({ route: 4 })
})

test('restoring over a different save asks first and keeps this device’s settings', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(1), undefined, 2)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  await expect(page.getByRole('region', { name: 'Sync' })).toContainText('The two copies are different.')
  await button(page, 'Restore from cloud').click()
  await expect(page.getByRole('dialog')).toContainText('3 of 48 stars')
  expect(await stored(page, 'nightline90')).toEqual(DEVICE)
  await button(page, 'Replace save').click()
  await expect(slot(page, 'NIGHTLINE 90')).toContainText('Synced')
  expect(await stored(page, 'nightline90')).toEqual({ ...progress(1), quality: 1, volume: 0.2, best: DEVICE.best })
})

test('a copy that moves while the player is choosing is never replaced', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(1), undefined, 2)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')

  // The cloud moves on another device.
  await button(page, 'Upload to cloud').click()
  await putSave(page, 'nightline-90', progress(2), (await getSave(page, 'nightline-90'))!.etag, 2)
  await button(page, 'Replace cloud save').click()
  await expect(page.getByRole('alert')).toContainText('nothing was replaced')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await getSave(page, 'nightline-90'))!.payload).toEqual(progress(2))

  // This device moves in another tab.
  await button(page, 'Restore from cloud').click()
  const later = { ...DEVICE, career: { credits: 11, stars: { 'hub-0': 3, 'hub-1': 2 } } }
  await keep(page, 'nightline90', later)
  await button(page, 'Replace save').click()
  await expect(page.getByRole('alert')).toContainText('nothing was replaced')
  expect(await stored(page, 'nightline90')).toEqual(later)

  // Now that the page shows both as they are, the same choice goes through.
  await button(page, 'Upload to cloud').click()
  await button(page, 'Replace cloud save').click()
  await expect(slot(page, 'NIGHTLINE 90')).toContainText('Synced')
  expect((await getSave(page, 'nightline-90'))!.payload).toEqual({ ...progress(3), career: later.career })
})

test('an upload that fails changes neither copy and can be tried again', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(1), undefined, 2)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  await page.route(`${API}/api/saves/nightline-90`, (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Credentials': 'true' } })
      : route.continue(),
  )
  await button(page, 'Upload to cloud').click()
  await button(page, 'Replace cloud save').click()
  await expect(page.getByRole('alert')).toContainText('Could not upload the save.')
  expect((await getSave(page, 'nightline-90'))!.payload).toEqual(progress(1))
  await page.unrouteAll()
  await button(page, 'Replace cloud save').click()
  await expect(slot(page, 'NIGHTLINE 90')).toContainText('Synced')
})

test('one player’s save never reaches another’s account unasked', async ({ page }) => {
  const [first, second] = [newName(), newName()]
  await signIn(page, first)
  await keep(page, 'cyberworlds.journey', { zenith: { awakened: true } })
  await open(page, 'cyberworlds')
  await button(page, 'Upload to cloud').click()
  await expect(slot(page, 'Cyberworlds')).toContainText('Synced')
  await button(page, 'Sign out').click()
  await expect(page.locator('.account')).toHaveAttribute('data-status', 'guest')

  // A file brought in while signed out still belongs to the player this device was keeping a save for.
  const imported = { zenith: { awakened: true }, forge: { awakened: true } }
  await choose(page, imported)
  await button(page, 'Import save').click()
  await button(page, 'Replace save').click()
  await expect(tab(page, /This device/)).toContainText('2 of 7 worlds')

  await signIn(page, second)
  expect(await play(page, 'cyberworlds', 'cyberworlds.journey')).toBe('conflict')
  expect(await getSave(page, 'cyberworlds')).toBeNull()

  await open(page, 'cyberworlds')
  await button(page, 'Upload to cloud').click()
  const confirm = page.getByRole('dialog', { name: 'Upload another account’s Cyberworlds save?' })
  await expect(confirm).toContainText('belongs to another account')
  await confirm.getByRole('button', { name: 'Keep separate' }).click()
  await expect(confirm).toHaveCount(0)
  expect(await getSave(page, 'cyberworlds')).toBeNull()

  await button(page, 'Upload to cloud').click()
  await confirm.getByRole('button', { name: 'Upload save' }).click()
  await expect(slot(page, 'Cyberworlds')).toContainText('Synced')
  expect((await getSave(page, 'cyberworlds'))!.payload).toEqual(imported)
  expect(await play(page, 'cyberworlds', 'cyberworlds.journey')).toBe('synced')

  await signIn(page, first)
  expect((await getSave(page, 'cyberworlds'))!.payload).toEqual({ zenith: { awakened: true } })
})

test('every save goes into one file, each marked with the copy it is', async ({ page }) => {
  await open(page, 'nightline-90')
  await expect(button(page, 'Export all saves')).toBeDisabled()

  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(1), undefined, 2)
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
  await keep(page, 'nightline90', DEVICE)
  await keep(page, 'fuhdev.ride.v1', { route: 4 })
  await open(page, 'fuhdev')
  const file = await exported(page, 'Export all saves')
  expect(file.name).toMatch(/^kslop-saves-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.json$/)
  const { exportedAt, saves } = JSON.parse(file.text)
  expect(Math.abs(Date.now() - Date.parse(exportedAt))).toBeLessThan(60_000)
  expect(saves).toEqual({
    'nightline-90': { source: 'cloud', savedAt: expect.any(Number), save: progress(1) },
    cyberworlds: { source: 'cloud', savedAt: expect.any(Number), save: { zenith: { awakened: true } } },
    // Nothing on this device says when.
    fuhdev: { source: 'device', savedAt: null, save: { 'fuhdev.ride.v1': { route: 4 } } },
  })
  await expect(notice(page)).toHaveText('Exported NIGHTLINE 90 (cloud), Cyberworlds (cloud), Fuh You Dev Tycoon (device).')
  await expectNoSidewaysScroll(page)
})

test('overlapping presses of Export all saves download one bundle', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
  await open(page, 'nightline-90')
  const url = `${API}/api/saves/cyberworlds`
  const release = await hold(page, url)
  const asked = page.waitForRequest(url)
  const exporter = button(page, 'Export all saves')
  let downloads = 0
  page.on('download', () => downloads++)
  await exporter.click()
  await asked
  await exporter.press('Enter')
  release()
  await expect(notice(page)).toHaveText('Exported Cyberworlds (cloud).')
  await expect.poll(() => downloads).toBe(1)
})

test('an export of every save is whole or not at all', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  let downloads = 0
  page.on('download', () => downloads++)
  await page.route(`${API}/api/saves/cyberworlds`, (route) => route.abort('internetdisconnected'))
  await button(page, 'Export all saves').click()
  await expect(page.getByRole('alert')).toContainText('nothing was exported')
  expect(downloads).toBe(0)
})

for (const action of ['Import JSON', 'Import bundle']) {
  test(`the account arriving keeps focus on ${action}`, async ({ page }) => {
    const player = newName()
    await signIn(page, player)
    await page.goto('about:blank')
    const release = await hold(page, `${API}/auth/session?*`)
    await page.goto(`${STORE}saves/#nightline-90`)
    await expect(page.locator('.account')).toHaveAttribute('data-status', 'loading')
    const single = action === 'Import JSON'
    offerFile(page, single ? progress(1) : bundleOf({ 'nightline-90': { source: 'device', save: progress(1) } }))
    await button(page, action).focus()
    release()
    await expect(page.getByRole('heading', { name: player })).toBeVisible()
    await expect(button(page, action)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(button(page, single ? 'Import save' : 'Import 1 save')).toBeFocused()
  })
}

test('a pending upload cannot answer a request to delete the device copy', async ({ page }) => {
  await signIn(page, newName())
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  const url = `${API}/api/saves/nightline-90`
  const release = await hold(page, url)
  const started = page.waitForRequest(url)
  await button(page, 'Upload to cloud').click()
  await started
  await expect(button(page, 'Delete from this device')).toBeDisabled()
  await expect(button(page, 'Import JSON')).toBeDisabled()
  release()
  await expect(notice(page)).toHaveText('Uploaded to the cloud.')
  await expect(button(page, 'Import JSON')).toBeEnabled()
  await tab(page, /^This device/).click()
  await button(page, 'Delete from this device').click()
  await button(page, 'Delete save').click()
  await expect(tab(page, /^This device/)).toContainText('No save')
})

test('a pending upload stays locked only on its own game when switching saves', async ({ page }) => {
  await signIn(page, newName())
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  const url = `${API}/api/saves/nightline-90`
  const release = await hold(page, url)
  const started = page.waitForRequest(url)
  await button(page, 'Upload to cloud').click()
  await started
  try {
    await page.keyboard.press('PageDown')
    await expect(slot(page, 'Cyberworlds')).toHaveAttribute('aria-expanded', 'true')
    await expect(button(page, 'Import JSON')).toBeEnabled()
    await page.keyboard.press('PageUp')
    await expect(button(page, 'Import JSON')).toBeDisabled()
    await expect(button(page, 'Delete from this device')).toBeDisabled()
    await expect(button(page, 'Upload to cloud')).toBeDisabled()
  } finally {
    release()
  }
  await expect(slot(page, 'NIGHTLINE')).toContainText('Synced')
  await expect(button(page, 'Import JSON')).toBeEnabled()
})

test('a confirmed upload stays locked across Back and Forward', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page, newName())
  await keep(page, 'nightline90', DEVICE)
  await putSave(page, 'nightline-90', progress(1), undefined, 2)
  await page.reload()
  await expect(page.locator('.card').first()).toContainText('Copies differ')
  await page.getByRole('navigation').getByRole('link', { name: 'Saves' }).click()
  await button(page, 'Upload to cloud').click()
  const url = `${API}/api/saves/nightline-90`
  const release = await hold(page, url)
  const started = page.waitForRequest((request) => request.url() === url && request.method() === 'PUT')
  try {
    await button(page, 'Replace cloud save').click()
    await started
    await page.goBack()
    await expect(page.getByRole('list', { name: 'Library' })).toBeVisible()
    await page.goForward()
    await expect(button(page, 'Upload to cloud')).toBeDisabled()
    await expect(button(page, 'Delete cloud save')).toBeDisabled()
  } finally {
    release()
  }
  await expect(slot(page, 'NIGHTLINE')).toContainText('Synced')
})

test('leaving a restore releases its slot before the old read finishes', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', JOURNEY)
  await open(page, 'cyberworlds')
  await expect(page.getByRole('tabpanel')).toContainText('zenith')
  const url = `${API}/api/saves/cyberworlds`
  const release = await hold(page, url)
  const started = page.waitForRequest(url)
  try {
    await button(page, 'Restore from cloud').click()
    await started
    await slot(page, 'NIGHTLINE').click()
    await slot(page, 'Cyberworlds').click()
    await expect(button(page, 'Import JSON')).toBeEnabled()
  } finally {
    release()
  }
})

test('an account switch discards the previous player’s import confirmation', async ({ page }) => {
  await signIn(page, newName())
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  await choose(page, progress(1))
  await button(page, 'Import save').click()
  await expect(button(page, 'Keep it')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(button(page, 'Replace save')).toBeFocused()
  const next = newName()
  await page.request.get(`${API}/auth/mock/start?as=${next}`, { maxRedirects: 0 })
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect(page.getByRole('heading', { name: next })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(slot(page, 'NIGHTLINE')).toBeFocused()
  await page.keyboard.press('Enter')
  expect(await stored(page, 'nightline90')).toEqual(DEVICE)
})

test('importing works from the keyboard, and Escape backs out one step at a time', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a keyboard')
  // Signed in, the preview takes the place of the sync controls.
  await signIn(page, newName())
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  await expect(button(page, 'Upload to cloud')).toBeVisible()
  offerFile(page, progress(1))
  const pick = async () => {
    await button(page, 'Import JSON').focus()
    await expect(button(page, 'Import JSON')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(button(page, 'Import save')).toBeFocused()
  }
  await pick()
  await page.keyboard.press('Escape')
  await expect(button(page, 'Import save')).toBeHidden()
  await expect(button(page, 'Import JSON')).toBeFocused()

  await pick()
  await page.keyboard.press('Enter')
  await expect(button(page, 'Keep it')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(button(page, 'Replace save')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(button(page, 'Import save')).toBeFocused()

  await page.keyboard.press('Enter')
  await expect(button(page, 'Keep it')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(button(page, 'Replace save')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(notice(page)).toHaveText('Imported to this device.')
  await expect(tab(page, /This device/)).toBeFocused()
  await expect(page).toHaveURL(`${STORE}saves/#nightline-90`)
})

const RIDE = { 'fuhdev.ride.v1': { route: 4 }, 'fuhdev.slot': 0 }
const JOURNEY = { zenith: { awakened: true }, forge: { awakened: true } }
const bundleOf = (saves: Record<string, unknown>) => ({ exportedAt: '2026-12-25T10:30:00.000Z', saves })
/** All that this browser keeps, but for the storefront's note of a cloud save it has read, which can come at any time. */
const everything = (page: Page) =>
  page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => !key.startsWith('kslop.cloud.'))))

test('a file with every save brings them all back on an empty device, and the Library shows it', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', JOURNEY)
  await keep(page, 'nightline90', DEVICE)
  await keep(page, 'fuhdev.ride.v1', { route: 4 })
  await keep(page, 'fuhdev.slot', 0)
  await open(page, 'nightline-90')
  const file = await exported(page, 'Export all saves')
  await button(page, 'Sign out').click()
  await expect(page.locator('.account')).toHaveAttribute('data-status', 'guest')
  await page.evaluate(() => localStorage.clear())
  await open(page, 'nightline-90')

  await chooseBundle(page, file.text, file.name)
  await expect(incoming(page)).toContainText(file.name)
  await expect(incoming(page).getByRole('checkbox')).toHaveCount(3)
  for (const [name, text] of [
    ['NIGHTLINE 90', `3 of 48 stars, ${JSON.stringify(DEVICE).length} bytes (device)`],
    ['Cyberworlds', `2 of 7 worlds, ${JSON.stringify(JOURNEY).length} bytes (cloud)`],
    ['Fuh You Dev Tycoon', `Line 5 of 10, ${JSON.stringify(RIDE).length} bytes (device)`],
  ] as const) {
    await expect(pick(page, name)).toBeChecked()
    await expect(pick(page, name)).toContainText(text)
    await expect(pick(page, name)).toContainText('No save on this device yet')
  }
  await expectNoSidewaysScroll(page)
  expect(await everything(page)).not.toHaveProperty('nightline90')

  await button(page, 'Import 3 saves').dblclick()
  await expect(notice(page)).toHaveText('Imported to this device: NIGHTLINE 90, Cyberworlds, Fuh You Dev Tycoon.')
  await expect(incoming(page)).toHaveCount(0)
  expect(await everything(page)).toMatchObject({
    nightline90: JSON.stringify(DEVICE),
    'cyberworlds.journey': JSON.stringify(JOURNEY),
    'fuhdev.ride.v1': '{"route":4}',
    'fuhdev.slot': '0',
  })

  const card = await library(page)
  await expect(card('NIGHTLINE 90')).toContainText('3 of 48 stars')
  await expect(card('Cyberworlds')).toContainText('2 of 7 worlds')
  await expect(card('Fuh You Dev Tycoon')).toContainText('Line 5 of 10')
})

test('only the chosen games are imported, and replacing a save asks first', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(1), undefined, 2)
  await keep(page, 'nightline90', DEVICE)
  await keep(page, 'cyberworlds.journey', { zenith: { awakened: true } })
  await open(page, 'nightline-90')
  const before = await everything(page)
  await chooseBundle(page, bundleOf({
    'nightline-90': { source: 'cloud', save: progress(2) },
    cyberworlds: { source: 'device', save: JOURNEY },
    fuhdev: { source: 'device', save: RIDE },
  }))
  await expect(pick(page, 'NIGHTLINE 90')).toContainText('Cloud save stays as it is')
  await expect(pick(page, 'NIGHTLINE 90')).toContainText('Replaces 3 of 48 stars')
  await expect(pick(page, 'Cyberworlds')).toContainText('No cloud save yet')
  await expect(pick(page, 'Fuh You Dev Tycoon')).toContainText('Nothing is replaced')

  await pick(page, 'Cyberworlds').click()
  await expect(pick(page, 'Cyberworlds')).not.toBeChecked()
  await expect(pick(page, 'Cyberworlds')).toContainText('Keeps 1 of 7 worlds')
  await button(page, 'Import 2 saves').click()
  const confirm = page.getByRole('dialog', { name: 'Replace the NIGHTLINE 90 save on this device?' })
  await expect(confirm).toContainText('NIGHTLINE 90 (3 of 48 stars')
  await expect(confirm).not.toContainText('Cyberworlds')
  await expect(confirm.getByRole('button', { name: 'Keep it' })).toBeFocused()
  await expectNoSidewaysScroll(page)
  await confirm.getByRole('button', { name: 'Keep it' }).click()
  await expect(confirm).toHaveCount(0)
  expect(await everything(page)).toEqual(before)

  await pick(page, 'Cyberworlds').click()
  await button(page, 'Import 3 saves').click()
  await expect(page.getByRole('dialog', { name: 'Replace 2 saves on this device?' })).toContainText('Cyberworlds (1 of 7 worlds')
  await button(page, 'Keep them').click()

  await pick(page, 'Cyberworlds').click()
  await button(page, 'Import 2 saves').click()
  await button(page, 'Replace save').dblclick()
  await expect(notice(page)).toHaveText('Imported to this device: NIGHTLINE 90, Fuh You Dev Tycoon.')
  // Settings belong to the device, and the best run is the same one, so its ghost stays too.
  expect(await stored(page, 'nightline90')).toEqual({ ...progress(2), quality: 1, volume: 0.2, best: DEVICE.best })
  expect(await stored(page, 'cyberworlds.journey')).toEqual({ zenith: { awakened: true } })
  expect(await stored(page, 'fuhdev.ride.v1')).toEqual({ route: 4 })
  expect((await getSave(page, 'nightline-90'))!.payload).toEqual(progress(1))
  // The next launch asks, and replaces neither copy by itself.
  expect(await play(page, 'nightline-90', 'nightline90')).toBe('conflict')
  expect((await getSave(page, 'nightline-90'))!.payload).toEqual(progress(1))
})

test('each game in a file says how it stands against this device, and nothing about a cloud nobody is signed in to', async ({ page }) => {
  await page.goto(STORE)
  const [before, now, after] = [1, 2, 3].map((day) => Date.UTC(2026, 11, day)) as [number, number, number]
  const saved = (key: string, schemaVersion: number) => keep(page, `kslop.sync.${key}`, { userId: null, etag: null, sent: null, deferred: null, savedAt: now, schemaVersion })
  await keep(page, 'nightline90', DEVICE)
  await saved('nightline90', 1)
  await keep(page, 'cyberworlds.journey', JOURNEY)
  await saved('cyberworlds.journey', 1)
  await keep(page, 'fuhdev.ride.v1', { route: 4 })
  await saved('fuhdev.ride.v1', 8)
  await open(page, 'nightline-90')
  await chooseBundle(page, bundleOf({
    // The cloud never has the settings or the ghost, so it is the same save without them.
    'nightline-90': { source: 'cloud', savedAt: before, save: progress(3) },
    cyberworlds: { source: 'cloud', savedAt: before, save: { zenith: { awakened: true } } },
    fuhdev: { source: 'device', savedAt: after, save: { 'fuhdev.ride.v1': { route: 6 } } },
    'wirt-dash': { source: 'device', savedAt: after, save: { best: { 1: 41.2 } } },
  }))
  for (const [name, stands, version, impact] of [
    ['NIGHTLINE 90', 'Same progress as here', 'Imports as version 2, over version 1', 'Replaces 3 of 48 stars'],
    ['Cyberworlds', 'Older than this device', 'Imports as version 1', 'Replaces 2 of 7 worlds'],
    ['Fuh You Dev Tycoon', 'Newer than this device', 'Imports as version 8', 'Replaces Line 5 of 10'],
    ['Wirt Dash', 'No save on this device yet', 'Imports as version 3', 'Nothing is replaced'],
  ] as const) {
    for (const text of [stands, version, impact]) await expect(pick(page, name)).toContainText(text)
    await expect(pick(page, name)).not.toContainText(/cloud save/i)
  }
  await expectNoSidewaysScroll(page)
  // From the first game to the key with the focus, all of it is on the screen, even on a phone.
  await expect(button(page, 'Import 4 saves')).toBeInViewport({ ratio: 1 })
  await expect(pick(page, 'NIGHTLINE 90')).toBeInViewport({ ratio: 1 })
})

test('a signed-in phone keeps Import above the tabs even when the four-game review needs scrolling', async ({ page, viewport }) => {
  test.skip(viewport?.width !== 390, 'phone layout')
  await signIn(page, newName())
  await page.goto(`${STORE}saves/`)
  await expect(page.locator('.account')).toHaveAttribute('data-status', 'signed-in')
  offerFile(page, bundleOf({
    'nightline-90': { source: 'cloud', save: progress(3) },
    cyberworlds: { source: 'cloud', save: JOURNEY },
    fuhdev: { source: 'device', save: RIDE },
    'wirt-dash': { source: 'device', save: { best: { 1: 41.2 } } },
  }))
  for (const [width, height] of [[390, 844], [320, 568]] as const) {
    await page.setViewportSize({ width, height })
    await button(page, 'Import bundle').click()
    const action = button(page, 'Import 4 saves')
    await expect(action).toBeFocused()
    if (width === 390) await expect(incoming(page).getByText('Choose what to import')).toBeInViewport({ ratio: 1 })
    const box = (await action.boundingBox())!
    expect(box.y + box.height).toBeLessThan((await page.locator('.topbar nav').boundingBox())!.y)
    await page.keyboard.press('Escape')
  }
})

test('a file with every save, imported signed out, leaves a save with the player it was kept for', async ({ page }) => {
  await signIn(page, newName())
  await keep(page, 'cyberworlds.journey', { zenith: { awakened: true } })
  await open(page, 'cyberworlds')
  await button(page, 'Upload to cloud').click()
  await expect(slot(page, 'Cyberworlds')).toContainText('Synced')
  await button(page, 'Sign out').click()
  await expect(page.locator('.account')).toHaveAttribute('data-status', 'guest')
  await chooseBundle(page, bundleOf({ cyberworlds: { source: 'device', save: JOURNEY } }))
  await button(page, 'Import 1 save').click()
  await button(page, 'Replace save').click()
  await expect(notice(page)).toHaveText('Imported to this device: Cyberworlds.')

  await signIn(page, newName())
  expect(await play(page, 'cyberworlds', 'cyberworlds.journey')).toBe('conflict')
  expect(await getSave(page, 'cyberworlds')).toBeNull()
})

test('files that hold no saves kslop can use are turned away and change nothing', async ({ page }) => {
  await page.goto(STORE)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  const before = await everything(page)
  const good = { source: 'device', save: progress(1) }
  const refused = async (bundle: unknown, reason: RegExp) => {
    await chooseBundle(page, bundleOf({ 'nightline-90': good }))
    await expect(button(page, 'Import 1 save')).toBeVisible()
    await expect(page.getByRole('alert')).toBeHidden()
    await chooseBundle(page, bundle)
    await expect(page.getByRole('alert')).toHaveText(reason)
    await expect(incoming(page)).toHaveCount(0)
  }
  await refused('{"saves":', /could not be read as JSON/)
  await refused(progress(1), /not a file from Export all saves.*Import JSON/)
  await refused({ saves: [good] }, /not a file from Export all saves/)
  await refused({ ...bundleOf({ 'nightline-90': good }), exportedAt: 'soon' }, /not a file from Export all saves/)
  await refused(bundleOf({}), /no saves in this file/)
  await refused(bundleOf({ 'nightline-90': good, tetris: good }), /a game that is not on kslop/)
  await refused(bundleOf({ 'nightline-90': progress(1) }), /not a NIGHTLINE.90 save/)
  await refused(bundleOf({ 'nightline-90': { source: 'device', save: { ...progress(1), notes: 'x'.repeat(256 * 1024) } } }), /NIGHTLINE.90 save is too large/)
  await refused(' '.repeat(17 * 1024 * 1024), /file is too large/)
  expect(await everything(page)).toEqual(before)
})

test('one bad save in a file is shown with the reason, and the others can still be imported', async ({ page }) => {
  await page.goto(STORE)
  await open(page, 'nightline-90')
  await chooseBundle(page, { saves: { 'wirt-dash': { source: 'device', save: progress(1) }, cyberworlds: { source: 'cloud', save: JOURNEY } } })
  await expect(pick(page, 'Wirt Dash')).toBeDisabled()
  await expect(pick(page, 'Wirt Dash')).not.toBeChecked()
  await expect(pick(page, 'Wirt Dash')).toContainText('This is not a Wirt Dash save.')
  // The arrows stop there for the reason, and choosing it does nothing.
  await button(page, 'Import 1 save').focus()
  await page.keyboard.press('ArrowUp')
  await expect(pick(page, 'Wirt Dash')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  await pick(page, 'Wirt Dash').click({ force: true })
  await expect(pick(page, 'Wirt Dash')).not.toBeChecked()
  await button(page, 'Import 1 save').click()
  await expect(notice(page)).toHaveText('Imported to this device: Cyberworlds.')
  expect(await stored(page, 'night-shift.set.3')).toBeNull()
})

test('one key chooses every game that can be imported or none of them, and stays where it is', async ({ page, isMobile }, info) => {
  await page.goto(STORE)
  await keep(page, 'cyberworlds.journey', { zenith: { awakened: true } })
  await open(page, 'cyberworlds')
  const good = { 'nightline-90': { source: 'device', save: progress(1) }, cyberworlds: { source: 'cloud', save: JOURNEY } }
  // With one game to import, its own row is enough.
  await chooseBundle(page, bundleOf({ cyberworlds: good.cyberworlds, 'wirt-dash': { source: 'device', save: progress(1) } }))
  await expect(button(page, 'Import 1 save')).toBeVisible()
  await expect(button(page, 'Clear').or(button(page, 'Select all'))).toHaveCount(0)

  // The longest that a date gets.
  await chooseBundle(page, { exportedAt: new Date(Date.now() - 58 * 60_000).toISOString(), saves: { ...good, 'wirt-dash': { source: 'device', save: progress(1) } } })
  const [clear, all] = [button(page, 'Clear'), button(page, 'Select all')]
  const chosen = incoming(page).getByRole('checkbox', { checked: true })
  const press = (key: typeof clear) => isMobile ? key.tap() : key.click()
  await expect(chosen).toHaveCount(2)
  const head = () => incoming(page).locator('strong, .file, .file + p, .every').evaluateAll((nodes) => nodes.slice(0, 4).map((node) => JSON.stringify(node.getBoundingClientRect())))
  const sizes = isMobile ? [page.viewportSize()!.width] : [320, 390, 834, 1440]
  for (const width of sizes) {
    await page.setViewportSize({ width, height: page.viewportSize()!.height })
    await incoming(page).scrollIntoViewIfNeeded()
    const before = await head()
    // The date stays on one line beside it.
    expect(await incoming(page).locator('.file + p').evaluate((line) => line.clientHeight / parseFloat(getComputedStyle(line).lineHeight)), `at ${width}px`).toBe(1)
    await press(clear)
    await expect(chosen).toHaveCount(0)
    await expect(button(page, 'Import 0 saves')).toBeDisabled()
    expect(await head(), `at ${width}px`).toEqual(before)
    await expectNoSidewaysScroll(page)
    await incoming(page).screenshot({ path: `test-results/screens/bundle-none-${width}-${info.project.name}.png`, scale: 'device' })
    await press(all)
    await expect(chosen).toHaveCount(2)
    expect(await head(), `at ${width}px`).toEqual(before)
  }
  await expect(pick(page, 'Wirt Dash')).not.toBeChecked()

  // With some of them chosen, it takes the rest first.
  await pick(page, 'Cyberworlds').click()
  await press(all)
  await expect(chosen).toHaveCount(2)
  await press(clear)
  await pick(page, 'Cyberworlds').click()
  await expect(all).toBeVisible()
  await button(page, 'Import 1 save').click()
  await button(page, 'Replace save').click()
  await expect(notice(page)).toHaveText('Imported to this device: Cyberworlds.')
  expect(await stored(page, 'nightline90')).toBeNull()
})

test('when any chosen save changes in another tab, none of the file is imported', async ({ page }) => {
  await page.goto(STORE)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  await chooseBundle(page, bundleOf({ 'nightline-90': { source: 'cloud', save: progress(2) }, cyberworlds: { source: 'cloud', save: JOURNEY } }))
  await button(page, 'Import 2 saves').click()
  const elsewhere = { zenith: { awakened: true } }
  await keep(page, 'cyberworlds.journey', elsewhere)
  await button(page, 'Replace save').click()
  await expect(page.getByRole('alert')).toContainText('nothing was replaced')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await stored(page, 'nightline90')).toEqual(DEVICE)
  expect(await stored(page, 'cyberworlds.journey')).toEqual(elsewhere)

  // The page now shows both as they are, so the same choice asks about both.
  await expect(pick(page, 'Cyberworlds')).toContainText('Replaces 1 of 7 worlds')
  await button(page, 'Import 2 saves').click()
  await button(page, 'Replace saves').click()
  await expect(notice(page)).toContainText('Imported to this device')
  expect(await stored(page, 'cyberworlds.journey')).toEqual(JOURNEY)
})

test('a file that does not fit in this browser leaves every save as it was', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(3), undefined, 2)
  await open(page, 'nightline-90')
  await button(page, 'Restore from cloud').click()
  await expect(slot(page, 'NIGHTLINE 90')).toContainText('Synced')
  await page.evaluate(() => {
    // Leaves less room than the second save needs.
    for (let size = 1024 * 1024, n = 0; size > 32 * 1024; n++) {
      try {
        localStorage.setItem(`filler${n}`, 'x'.repeat(size))
      } catch {
        size /= 2
      }
    }
  })
  const before = await everything(page)
  await chooseBundle(page, bundleOf({
    'nightline-90': { source: 'cloud', save: progress(2) },
    fuhdev: { source: 'cloud', save: { 'fuhdev.ride.v1': { route: 4, log: 'x'.repeat(200 * 1024) } } },
  }))
  await button(page, 'Import 2 saves').click()
  await button(page, 'Replace save').click()
  await expect(page.getByRole('alert')).toContainText('nothing has changed')
  expect(await everything(page)).toEqual(before)

  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith('filler')) localStorage.removeItem(key)
  })
  await button(page, 'Replace save').click()
  await expect(page.getByText('Imported to this device: NIGHTLINE 90, Fuh You Dev Tycoon.')).toBeVisible()
})

test('both reviews use the export time when the entry has no time of its own', async ({ page }) => {
  await page.goto(STORE)
  await keep(page, 'cyberworlds.journey', { zenith: { awakened: true } })
  await keep(page, 'kslop.sync.cyberworlds.journey', { userId: null, savedAt: Date.UTC(2026, 11, 26) })
  await open(page, 'cyberworlds')
  const file = bundleOf({ cyberworlds: { source: 'device', save: JOURNEY } })
  await chooseBundle(page, file)
  await expect(pick(page, 'Cyberworlds')).toContainText('Older than this device')
  await choose(page, file)
  await expect(page.getByRole('region', { name: 'Save to import' })).toContainText('Older than this device')
})

test('a file with every save, opened under one game, gives that game its own save', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 320, height: 568 })
  await page.goto(STORE)
  await open(page, 'cyberworlds')
  await choose(page, bundleOf({ cyberworlds: { source: 'cloud', save: JOURNEY }, fuhdev: { source: 'device', save: RIDE } }), bundleName)
  const preview = page.getByRole('region', { name: 'Save to import' })
  await expect(preview).toContainText('2 of 7 worlds')
  await expect(preview).toContainText('Only the Cyberworlds save is taken from this file.')
  await expectNoSidewaysScroll(page)
  await button(page, 'Import save').click()
  await expect(notice(page)).toHaveText('Imported to this device.')
  expect(await stored(page, 'cyberworlds.journey')).toEqual(JOURNEY)
  expect(await stored(page, 'fuhdev.ride.v1')).toBeNull()

  await slot(page, 'Wirt Dash').click()
  await choose(page, bundleOf({ cyberworlds: { source: 'cloud', save: JOURNEY } }))
  await expect(page.getByRole('alert')).toHaveText(/no Wirt Dash save in this file\. Import bundle/)
})

test('choosing from a file works from the keyboard, and Escape backs out one step at a time', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a keyboard')
  await page.goto(STORE)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  offerFile(page, bundleOf({ 'nightline-90': { source: 'cloud', save: progress(1) }, cyberworlds: { source: 'cloud', save: JOURNEY } }))
  const pickFile = async () => {
    await button(page, 'Import bundle').focus()
    await expect(button(page, 'Import bundle')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(button(page, 'Import 2 saves')).toBeFocused()
  }
  await pickFile()
  await page.keyboard.press('Escape')
  await expect(incoming(page)).toHaveCount(0)
  await expect(button(page, 'Import bundle')).toBeFocused()

  // Up from the first game is the key for all of them, which keeps the focus as its word changes.
  await pickFile()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp')
  await expect(button(page, 'Clear')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(button(page, 'Select all')).toBeFocused()
  await expect(button(page, 'Import 0 saves')).toBeDisabled()
  await page.keyboard.press('Space')
  await expect(button(page, 'Clear')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(pick(page, 'NIGHTLINE 90')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(pick(page, 'Cyberworlds')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(pick(page, 'Cyberworlds')).not.toBeChecked()
  await page.keyboard.press('ArrowUp')
  await expect(pick(page, 'NIGHTLINE 90')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(pick(page, 'NIGHTLINE 90')).not.toBeChecked()
  await expect(button(page, 'Import 0 saves')).toBeDisabled()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await expect(button(page, 'Import 1 save')).toBeFocused()

  await page.keyboard.press('Enter')
  await expect(button(page, 'Keep it')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(button(page, 'Import 1 save')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(button(page, 'Keep it')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(button(page, 'Replace save')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(notice(page)).toHaveText('Imported to this device: NIGHTLINE 90.')
  await expect(button(page, 'Import bundle')).toBeFocused()
  await expect(page).toHaveURL(`${STORE}saves/#nightline-90`)
})

test('an import cannot be changed or cancelled after the write while the account refreshes', async ({ page }) => {
  await open(page, 'nightline-90')
  await chooseBundle(page, bundleOf({ cyberworlds: { source: 'cloud', save: JOURNEY }, fuhdev: { source: 'device', save: RIDE } }))
  const release = await hold(page, `${API}/auth/session?*`)
  try {
    await button(page, 'Import 2 saves').click()
    expect(await stored(page, 'cyberworlds.journey')).toEqual(JOURNEY)
    await page.keyboard.press('Escape')
    await expect(button(page, 'Clear')).toBeDisabled()
    await expect(pick(page, 'Cyberworlds')).toBeDisabled()
    await expect(button(page, 'Cancel')).toBeDisabled()
    await expect(button(page, 'Import 2 saves')).toBeDisabled()
  } finally {
    release()
  }
  await expect(notice(page)).toHaveText('Imported to this device: Cyberworlds, Fuh You Dev Tycoon.')
  await expect(button(page, 'Import bundle')).toBeFocused()
})

test('a replacement cannot be cancelled after the write while the account refreshes', async ({ page }) => {
  await page.goto(STORE)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  await choose(page, progress(2))
  await button(page, 'Import save').click()
  const release = await hold(page, `${API}/auth/session?*`)
  await button(page, 'Replace save').click()
  expect(await stored(page, 'nightline90')).toMatchObject(progress(2))
  await page.keyboard.press('Escape')
  await expect(button(page, 'Keep it')).toBeDisabled()
  release()
  await expect(notice(page)).toHaveText('Imported to this device.')
  await expect(tab(page, /This device/)).toBeFocused()
})

test('a click or a tap that ends a review goes back to Import bundle, without a ring', async ({ page, isMobile }) => {
  const press = (name: string) => isMobile ? button(page, name).tap() : button(page, name).click()
  await page.goto(STORE)
  await open(page, 'nightline-90')
  offerFile(page, bundleOf({ cyberworlds: { source: 'cloud', save: JOURNEY }, fuhdev: { source: 'device', save: RIDE } }))
  const review = async () => {
    await press('Import bundle')
    await expect(button(page, 'Import 2 saves')).toBeFocused()
  }
  const back = async () => {
    await expect(incoming(page)).toHaveCount(0)
    await expect(button(page, 'Import bundle')).toBeFocused()
    await expect(button(page, 'Import bundle')).toHaveCSS('outline-style', 'none')
  }
  await review()
  await press('Cancel')
  await back()
  // Nothing is in the way the first time. The second asks first.
  await review()
  await press('Import 2 saves')
  await expect(notice(page)).toHaveText('Imported to this device: Cyberworlds, Fuh You Dev Tycoon.')
  await back()
  await review()
  await press('Import 2 saves')
  await press('Replace saves')
  await expect(notice(page)).toHaveText('Imported to this device: Cyberworlds, Fuh You Dev Tycoon.')
  await back()
  // A file that cannot be read closes the one before it.
  await review()
  await chooseBundle(page, '{')
  await expect(page.getByRole('alert')).toBeVisible()
  await back()
})

test('Escape closes the file being reviewed from anywhere on the page, one at a time, before it leaves', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a keyboard')
  await page.goto(STORE)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  const single = page.getByRole('region', { name: 'Save to import' })
  const both = async () => {
    await chooseBundle(page, bundleOf({ 'nightline-90': { source: 'cloud', save: progress(1) }, cyberworlds: { source: 'cloud', save: JOURNEY } }))
    await expect(button(page, 'Import 2 saves')).toBeFocused()
    await choose(page, progress(2))
    await expect(button(page, 'Import save')).toBeFocused()
  }

  // Escape in an editable field belongs to that field.
  await both()
  await page.evaluate(() => document.querySelector('main')!.insertAdjacentHTML('beforeend', '<input type="search">'))
  const field = page.getByRole('searchbox')
  await field.press('Escape')
  await expect(field).toBeFocused()
  await expect(incoming(page)).toBeVisible()

  // The confirmation goes first, then the review that has focus.
  await button(page, 'Import save').press('Enter')
  await expect(button(page, 'Keep it')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button(page, 'Import save')).toBeFocused()
  await expect(incoming(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(single).toHaveCount(0)
  await expect(button(page, 'Import JSON')).toBeFocused()
  await expect(incoming(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(incoming(page)).toHaveCount(0)
  await expect(button(page, 'Import bundle')).toBeFocused()

  // A click on the words leaves focus on nothing. Updating a row must not reorder the reviews.
  await both()
  await pick(page, 'Cyberworlds').click()
  await incoming(page).getByText('Choose what to import').click()
  await page.keyboard.press('Escape')
  await expect(incoming(page)).toHaveCount(0)
  await expect(single).toBeVisible()
  await expect(page.locator(':focus')).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Escape')
  await expect(single.or(incoming(page))).toHaveCount(0)
  await expect(page).toHaveURL(`${STORE}saves/#nightline-90`)

  // Held down, it closes the question and not the file behind it.
  await chooseBundle(page, bundleOf({ 'nightline-90': { source: 'cloud', save: progress(1) } }))
  await button(page, 'Import 1 save').press('Enter')
  await expect(button(page, 'Keep it')).toBeFocused()
  await page.keyboard.down('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.down('Escape')
  await page.keyboard.up('Escape')
  await expect(button(page, 'Import 1 save')).toBeFocused()

  // Home and End reach the ends of the list, as they do elsewhere.
  await chooseBundle(page, bundleOf({ 'nightline-90': { source: 'cloud', save: progress(1) }, cyberworlds: { source: 'cloud', save: JOURNEY }, fuhdev: { source: 'device', save: RIDE } }))
  await expect(button(page, 'Import 3 saves')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(pick(page, 'Fuh You Dev Tycoon')).toBeFocused()
  await page.keyboard.press('Home')
  await expect(pick(page, 'NIGHTLINE 90')).toBeFocused()
  await page.keyboard.press('End')
  await expect(pick(page, 'Fuh You Dev Tycoon')).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(incoming(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(STORE)
})

test('the Library follows an import, a restore and a delete, whatever the last session said', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(1), undefined, 2)
  await postStats(page, 'nightline-90', { label: '3 of 48 stars', progress: 3 / 48 })
  await keep(page, 'nightline90', DEVICE)
  await keep(page, 'kslop.play.nightline-90', { lastPlayedAt: Date.now() - 60_000, sessions: 1, summary: { label: '3 of 48 stars' } })
  const shows = async (label: string | null) => {
    const card = (await library(page))('NIGHTLINE 90')
    const check = () => (label ? expect(card).toContainText(label) : expect(card).not.toContainText('stars'))
    await check()
    await page.reload()
    await expect(page.locator('.me')).toContainText('player-')
    await check()
  }

  await open(page, 'nightline-90')
  await chooseBundle(page, bundleOf({ 'nightline-90': { source: 'device', save: progress(2) } }))
  await button(page, 'Import 1 save').click()
  await button(page, 'Replace save').click()
  await expect(notice(page)).toContainText('Imported')
  await shows('2 of 48 stars')

  await open(page, 'nightline-90')
  await button(page, 'Restore from cloud').click()
  await button(page, 'Replace save').click()
  await expect(slot(page, 'NIGHTLINE 90')).toContainText('Synced')
  await shows('1 of 48 stars')

  await open(page, 'nightline-90')
  await tab(page, /This device/).click()
  await button(page, 'Delete from this device').click()
  await button(page, 'Delete save').click()
  await expect(tab(page, /This device/)).toContainText('No save')
  await shows('1 of 48 stars')

  await open(page, 'nightline-90')
  await button(page, 'Delete cloud save').click()
  await button(page, 'Delete save').click()
  await expect(slot(page, 'NIGHTLINE 90')).toContainText('No save yet')
  await shows(null)
})

test('the Library shows what was played on another device since this one last synced', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(1), undefined, 2)
  await open(page, 'nightline-90')
  await button(page, 'Restore from cloud').click()
  await expect(slot(page, 'NIGHTLINE 90')).toContainText('Synced')
  await putSave(page, 'nightline-90', progress(3), (await getSave(page, 'nightline-90'))!.etag, 2)
  await postStats(page, 'nightline-90', { label: '3 of 48 stars', progress: 3 / 48 })
  await page.goto(STORE)
  await expect(page.locator('.card').filter({ hasText: 'NIGHTLINE 90' })).toContainText('3 of 48 stars')
})

test('a browser that has never seen these saves shows how far each one really got', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(5), undefined, 2)
  await putSave(page, 'cyberworlds', JOURNEY)
  await putSave(page, 'fuhdev', { 'fuhdev.ride.v1': { route: 4 }, 'fuhdev.slot': 0 }, undefined, 8)
  await putSave(page, 'wirt-dash', { best: { 1: 41.2, 2: 50 } }, undefined, 3)
  // The last session ended on some other save.
  await postStats(page, 'nightline-90', { label: '3 of 48 stars', progress: 3 / 48 })
  await postStats(page, 'wirt-dash', { label: '9 of 10 tracks', progress: 0.9 })
  expect(Object.keys(await everything(page))).toEqual([])

  const asked: string[] = []
  page.on('request', (request) => request.url().startsWith(API) && asked.push(request.url().slice(API.length)))
  const label = { 'NIGHTLINE 90': '5 of 48 stars', Cyberworlds: '2 of 7 worlds', 'Fuh You Dev Tycoon': 'Line 5 of 10', 'Wirt Dash': '2 of 10 tracks' }
  await page.goto(STORE, { waitUntil: 'networkidle' })
  for (const [name, text] of Object.entries(label)) await expect(page.locator('.card').filter({ hasText: name })).toContainText(text)
  expect(asked).toEqual(['/auth/session?include=saves'])

  await page.locator('.card').filter({ hasText: 'NIGHTLINE 90' }).getByRole('link').first().click()
  await expect(page.locator('.playbar')).toContainText('5 of 48 stars')
  await page.goto(`${STORE}games/wirt-dash/`, { waitUntil: 'networkidle' })
  await expect(page.locator('.playbar')).toContainText('2 of 10 tracks')
  expect(asked).toEqual(['/auth/session?include=saves', '/auth/session?include=saves'])
})

test('with an API that does not report progress yet, the Library goes by the last session', async ({ page }) => {
  await page.route(`${API}/auth/session?include=saves`, async (route) => {
    const response = await route.fetch()
    const session = (await response.json()) as { games?: { save: { progress?: unknown } | null }[] }
    for (const { save } of session.games ?? []) delete save?.progress
    await route.fulfill({ response, json: session })
  })
  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(5), undefined, 2)
  await postStats(page, 'nightline-90', { label: '3 of 48 stars', progress: 3 / 48 })
  await page.goto(STORE)
  await expect(page.locator('.card').filter({ hasText: 'NIGHTLINE 90' })).toContainText('3 of 48 stars')
})

test('stale Saves tab blocks cross-tab sign-out, upload, and cloud delete after another account takes over', async ({ page }) => {
  allowConsole(page, /status of 401/)
  const [first, second, third] = [newName(), newName(), newName()]
  await signIn(page, first)
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } })
  await keep(page, 'cyberworlds.journey', JOURNEY)
  await open(page, 'cyberworlds')
  await expect(button(page, 'Upload to cloud')).toBeVisible()

  // Another window signs in as the second player and stores their own save.
  const switched = await page.request.get(`${API}/auth/mock/start?as=${second}`, { maxRedirects: 0 })
  expect(switched.status()).toBe(302)
  const secondSave = { forge: { awakened: true } }
  await putSave(page, 'cyberworlds', secondSave)

  // Stale sign-out fails with 401 and leaves the second account's session intact.
  const logout = page.waitForResponse(`${API}/auth/logout`)
  await button(page, 'Sign out').click()
  expect((await logout).status()).toBe(401)
  await expect(page.locator('.account').getByRole('alert')).toContainText('Could not confirm sign-out')
  expect((await (await page.request.get(`${API}/auth/session`)).json()).user.name).toBe(second)

  // Stale upload fails with 401, leaves the second account's cloud save intact, and refreshes the tab to the active account.
  await button(page, 'Upload to cloud').click()
  const upload = page.waitForResponse(`${API}/api/saves/cyberworlds`)
  await button(page, 'Replace cloud save').click()
  expect((await upload).status()).toBe(401)
  await expect(page.getByRole('heading', { name: second })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await getSave(page, 'cyberworlds'))!.payload).toEqual(secondSave)

  // Another window takes over as a third player: stale cloud delete fails with 401 and leaves the third player's save intact.
  const switchedAgain = await page.request.get(`${API}/auth/mock/start?as=${third}`, { maxRedirects: 0 })
  expect(switchedAgain.status()).toBe(302)
  const thirdSave = { conduit: { awakened: true } }
  await putSave(page, 'cyberworlds', thirdSave)

  await button(page, 'Delete cloud save').click()
  const removal = page.waitForResponse(`${API}/api/saves/cyberworlds`)
  await button(page, 'Delete save').click()
  expect((await removal).status()).toBe(401)
  await expect(page.getByRole('heading', { name: third })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await getSave(page, 'cyberworlds'))!.payload).toEqual(thirdSave)
})

test('selective multi-game bundle import rolls back multi-key saves atomically on quota failure and updates Library', async ({ page }) => {
  await page.goto(STORE)
  await keep(page, 'fuhdev.ride.v1', { route: 1 })
  await keep(page, 'fuhdev.ride.v1.2', { route: 6 })
  await keep(page, 'fuhdev.slot', 1)
  await keep(page, 'cyberworlds.journey', { zenith: { awakened: true } })
  await open(page, 'fuhdev')
  await page.evaluate(() => {
    for (let size = 1024 * 1024, n = 0; size > 32 * 1024; n++) {
      try {
        localStorage.setItem(`filler${n}`, 'x'.repeat(size))
      } catch {
        size /= 2
      }
    }
  })
  const before = await everything(page)
  await chooseBundle(
    page,
    bundleOf({
      fuhdev: { source: 'cloud', save: { 'fuhdev.ride.v1': { route: 3 }, 'fuhdev.slot': 0 } },
      cyberworlds: { source: 'cloud', save: JOURNEY },
      'nightline-90': { source: 'device', save: { ...progress(4), notes: 'x'.repeat(200 * 1024) } },
    }),
  )
  // Uncheck Cyberworlds so only multi-key Fuhdev + oversized Nightline are selected.
  await pick(page, 'Cyberworlds').click()
  await expect(pick(page, 'Cyberworlds')).not.toBeChecked()
  await button(page, 'Import 2 saves').click()
  await button(page, 'Replace save').press('Enter')
  await expect(page.getByRole('alert')).toContainText('nothing has changed')
  await expect(button(page, 'Replace save')).toBeFocused()
  expect(await everything(page)).toEqual(before)

  // Free space and complete the same selective import: multi-key Fuhdev updates, skipped Cyberworlds stays untouched.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith('filler')) localStorage.removeItem(key)
  })
  await button(page, 'Replace save').click()
  await expect(notice(page)).toHaveText('Imported to this device: NIGHTLINE 90, Fuh You Dev Tycoon.')
  expect(await stored(page, 'fuhdev.ride.v1')).toEqual({ route: 3 })
  expect(await stored(page, 'fuhdev.ride.v1.2')).toBeNull()
  expect(await stored(page, 'cyberworlds.journey')).toEqual({ zenith: { awakened: true } })

  const card = await library(page)
  await expect(card('NIGHTLINE 90')).toContainText('4 of 48 stars')
  await expect(card('Fuh You Dev Tycoon')).toContainText('Line 4 of 10')
  await expect(card('Cyberworlds')).toContainText('1 of 7 worlds')
})
