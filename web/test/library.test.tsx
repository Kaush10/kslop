// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Account } from '../src/account'
import { GAMES_BY_ID } from '../src/catalog'
import { Home } from '../src/Home'
import { allStandings } from '../src/standing'

const HOUR = 3_600_000
const user = { id: 'u1', name: 'Ada', email: 'ada@example.com', avatarUrl: null }
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.resetModules()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  localStorage.clear()
  vi.unstubAllGlobals()
})

it.each([
  [[], undefined],
  [['nightline90'], 'Saves (1 game needs attention)'],
  [['nightline90', 'cyberworlds.journey'], 'Saves (2 games need attention)'],
])('marks the Saves tab for saves only on this device: %j', async (keys, label) => {
  // Signed in, a save with no copy in the cloud needs attention.
  for (const key of keys) localStorage.setItem(key, '{}')
  vi.stubGlobal('fetch', async () => Response.json({ authenticated: true, user, games: [] }))
  const { App } = await import('../src/App')
  await act(async () => root.render(<App />))
  await act(() => vi.dynamicImportSettled())
  expect(document.querySelector('.me')!.textContent).toBe('AAda')
  const tab = document.querySelector('.topbar nav a[href$="/saves/"]')!
  expect(tab.getAttribute('aria-label') ?? undefined).toBe(label)
  expect(tab.textContent).toBe('Saves')
  expect(tab.querySelectorAll('.light[data-light=warn]').length).toBe(label ? 1 : 0)
})

it.each([
  ['nightline-90', ['In cloud yesterday', '12 of 48 stars', 'Played 3 hours ago'], '0.25 1'],
  ['fuhdev', ['No save yet'], undefined],
  ['cyberworlds', ['Rebuilding in UE5'], undefined],
] as const)('says where %s stands in the spotlight', async (id, readout, bar) => {
  const played = (gameId: 'nightline-90' | 'cyberworlds') => ({
    gameId,
    save: { schemaVersion: 1, updatedAt: Date.now() - 24 * HOUR, etag: gameId, bytes: 10, progress: { label: '12 of 48 stars', progress: 0.25 } },
    stats: { lastPlayedAt: Date.now() - 3 * HOUR, sessions: 4, summary: null },
  })
  const account: Account = { status: 'signed-in', user, games: { 'nightline-90': played('nightline-90'), cyberworlds: played('cyberworlds') } }
  await act(async () => root.render(<Home game={GAMES_BY_ID[id]} onSelect={() => {}} standings={allStandings(account)} />))
  const shown = document.querySelector('.readout')!
  expect([...shown.children].map(({ textContent }) => textContent)).toEqual(readout)
  expect(shown.querySelector<HTMLElement>('.progress span')?.style.scale).toBe(bar)
})
