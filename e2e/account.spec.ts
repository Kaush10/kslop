import { globSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { allowConsole, API, expect, expectNoSidewaysScroll, getSave, newName, postStats, putSave, signIn, SITE, STORE, test } from './player'

// Read the local Worker's database directly, including rows a signed-out browser can no longer see.
function rows(id: string) {
  const [file] = globSync('worker/.wrangler/e2e/**/miniflare-D1DatabaseObject/[a-f0-9]*.sqlite')
  const db = new DatabaseSync(file!, { readOnly: true })
  try {
    return db.prepare(`SELECT
      (SELECT COUNT(*) FROM users WHERE id = ?) AS users,
      (SELECT COUNT(*) FROM sessions WHERE user_id = ?) AS sessions,
      (SELECT COUNT(*) FROM game_saves WHERE user_id = ?) AS saves,
      (SELECT COUNT(*) FROM play_stats WHERE user_id = ?) AS stats,
      (SELECT COUNT(*) FROM rate_limits WHERE bucket = ?) AS limits`).get(id, id, id, id, `writes:${id}`)
  } finally {
    db.close()
  }
}

test('a slot deletion keeps the account, permanent deletion removes all cloud data and sessions', async ({ page, context, request }) => {
  const name = newName()
  await signIn(page, name)
  const { user } = await (await page.request.get(`${API}/auth/session`)).json()
  const otherSession = await request.get(`${API}/auth/mock/start?as=${name}`, { maxRedirects: 0 })
  expect(otherSession.status()).toBe(302)
  const records = { best: { 1: 41 }, scores: { 2: 0 } }
  const device = JSON.stringify({ mute: true, scores: records.scores, best: records.best, trials: {} })
  await page.evaluate((text) => localStorage.setItem('night-shift.set.3', text), device)
  await putSave(page, 'wirt-dash', records, undefined, 3)
  await putSave(page, 'fuhdev', { 'fuhdev.ride.v1': { route: 2 } }, undefined, 8)
  await postStats(page, 'wirt-dash', { label: '2 of 10 tracks' })
  await page.goto(`${STORE}saves/#wirt-dash`)
  await expect(page.locator('.slot').filter({ hasText: 'Wirt Dash' })).toContainText('Synced')
  await page.getByRole('button', { name: 'Delete cloud save' }).click()
  const slot = page.getByRole('dialog', { name: /Delete the Wirt Dash save from the cloud/ })
  await expect(slot).toContainText('The copy on this device stays')
  await slot.getByRole('button', { name: 'Delete save' }).click()
  await expect(slot).toBeHidden()
  expect(await getSave(page, 'wirt-dash')).toBeNull()
  expect(rows(user.id)).toEqual({ users: 1, sessions: 2, saves: 1, stats: 1, limits: 1 })

  const remove = page.getByRole('button', { name: 'Delete account', exact: true })
  await remove.click()
  const dialog = page.getByRole('dialog', { name: 'Permanent account deletion' })
  await expect(dialog).toContainText(user.email)
  await expect(dialog).toContainText('Local saves and play history stay in this browser')
  await expectNoSidewaysScroll(page)
  await dialog.getByRole('button', { name: 'Keep account' }).click()
  expect((await request.get(`${API}/api/saves`)).status()).toBe(200)

  await remove.click()
  const deleted = page.waitForResponse(`${API}/api/account`)
  await dialog.getByRole('button', { name: 'Permanently delete account' }).click()
  expect((await deleted).status()).toBe(204)
  await expect(page.getByRole('heading', { name: 'Playing as a guest' })).toBeVisible()
  expect(rows(user.id)).toEqual({ users: 0, sessions: 0, saves: 0, stats: 0, limits: 0 })
  expect((await context.cookies(API)).some(({ name }) => name === 'kslop_session')).toBe(false)
  expect((await page.request.get(`${API}/api/saves`)).status()).toBe(401)
  expect((await request.get(`${API}/api/saves`)).status()).toBe(401)
  expect(await page.evaluate(() => localStorage.getItem('night-shift.set.3'))).toBe(device)
  await signIn(page, name)
  expect((await (await page.request.get(`${API}/auth/session`)).json()).user.id).not.toBe(user.id)
})

test('a confirmation from a stale tab cannot delete the next account', async ({ page }) => {
  allowConsole(page, /status of 401/)
  await signIn(page, newName(), `${STORE}saves/`)
  await page.getByRole('button', { name: 'Delete account' }).click()
  await page.request.get(`${API}/auth/mock/start?as=${newName()}`, { maxRedirects: 0 })
  const result = page.waitForResponse(`${API}/api/account`)
  await page.getByRole('button', { name: 'Permanently delete account' }).click()
  expect((await result).status()).toBe(401)
  await expect(page.getByRole('alert')).toContainText('Could not confirm deletion')
  expect((await page.request.get(`${API}/api/saves`, { headers: { Origin: SITE } })).status()).toBe(200)
})
