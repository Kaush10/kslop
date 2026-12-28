// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Diff } from '../src/Diff'
import { allStandings, type Standing } from '../src/standing'

const guest = { status: 'guest', user: null, games: {} } as const
const standings = allStandings(guest)
let root: Root
let coarse: boolean

beforeEach(() => {
  coarse = false
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' && coarse }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  // Each test is a new visit, on which nobody has chosen a device yet.
  vi.resetModules()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  localStorage.clear()
  delete (navigator as Partial<Navigator>).getGamepads
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('[aria-pressed]')]
const pressed = () => buttons().filter(({ ariaPressed }) => ariaPressed === 'true').map(({ textContent }) => textContent)
const press = (name: string) => act(async () => buttons().find(({ textContent }) => textContent === name)!.click())
const withPads = (getGamepads: () => unknown[]) => Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: getGamepads })

async function open(at = 0, standing?: Standing) {
  const [{ GameView }, { GAMES }] = await Promise.all([import('../src/GameView'), import('../src/catalog')])
  const game = GAMES[at]!
  await act(async () => root.render(<GameView key={game.id} game={game} standings={standing ? { ...standings, [game.id]: standing } : standings} />))
}

it.each([
  ['Touch', 'a finger, even with a controller connected', true, () => [{ connected: true }]],
  ['Gamepad', 'a controller', false, () => [null, { connected: true }]],
  ['Keyboard', 'a controller that has gone', false, () => [null, { connected: false }]],
  ['Keyboard', 'controllers that are blocked', false, () => { throw new DOMException('Blocked', 'SecurityError') }],
])('starts the controls on %s for %s', async (device, _, touch, getGamepads) => {
  coarse = touch
  withPads(getGamepads)
  await open()
  expect(pressed()).toEqual([device])
})

it('starts the controls on Keyboard in a browser with no controller support, and keeps what the player picks', async () => {
  await open()
  expect(pressed()).toEqual(['Keyboard'])
  await press('Gamepad')
  expect(pressed()).toEqual(['Gamepad'])
  await open(2)
  expect(pressed()).toEqual(['Gamepad'])
})

const plug = (connected: boolean) => act(async () => {
  withPads(() => [{ connected }])
  dispatchEvent(new Event(connected ? 'gamepadconnected' : 'gamepaddisconnected'))
})

it.each([
  ['follows a controller in and out', false, undefined, ['Gamepad', 'Keyboard']],
  ['stays on what the player pressed', false, 'Touch', ['Touch', 'Touch']],
  ['stays on Touch for a finger', true, undefined, ['Touch', 'Touch']],
])('%s while the page is open', async (_, touch, choice, seen) => {
  coarse = touch
  await open()
  if (choice) await press(choice)
  await plug(true)
  const shown = pressed()
  await plug(false)
  expect([...shown, ...pressed()]).toEqual(seen)
})

it('stops listening for controllers when the page closes', async () => {
  const listening = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([type]) => String(type).startsWith('gamepad'))
  const added = vi.spyOn(globalThis, 'addEventListener')
  const removed = vi.spyOn(globalThis, 'removeEventListener')
  await open()
  expect(listening(added).map(([type]) => type)).toEqual(['gamepadconnected', 'gamepaddisconnected'])
  await act(async () => root.render(null))
  expect(listening(removed)).toEqual(listening(added))
})

it('still detects a controller when media queries are unavailable', async () => {
  vi.stubGlobal('matchMedia', undefined)
  withPads(() => [{ connected: true }])
  await open()
  expect(pressed()).toEqual(['Gamepad'])
})

it('leads from each game to the ones either side of it, round both ends', async () => {
  const beside: (string | null)[][] = []
  for (const at of [0, 1, 2, 3]) {
    await open(at)
    beside.push([...document.querySelectorAll('nav a')].map((link) => link.getAttribute('href')))
  }
  expect(beside).toEqual([
    ['/games/wirt-dash/', '/games/cyberworlds/'],
    ['/games/nightline-90/', '/games/fuhdev/'],
    ['/games/cyberworlds/', '/games/wirt-dash/'],
    ['/games/fuhdev/', '/games/nightline-90/'],
  ])
})

