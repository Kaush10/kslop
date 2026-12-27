import { noteKey } from 'kslop/storage'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { currentUser, refresh } from '../src/account'
import { readBundle } from '../src/BundlePanel'
import { GAMES } from '../src/catalog'
import { fetchSave, signOut } from '../src/cloud'
import { navigate, paths } from '../src/router'
import { allStandings, standing } from '../src/standing'
import { type Backup, importBackups, readBackup, restoreCloud, uploadBody, uploadDevice } from '../src/sync'

vi.hoisted(() => {
  vi.stubGlobal('location', new URL('https://example.test/kslop/'))
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('addEventListener', () => {})
})

const user = { id: 'first', name: 'First', email: 'first@example.test', avatarUrl: null }
const guest = { status: 'guest', user: null, games: {} } as const
const game = GAMES.find(({ id }) => id === 'cyberworlds')!
const journey = { zenith: { awakened: true } }
const cloud = { etag: 'shown', updatedAt: 10, bytes: 30, schemaVersion: 1, payload: journey }
const files = new Map<string, string>()
const send = vi.fn<typeof fetch>()
const session = (player = user) => Response.json({ authenticated: true, user: player, games: [] })

beforeEach(async () => {
  files.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => files.get(key) ?? null,
    setItem: (key: string, value: string) => files.set(key, value),
    removeItem: (key: string) => files.delete(key),
  })
  vi.stubGlobal('fetch', send.mockReset().mockImplementation(async () => Response.json({ authenticated: false })))
  await refresh()
})

afterEach(() => vi.restoreAllMocks())

it('undoes only completed writes when the selected rides and ownership note do not all fit', async () => {
  files.set('cyberworlds.journey', '{"forge":{"act":1}}')
  files.set('fuhdev.ride.v1.2', '{"route":4}')
  files.set('fuhdev.slot', '1')
  const key = noteKey('fuhdev.ride.v1')
  files.set(key, '{"userId":"previous","schemaVersion":8}')
  const before = new Map(files)
  const saves = {
    cyberworlds: { source: 'device', save: journey },
    fuhdev: { source: 'cloud', save: { 'fuhdev.ride.v1': { route: 2 } } },
    'wirt-dash': { source: 'device', save: { scores: { 1: 0 } } },
  }
  const bundle = await readBundle(new File([JSON.stringify({ saves })], 'bundle.json'))
  if (typeof bundle === 'string') throw new Error(bundle)
  const chosen = bundle.entries.filter(({ game }) => game.id !== 'wirt-dash').map(({ read }) => read as Backup)
  const shown = allStandings(guest)
  const write = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
    if (name === key) throw new DOMException('full', 'QuotaExceededError')
    files.set(name, value)
  })
  await expect(importBackups(chosen, null, shown)).rejects.toThrow('full')
  expect(files).toEqual(before)
  write.mockRestore()
  expect(await importBackups(chosen, null, shown)).toBe(true)
  expect(files.has('night-shift.set.3')).toBe(false)
  expect(files.has('fuhdev.ride.v1.2')).toBe(false)
  expect(JSON.parse(files.get(key)!)).toMatchObject({ userId: 'previous', etag: null })
})

it('rejects a replay field used to bypass the limit outside the Nightline ghost', async () => {
  const save = { zenith: { awakened: true, replay: 'x'.repeat(256 * 1024) } }
  expect(await readBackup(game, new File([JSON.stringify(save)], 'save.json'))).toMatch(/too large/)
})

it('stops both an import and an upload when only the owner changed', async () => {
  send.mockImplementation(async () => session())
  await refresh()
  files.set('cyberworlds.journey', JSON.stringify(journey))
  const shown = allStandings(guest)
  const device = shown.cyberworlds.device!
  files.set(noteKey('cyberworlds.journey'), '{"userId":"second","schemaVersion":1}')
  expect(await uploadDevice(game, user, uploadBody(game, device)!, shown.cyberworlds)).toBe(false)
  expect(await importBackups([{ game, save: { forge: { act: 2 } }, bytes: 20, progress: null }], user, shown)).toBe(false)
  expect(send.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  expect(files.get('cyberworlds.journey')).toBe(device.text)
})

it('rechecks a cached save before restore and discards a reply after leaving the inspector', async () => {
  send.mockImplementation(async () => session())
  await refresh()
  const shown = { ...standing(game, guest), cloud }
  send.mockResolvedValueOnce(Response.json(cloud))
  await fetchSave(game.id, cloud.etag)
  send.mockResolvedValueOnce(Response.json({ ...cloud, etag: 'newer' }))
  expect(await restoreCloud(game, user, shown)).toBe(false)
  const route = new AbortController()
  send.mockResolvedValueOnce(Response.json(cloud))
  const pending = restoreCloud(game, user, shown, route.signal)
  route.abort()
  expect(await pending).toBe(false)
  expect(files.size).toBe(0)
})

it('ignores a late logout and cloud read after another player signs in', async () => {
  send.mockResolvedValueOnce(session())
  await refresh()
  let finish!: (response: Response) => void
  const delayed = new Promise<Response>((resolve) => { finish = resolve })
  const second = { ...user, id: 'second' }
  send.mockReturnValueOnce(delayed).mockReturnValueOnce(delayed).mockResolvedValueOnce(session(second))
  const pending = restoreCloud(game, user, { ...standing(game, guest), cloud })
  const logout = signOut(user.id)
  await refresh()
  finish(Response.json(cloud))
  await expect(pending).rejects.toThrow('Save changed')
  await logout
  expect(currentUser(second)).toBe(true)
  expect(files.size).toBe(0)
})

it('cancels a queued view transition when the player stays on the current page', () => {
  const pushState = vi.fn()
  vi.stubGlobal('history', { pushState })
  const startViewTransition = vi.fn((_apply: () => void) => ({ ready: Promise.resolve() }))
  vi.stubGlobal('document', { startViewTransition })
  navigate(paths.home)
  navigate(location.pathname)
  startViewTransition.mock.calls[0]![0]()
  expect(pushState).not.toHaveBeenCalled()
})
