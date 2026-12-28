import { noteKey } from 'kslop/storage'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { currentUser, getAccount, refresh } from '../src/account'
import { readBundle } from '../src/BundlePanel'
import { GAMES } from '../src/catalog'
import { deleteAccount, deleteSave, fetchSave, putSave, signOut } from '../src/cloud'
import { MAX_FILE_BYTES, readSave } from '../src/export'
import { against } from '../src/import-ui'
import { navigate, parse, paths } from '../src/router'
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

it('can reimport a Nightline ghost even when indentation alone takes it over the file limit', async () => {
  const night = GAMES.find(({ id }) => id === 'nightline-90')!
  const text = JSON.stringify({ best: { score: 12, replay: Array(86000).fill([0, 1, 2]) } })
  files.set('nightline90', text)
  const exported = await readSave(night, standing(night, guest), 'device')
  const backup = await readBackup(night, new File([exported], 'nightline.json'))
  expect(typeof backup !== 'string' && backup.text === text).toBe(true)
})

it('still caps a single JSON file before compacting its whitespace', async () => {
  const padded = new File([' '.repeat(MAX_FILE_BYTES), JSON.stringify(journey)], 'save.json')
  expect(await readBackup(game, padded)).toMatch(/file is too large/)
})

it('can pick one game from a bundle larger than the limit for a single file', async () => {
  const ghost = { best: { score: 12, replay: 'x'.repeat(MAX_FILE_BYTES - 100) } }
  const saves = { 'nightline-90': { source: 'device', save: ghost }, cyberworlds: { source: 'cloud', save: journey } }
  const file = new File([JSON.stringify({ saves })], 'saves.json')
  expect(file.size).toBeGreaterThan(MAX_FILE_BYTES)
  expect(await readBackup(game, file)).toMatchObject({ save: journey, bundled: true })
})

it('rejects a replay field used to bypass the limit outside the Nightline ghost', async () => {
  const save = { zenith: { awakened: true, replay: 'x'.repeat(256 * 1024) } }
  expect(await readBackup(game, new File([JSON.stringify(save)], 'save.json'))).toMatch(/too large/)
})

it('calls a save in a file newer or older only when a time in the file proves it', async () => {
  const night = GAMES.find(({ id }) => id === 'nightline-90')!
  const best = { score: 900 }
  const [here, elsewhere] = [{ credits: 10 }, { credits: 20 }]
  files.set('nightline90', JSON.stringify({ volume: 1, best: { ...best, replay: [1] }, career: here }))
  const stands = async (career: object, savedAt: unknown, exportedAt?: number) => {
    const content = { ...(exportedAt && { exportedAt: new Date(exportedAt).toISOString() }), saves: { 'nightline-90': { source: 'cloud', savedAt, save: { best, career } } } }
    const bundle = await readBundle(new File([JSON.stringify(content)], 'saves.json'))
    if (typeof bundle === 'string') throw new Error(bundle)
    const read = bundle.entries[0]!.read as Backup
    return against(read, standing(night, guest).device!).status
  }
  // Nothing here says when this device saved.
  expect(await stands(elsewhere, 3000)).toBe('Differs from this device')

  files.set(noteKey('nightline90'), JSON.stringify({ userId: null, etag: null, sent: null, deferred: null, savedAt: 2000, schemaVersion: 2 }))
  expect(await stands(elsewhere, 3000)).toBe('Newer than this device')
  expect(await stands(elsewhere, 1000)).toBe('Older than this device')
  // Settings and the ghost never sync, so they do not count.
  expect(await stands(here, 1000)).toBe('Same progress as here')

  // A file from before saves had a time. One made earlier than the save here cannot have a newer one, and a later one can have either.
  expect(await stands(elsewhere, undefined, 1000)).toBe('Older than this device')
  expect(await stands(elsewhere, undefined, 3000)).toBe('Differs from this device')
  for (const savedAt of [null, '3000', -1, 3000.5, 8.64e15 + 1]) expect(await stands(elsewhere, savedAt)).toBe('Differs from this device')
})

it('ignores damaged save times in the device note without losing its owner', () => {
  files.set('cyberworlds.journey', JSON.stringify(journey))
  for (const savedAt of [-1, 2000.5, 8.64e15 + 1]) {
    files.set(noteKey('cyberworlds.journey'), JSON.stringify({ userId: user.id, savedAt }))
    expect(standing(game, guest).device).toMatchObject({ owner: user.id, savedAt: null })
  }
})

it('rejects malformed export dates through either file picker', async () => {
  const saves = { cyberworlds: { source: 'device', save: journey } }
  for (const exportedAt of ['2026', '2026-02-30T00:00:00.000Z', null]) {
    const file = new File([JSON.stringify({ exportedAt, saves })], 'bundle.json')
    expect(await readBundle(file)).toMatch(/not a file from Export all saves/)
    expect(await readBackup(game, file)).toMatch(/not a file from Export all saves/)
  }
})

