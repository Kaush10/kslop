// @vitest-environment jsdom
import { File } from 'node:buffer'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GAMES } from '../src/catalog'
import { Saves } from '../src/Saves'
import { allStandings } from '../src/standing'

vi.hoisted(() => vi.stubGlobal('matchMedia', () => ({ matches: false })))

const guest = { status: 'guest', user: null, games: {} } as const
const scrolled = vi.fn<(to: string | null | undefined) => void>()
let root: Root
const render = (first = GAMES[0]) => act(async () => {
  root.render(<Saves first={first} account={guest} standings={allStandings(guest)} />)
})

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.doMock('../src/Preview', () => ({ Preview: () => null }))
  // jsdom has no layout to scroll.
  Element.prototype.scrollIntoView = function () {
    scrolled(this.closest('li')?.querySelector('strong')?.textContent)
  }
  scrolled.mockClear()
  localStorage.clear()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.doUnmock('../src/Preview')
  vi.unstubAllGlobals()
})

it('keeps saves usable if the optional preview fails and retries it on the next visit', async () => {
  vi.doMock('../src/Preview', () => { throw new Error('chunk unavailable') })
  await render()
  expect(document.querySelector('h1')?.textContent).toBe('Saves')
  await act(async () => root.render(null))
  vi.doMock('../src/Preview', () => ({ Preview: () => <section>Demo loaded</section> }))
  await render()
  await act(() => vi.dynamicImportSettled())
  expect(document.body.textContent).toContain('Demo loaded')
})

it('opens the game named by a new history entry while Saves is already mounted', async () => {
  await render(GAMES[0])
  await render(GAMES[1])
  expect(document.querySelector('[aria-expanded=true] strong')?.textContent).toBe(GAMES[1]!.name)
  // Each arrival scrolls to the save it named, not to the one that was open before.
  expect(scrolled.mock.calls).toEqual([[GAMES[0]!.name], [GAMES[1]!.name]])
})

it.each(['bundle', 'single'])('keeps the next %s selection when an earlier import finishes refreshing', async (kind) => {
  let finish!: (response: Response) => void
  const session = new Promise<Response>((resolve) => { finish = resolve })
  vi.stubGlobal('fetch', () => session)
  await render(GAMES.find(({ id }) => id === 'cyberworlds'))
  const input = document.querySelector<HTMLInputElement>(kind === 'bundle' ? 'header input' : '.inspector input')!
  async function choose(name: string, saves: object = { cyberworlds: { source: 'device', save: { forge: { act: 1 } } } }) {
    const file = new File([JSON.stringify({ saves })], name)
    Object.defineProperty(input, 'files', { configurable: true, value: [file] })
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
      await vi.dynamicImportSettled()
    })
    expect(document.querySelector('.file')?.textContent).toBe(name)
  }
  await choose('first.json')
  await act(async () => document.querySelector<HTMLButtonElement>('.main')!.click())
  expect(localStorage.getItem('cyberworlds.journey')).toBe('{"forge":{"act":1}}')
  if (kind === 'bundle') {
    await choose('rides.json', { fuhdev: { source: 'device', save: { 'fuhdev.ride.v1': { route: 2 } } } })
    await act(async () => document.querySelector<HTMLButtonElement>('.main')!.click())
    expect(localStorage.getItem('fuhdev.ride.v1')).toBe('{"route":2}')
  }
  await choose('second.json')
  await act(async () => finish(Response.json({ authenticated: false })))
  expect(document.querySelector('.file')?.textContent).toBe('second.json')
})