it('keeps the screenshot counter in tabular figures', async () => {
  await open()
  expect(getComputedStyle(document.querySelector('.caption small')!).fontVariantNumeric).toBe('tabular-nums')
})

it('keeps the minimum target size for the screenshot numbers on phones', async () => {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync((await import('../src/lightbox.css?inline')).default)
  const rules = [...sheet.cssRules].flatMap((rule) => rule instanceof CSSMediaRule ? [...rule.cssRules] : [])
  const numbers = rules.find((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && rule.selectorText === '.lightbox .pips button')
  expect(parseFloat(numbers!.style.minWidth)).toBeGreaterThanOrEqual(24)
})

it.each(['pointermove', 'pointercancel', 'pointerout'])('ignores a click back at the start of a drag after %s', async (type) => {
  await open()
  const trigger = document.querySelector('.enlarge')!
  const send = (event: string, x: number) => trigger.dispatchEvent(new PointerEvent(event, {
    bubbles: true, pointerId: 1, isPrimary: true, pointerType: 'mouse', clientX: x, buttons: 1, detail: 1,
  }))
  act(() => {
    send('pointerdown', 80)
    send(type, 140)
    send('click', 80)
  })
  expect(document.activeElement).not.toBe(trigger)
})

describe('Export save', () => {
  const downloads: string[] = []
  const { createObjectURL, revokeObjectURL } = URL
  beforeEach(() => {
    downloads.length = 0
    URL.createObjectURL = () => 'blob:save'
    URL.revokeObjectURL = () => {}
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download)
    })
  })
  afterEach(() => {
    Object.assign(URL, { createObjectURL, revokeObjectURL })
  })
  const exportSave = () => act(async () => [...document.querySelectorAll('button')].find(({ textContent }) => textContent === 'Export save')!.click())
  const status = () => document.querySelector('.keys [role=status]')!.textContent

  it('says which save it exported', async () => {
    localStorage.setItem('nightline90', '{"career":{"stars":{"1":3}}}')
    await open(0, allStandings(guest)['nightline-90'])
    expect(status()).toBe('')
    await exportSave()
    expect(downloads).toEqual(['nightline-90-device-save.json'])
    expect(status()).toBe('Exported NIGHTLINE\u00a090 (device).')
  })

  async function openCloud(read: () => Promise<Response>) {
    const save = { schemaVersion: 2, updatedAt: Date.now(), etag: 'abc', bytes: 20 }
    const session = { authenticated: true, user: { id: 'u1', name: 'Ada', email: 'ada@example.com', avatarUrl: null }, games: [{ gameId: 'nightline-90', save, stats: null }] }
    vi.stubGlobal('fetch', async (url: string) => url.endsWith('/auth/session?include=saves') ? Response.json(session) : read())
    const [{ refresh, getAccount }, fresh] = await Promise.all([import('../src/account'), import('../src/standing')])
    await refresh()
    await open(0, fresh.allStandings(getAccount())['nightline-90'])
  }

  it('says so when the cloud save cannot be fetched, and downloads nothing', async () => {
    await openCloud(async () => { throw new TypeError('Failed to fetch') })
    await exportSave()
    expect(downloads).toEqual([])
    expect(status()).toBe('Could not export. Check your connection.')
  })

  it('keeps the export error when the session check also goes offline', async () => {
    await openCloud(async () => { throw new TypeError('Offline') })
    vi.stubGlobal('fetch', async () => { throw new TypeError('Offline') })
    await exportSave()
    const { getAccount } = await import('../src/account')
    expect(getAccount().status).toBe('offline')
    await open(0, allStandings(getAccount())['nightline-90'])
    expect(status()).toBe('Could not export. Check your connection.')
  })

  it('downloads one bundle for overlapping presses of Export all saves', async () => {
    let release!: (response: Response) => void
    await openCloud(() => new Promise((resolve) => { release = resolve }))
    const { Saves } = await import('../src/Saves')
    const { getAccount } = await import('../src/account')
    const account = getAccount()
    await act(async () => root.render(<Saves route={{ view: 'saves', game: undefined }} account={account} standings={allStandings(account)} />))
    const button = document.querySelector<HTMLButtonElement>('[data-resume=export-all]')!
    act(() => {
      button.click()
      button.click()
    })
    await act(async () => release(Response.json({ etag: 'abc', payload: { career: {} } })))
    expect(downloads).toHaveLength(1)
  })

  it('downloads a pending save once and lets a later press export again', async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    await openCloud(async () => {
      await held
      return Response.json({ etag: 'abc', payload: { career: {} } })
    })
    await exportSave()
    await exportSave()
    await act(async () => release())
    expect(downloads).toEqual(['nightline-90-cloud-save.json'])
    await exportSave()
    expect(downloads).toHaveLength(2)
  })

  it('drops a late download on leaving the game', async () => {
    let release!: (response: Response) => void
    await openCloud(() => new Promise((resolve) => { release = resolve }))
    await exportSave()
    await open(1)
    await act(async () => release(Response.json({ etag: 'abc', payload: { career: {} } })))
    expect(downloads).toEqual([])
    expect(status()).toBe('')
  })

  it('clears the receipt when the exported copy changes', async () => {
    localStorage.setItem('nightline90', '{"career":{}}')
    await open(0, allStandings(guest)['nightline-90'])
    await exportSave()
    localStorage.removeItem('nightline90')
    await open()
    expect(status()).toBe('')
  })
})