it('shows a file entry that is not a save beside the ones that are', async () => {
  const bundle = await readBundle(new File([JSON.stringify({ saves: { cyberworlds: { source: 'device', save: journey }, fuhdev: null } })], 'saves.json'))
  expect(bundle).toMatchObject({ entries: [{ read: { save: journey } }, { read: 'This is not a Fuh You Dev Tycoon save.' }] })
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

it('drops a comparison when an import replaces only the sync note', async () => {
  const key = noteKey('cyberworlds.journey')
  files.set('cyberworlds.journey', JSON.stringify(journey))
  files.set(key, JSON.stringify({ userId: user.id, etag: 'a'.repeat(43), schemaVersion: 1 }))
  const save = { ...cloud, etag: 'a'.repeat(43) }
  send.mockResolvedValueOnce(Response.json({ authenticated: true, user, games: [{ gameId: game.id, save, stats: null }] }))
  await refresh()
  expect(standing(game, getAccount()).sync).toBe('Local newer')
  files.set(key, JSON.stringify({ userId: user.id, etag: null, schemaVersion: 1 }))
  expect(standing(game, getAccount()).copies).toBeUndefined()
})

it('does not relabel a newer schema when an upload of the same payload finishes late', async () => {
  send.mockImplementation(async () => session())
  await refresh()
  const key = noteKey('cyberworlds.journey')
  files.set('cyberworlds.journey', JSON.stringify(journey))
  files.set(key, JSON.stringify({ userId: user.id, schemaVersion: 1 }))
  const shown = standing(game, guest)
  const newer = JSON.stringify({ userId: user.id, schemaVersion: 2 })
  send.mockImplementationOnce(async () => {
    files.set(key, newer)
    return Response.json(cloud)
  })
  await uploadDevice(game, user, uploadBody(game, shown.device!)!, shown)
  expect(files.get(key)).toBe(newer)
})

it('treats a deleted cloud copy as a change and drops the cached inspection', async () => {
  send.mockImplementation(async () => session())
  await refresh()
  send.mockResolvedValueOnce(Response.json(cloud))
  await fetchSave(game.id, cloud.etag)
  send.mockResolvedValueOnce(new Response(null, { status: 204 }))
  expect(await restoreCloud(game, user, { ...standing(game, guest), cloud })).toBe(false)
  expect(files.size).toBe(0)
  send.mockResolvedValueOnce(new Response(null, { status: 204 }))
  await expect(fetchSave(game.id, cloud.etag)).rejects.toThrow('Save changed')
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

it.each(['logout', 'account deletion', 'account switch', 'save deletion', 'replacement'] as const)(
  'discards shared reads across %s, even if the same player requests the same version again',
  async (change) => {
    send.mockImplementation(async () => session())
    await refresh()
    const { etag } = cloud
    send.mockClear()
    let finish!: (response: Response) => void
    send.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const first = fetchSave(game.id, etag)
    const second = fetchSave(game.id, etag)
    expect(send).toHaveBeenCalledTimes(1)

    if (change === 'logout') await signOut(user.id)
    if (change === 'account deletion') await deleteAccount(user.id)
    if (change === 'account switch') {
      send.mockResolvedValueOnce(session({ ...user, id: 'second' }))
      await refresh()
    }
    if (change === 'save deletion') await deleteSave(game.id, user.id, etag)
    if (change === 'replacement') {
      send.mockResolvedValueOnce(Response.json(cloud))
      await putSave(game.id, user.id, JSON.stringify(journey), etag)
    }
    await refresh()
    send.mockResolvedValueOnce(Response.json({ ...cloud, etag, updatedAt: 20 }))
    const fresh = fetchSave(game.id, etag)
    finish(Response.json({ ...cloud, etag }))
    const results = await Promise.allSettled([first, second, fresh])
    expect(results).toMatchObject([{ status: 'rejected' }, { status: 'rejected' }, { status: 'fulfilled', value: { updatedAt: 20 } }])
  },
)

it('drops a cached copy after a write and rejects a response for another version', async () => {
  send.mockImplementation(async () => session())
  await refresh()
  send.mockResolvedValueOnce(Response.json(cloud))
  await fetchSave(game.id, cloud.etag)
  const newer = { ...cloud, etag: 'newer' }
  send.mockResolvedValueOnce(Response.json(newer)).mockResolvedValueOnce(Response.json(newer))
  await putSave(game.id, user.id, JSON.stringify(journey), cloud.etag)
  await expect(fetchSave(game.id, cloud.etag)).rejects.toThrow('Save changed')
})

it('keeps restore independent of inspection but invalidates an older inspection when restore sees a new copy', async () => {
  send.mockResolvedValueOnce(session())
  await refresh()
  send.mockResolvedValueOnce(Response.json(cloud)).mockResolvedValueOnce(Response.json(cloud))
  await Promise.all([fetchSave(game.id), fetchSave(game.id, cloud.etag)])

  const newer = { ...cloud, etag: 'newer' }
  send.mockResolvedValueOnce(Response.json(newer)).mockResolvedValueOnce(Response.json(newer))
  await expect(fetchSave(game.id)).resolves.toEqual(newer)
  await expect(fetchSave(game.id, cloud.etag)).rejects.toThrow('Save changed')
})

it('rejects an older read when a refresh lists a new version', async () => {
  const listed = (etag: string) => Response.json({ authenticated: true, user, games: [{ gameId: game.id, save: { ...cloud, etag } }] })
  send.mockResolvedValueOnce(listed('older'))
  await refresh()
  let finish!: (response: Response) => void
  send.mockReturnValueOnce(new Promise((resolve) => { finish = resolve })).mockResolvedValueOnce(listed('newer'))
  const pending = fetchSave(game.id, 'older')
  await refresh()
  finish(Response.json({ ...cloud, etag: 'older' }))
  await expect(pending).rejects.toThrow('Save changed')
})

it('ignores inherited names in game links and save fragments', () => {
  expect(parse(new URL(paths.home + 'games/constructor/', location.href))).toEqual({ view: 'home' })
  expect(parse(new URL(paths.saves + '#__proto__', location.href))).toEqual({ view: 'saves', game: undefined })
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
