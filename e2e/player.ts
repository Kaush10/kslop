import { test as base, expect, type Page } from '@playwright/test'
import type { GameId, Json, PlaySummary } from 'kslop/contract'

export { expect }

export const SITE = 'http://localhost:4173'
export const STORE = `${SITE}/kslop/`
export const API = 'http://localhost:8787'

/** No page may make a sound while these run: Web Audio renders to memory and media never starts. */
export const silence = () => {
  const Silent = class extends OfflineAudioContext {
    constructor() {
      super(2, 44100, 44100)
    }
  }
  Object.assign(window, { AudioContext: Silent, webkitAudioContext: Silent })
  HTMLMediaElement.prototype.play = () => Promise.resolve()
}

const allowedConsole = new WeakMap<Page, RegExp[]>()

/** Lets a test that intentionally triggers a browser-logged HTTP status (e.g. 401 or 429) pass console checks. */
export function allowConsole(page: Page, ...patterns: RegExp[]) {
  allowedConsole.set(page, [...(allowedConsole.get(page) ?? []), ...patterns])
}

/** A page that fails its test if anything goes wrong in the console, and a context whose tabs stay silent. */
export const test = base.extend<{ page: Page }>({
  context: async ({ context }, use) => {
    await context.addInitScript(silence)
    await use(context)
  },
  page: async ({ page }, use) => {
    const pageErrors: string[] = []
    const trouble: string[] = []
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') trouble.push(`${message.text()} ${message.location().url}`)
    })
    await use(page)
    const known = [...EXPECTED, ...(allowedConsole.get(page) ?? [])]
    expect(pageErrors).toEqual([])
    expect(trouble.filter((line) => !known.some((pattern) => pattern.test(line)))).toEqual([])
  },
})

/**
 * Browsers report these themselves. A 409 is how the API says two saves differ, and some tests cut the API off. WebKit
 * calls the font unused when a busy machine is slow to draw the page.
 */
const EXPECTED = [
  /status of 409/,
  /status of 503/,
  /ERR_INTERNET_DISCONNECTED/,
  /WebKit encountered an internal error/,
  /preloaded using link preload but not used within a few seconds/,
]

/** Delays matching requests until the test releases them. */
export async function hold(page: Page, url: string | RegExp) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  await page.route(url, async (route) => {
    await gate
    await route.continue()
  })
  return release
}

/** A name nobody else in the run has, so every test gets its own account. */
export const newName = () => `player-${crypto.randomUUID().slice(0, 8)}`

export async function signIn(page: Page, name: string, returnTo = STORE) {
  await page.goto(`${API}/auth/mock/start?as=${name}&return_to=${encodeURIComponent(returnTo)}`)
  await expect(page).toHaveURL(returnTo)
}

/** Talks to the API as the signed-in player, the way a game on another device would. */
export async function putSave(page: Page, game: GameId, payload: Json, etag?: string, schemaVersion = 1) {
  const response = await page.request.put(`${API}/api/saves/${game}`, {
    headers: { Origin: SITE, ...(etag && { 'If-Match': `"${etag}"` }) },
    data: { schemaVersion, payload },
  })
  expect(response.status()).toBe(200)
}

export async function getSave(page: Page, game: GameId) {
  const response = await page.request.get(`${API}/api/saves/${game}`)
  if (response.status() === 204) return null
  expect(response.status()).toBe(200)
  return (await response.json()) as { payload: Json; etag: string }
}

export async function postStats(page: Page, game: GameId, summary: PlaySummary) {
  const response = await page.request.post(`${API}/api/stats/${game}`, { headers: { Origin: SITE }, data: { summary } })
  expect(response.status()).toBe(200)
}

/** Leaves entries in this browser's storage, as JSON. */
export const keep = (page: Page, entries: Record<string, unknown>) =>
  page.evaluate(
    (entries) => entries.forEach(([key, text]) => localStorage.setItem(key!, text!)),
    Object.entries(entries).map(([key, value]) => [key, JSON.stringify(value)]),
  )

/** What the SDK leaves behind once this device and the cloud agree on a save. */
export async function agree(page: Page, game: GameId, key: string, save: Json) {
  await putSave(page, game, save)
  const { user } = await (await page.request.get(`${API}/auth/session`)).json()
  const { etag } = (await getSave(page, game))!
  await keep(page, { [key]: save, [`kslop.sync.${key}`]: { userId: user.id, etag, sent: null, deferred: null, savedAt: null, schemaVersion: 1 } })
  return etag
}

/** Nothing sticks out of the side of the screen. */
export async function expectNoSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
}

/** Adds up every shift the player did not cause. Chromium alone reports them, so elsewhere this is 0. */
export const watchShifts = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { shifted: number }
    w.shifted = 0
    if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!entry.hadRecentInput) w.shifted += entry.value
      }
    }).observe({ type: 'layout-shift', buffered: true })
  })
export const shifted = (page: Page) => page.evaluate(() => (window as unknown as { shifted: number }).shifted)