const rows = () => [...document.querySelectorAll('tbody tr')].map((row) => [...row.children].map(({ textContent }) => textContent))

it('narrows a comparison to one kind of difference and back', async () => {
  await act(async () => root.render(<Diff cloud={{ money: 1, best: null, day: 4 }} device={{ money: 2, best: 9, cars: [] }} />))
  const changed = [['money', '1', '2'], ['best', 'null', '9']]
  const cloud = [['day', '4', 'Not there']]
  const device = [['cars', 'Not there', '[]']]
  expect(buttons().map(({ textContent }) => textContent)).toEqual(['All 4', 'Changed 2', 'Cloud only 1', 'Device only 1'])
  expect(pressed()).toEqual(['All 4'])
  expect(rows()).toEqual([...changed, ...cloud, ...device])
  for (const [name, expected] of [['Changed 2', changed], ['Cloud only 1', cloud], ['Device only 1', device], ['All 4', [...changed, ...cloud, ...device]]] as const) {
    await press(name)
    expect(pressed()).toEqual([name])
    expect(rows()).toEqual(expected)
  }
})

it('offers only the kinds there are, and no choice when there is one', async () => {
  await act(async () => root.render(<Diff cloud={{ a: 1, b: 1 }} device={{ a: 2 }} />))
  expect(buttons().map(({ textContent }) => textContent)).toEqual(['All 2', 'Changed 1', 'Cloud only 1'])
  await act(async () => root.render(<Diff cloud={{ a: 1, b: 1 }} device={{}} />))
  expect(buttons()).toEqual([])
  expect(document.querySelector('p')!.textContent).toBe('2 only in the cloud')
})

it('returns to All and keeps focus in the comparison when a refresh removes a filter', async () => {
  const compare = (cloud: Record<string, number>) =>
    act(async () => root.render(<div className="diff" tabIndex={0}><Diff cloud={cloud} device={{ a: 2, b: 3 }} /></div>))
  await compare({ a: 1, c: 4 })
  buttons().find((button) => button.textContent === 'Cloud only 1')!.focus()
  await press('Cloud only 1')
  await compare({ a: 1 })
  expect(pressed()).toEqual(['All 2'])
  expect(rows()).toEqual([['a', '1', '2'], ['b', 'Not there', '3']])
  expect(document.activeElement).toBe(document.querySelector('.diff'))
  await press('Changed 1')
  await compare({ a: 2 })
  expect(rows()).toEqual([['b', 'Not there', '3']])
  await compare({ a: 1 })
  expect(pressed()).toEqual(['All 2'])
})

it('counts the rows it shows when there are more than fit', async () => {
  await act(async () => root.render(<Diff cloud={[...Array(150).fill(0)]} device={[...Array(100).fill(1), ...Array(50).fill(0), ...Array(300).fill(2)]} />))
  expect(document.querySelector('p')!.textContent).toBe('Showing the first 200 differences.')
  expect(buttons().map(({ textContent }) => textContent)).toEqual(['All 200', 'Changed 100', 'Device only 100'])
})
