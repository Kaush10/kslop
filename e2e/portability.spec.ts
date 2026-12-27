import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import type { GameId, Json, KslopClient } from 'kslop'
import { API, expect, expectNoSidewaysScroll, getSave, newName, putSave, signIn, SITE, STORE, test } from './player'

/** What NIGHTLINE 90 keeps in one key: the driver's progress, among settings and a ghost that never leave the device. */
const progress = (stars: number) => ({
  version: 2,
  car: 'gt90',
  best: { score: 900, combo: 4, topMph: 120, miles: 3 },
  career: { credits: 10, stars: { 'hub-0': stars } },
})
const { version, car, best, career } = progress(3)
const DEVICE = { version, quality: 1, car, volume: 0.2, best: { ...best, replay: { path: [1, 2, 3] } }, career }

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

const choose = (page: Page, save: unknown, name = 'backup.json') =>
  page.locator('input[type=file]').setInputFiles({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(typeof save === 'string' ? save : JSON.stringify(save, null, 2)),
  })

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
  await expect(page.getByRole('status')).toHaveText('Imported to this device.')
  await expect(tab(page, /This device/)).toContainText('3 of 48 stars')
  expect(await page.evaluate(() => localStorage.getItem('nightline90'))).toBe(JSON.stringify(DEVICE))
})

test('an import over a save asks first, keeps this device’s settings and leaves the cloud alone', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'nightline-90', progress(1), undefined, 2)
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')

  await choose(page, progress(2))
  await expect(page.getByRole('region', { name: 'Save to import' })).toContainText('Replaces the save on this device: 3 of 48 stars')
  await button(page, 'Import save').click()
  const confirm = page.getByRole('dialog', { name: 'Replace the NIGHTLINE 90 save on this device?' })
  await expect(confirm).toContainText('2 of 48 stars')
  await expect(confirm).toContainText('3 of 48 stars')
  await expectNoSidewaysScroll(page)
  await confirm.getByRole('button', { name: 'Keep it' }).click()
  await expect(confirm).toHaveCount(0)
  expect(await stored(page, 'nightline90')).toEqual(DEVICE)

  await button(page, 'Import save').click()
  await confirm.getByRole('button', { name: 'Replace save' }).click()
  await expect(confirm).toHaveCount(0)
  await expect(page.getByRole('status')).toHaveText('Imported to this device.')
  // The best run is the same one, so its ghost stays too.
  expect(await stored(page, 'nightline90')).toEqual({ ...progress(2), quality: 1, volume: 0.2, best: DEVICE.best })
  expect((await getSave(page, 'nightline-90'))!.payload).toEqual(progress(1))
})

test('a game asks about an imported save that differs from the cloud, and not once it is uploaded', async ({ page }) => {
  await signIn(page, newName())
  await putSave(page, 'cyberworlds', { zenith: { awakened: true } }, undefined, 1)
  await open(page, 'cyberworlds')
  await button(page, 'Restore from cloud').click()
  await expect(page.getByRole('status')).toHaveText('Restored to this device.')
  expect(await play(page, 'cyberworlds', 'cyberworlds.journey')).toBe('synced')

  const imported = { zenith: { awakened: false } }
  await choose(page, imported)
  await button(page, 'Import save').click()
  await button(page, 'Replace save').click()
  await expect(page.getByRole('status')).toHaveText('Imported to this device.')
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
  await expect(page.getByRole('status')).toHaveText('Imported to this device.')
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
  await expect(page.getByRole('status')).toHaveText('Uploaded to the cloud.')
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
    'nightline-90': { source: 'cloud', save: progress(1) },
    cyberworlds: { source: 'cloud', save: { zenith: { awakened: true } } },
    fuhdev: { source: 'device', save: { 'fuhdev.ride.v1': { route: 4 } } },
  })
  await expect(page.getByRole('status')).toHaveText('Exported NIGHTLINE 90 (cloud), Cyberworlds (cloud), Fuh You Dev Tycoon (device).')
  await expectNoSidewaysScroll(page)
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

test('importing works from the keyboard, and Escape backs out one step at a time', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a keyboard')
  // Signed in, the preview takes the place of the sync controls.
  await signIn(page, newName())
  await keep(page, 'nightline90', DEVICE)
  await open(page, 'nightline-90')
  const pick = async () => {
    await button(page, 'Import JSON').focus()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')])
    await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(progress(1))) })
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
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toHaveText('Imported to this device.')
  await expect(tab(page, /This device/)).toBeFocused()
  await expect(page).toHaveURL(`${STORE}saves/#nightline-90`)
})
