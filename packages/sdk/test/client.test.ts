import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseJson } from '../src/contract'
import { createFakeApi } from '../src/fake-api'
import { createKslopClient, keyStorage, type KslopClient, type KslopOptions, readLocalPlay } from '../src/kslop'

declare const setImmediate: (run: () => void) => void

type Save = { level: number }
const KEY = 'fuhdev.ride.v1'
const player = { id: 'u1', name: 'Player One', email: 'player@example.test', avatarUrl: null }

let api: ReturnType<typeof createFakeApi>
let clients: KslopClient<Save>[]

beforeEach(() => {
  // jsdom has no popovers. The browser tests cover the real one.
  HTMLElement.prototype.showPopover = () => {}
  vi.useFakeTimers({ now: new Date('2026-12-25T12:00:00Z'), toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
  localStorage.clear()
  api = createFakeApi(player)
  clients = []
})
afterEach(() => {
  for (const client of clients) client.destroy()
  Reflect.deleteProperty(document, 'visibilityState')
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** What a game does on each visit. */
function open(options: Partial<KslopOptions<Save>> = {}) {
  const client = createKslopClient<Save>({
    gameId: 'fuhdev',
    schemaVersion: 1,
    localStorageKey: KEY,
    fetch: (input, init) => api.fetch(input, init),
    describeSave: ({ level }) => ({ label: `Level ${level}`, progress: level / 100 }),
    ...options,
  })
  clients.push(client)
  return client
}

function switchPlayer() {
  api = createFakeApi({ ...player, id: 'u2', name: 'Player Two' })
  api.signedIn = true
}

const onDevice = () => JSON.parse(localStorage.getItem(KEY) ?? 'null')
const inCloud = () => api.saves.get('fuhdev')?.payload
/** Hashing runs on real threads, which no fake clock covers, so it is counted to know when the work is over. */
let hashing = 0
const digest = crypto.subtle.digest.bind(crypto.subtle)
crypto.subtle.digest = async (algorithm, data) => {
  hashing++
  try {
    return await digest(algorithm, data)
  } finally {
    hashing--
  }
}
/** Long enough for the next upload, and for everything it sets off. */
const settle = async () => {
  await vi.advanceTimersByTimeAsync(5000)
  do await new Promise<void>((resolve) => setImmediate(resolve))
  while (hashing > 0)
}
/** Switches to another tab, or back. */
const show = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
}
const dialogs = () => [...document.body.children].filter((node) => node.shadowRoot?.querySelector('[role=dialog]'))

/** A signed-in player whose device and cloud both hold level 5. */
async function synced(options?: Partial<KslopOptions<Save>>) {
  api.signedIn = true
  const client = open(options)
  await client.loadSave()
  client.save({ level: 5 })
  await settle()
  expect(client.state.status).toBe('synced')
  expect(inCloud()).toEqual({ level: 5 })
  return client
}

/** The same, after another device and this one have both moved on. */
async function conflicted(options?: Partial<KslopOptions<Save>>) {
  const client = await synced(options)
  await api.store('fuhdev', { level: 9 })
  client.save({ level: 6 })
  await settle()
  expect(client.state.status).toBe('conflict')
  return client
}

describe('playing as a guest', () => {
  it('saves in the game’s own key and format, at once, and uploads nothing', async () => {
    const client = open()
    expect(await client.loadSave()).toBeNull()
    client.save({ level: 2 })
    expect(localStorage.getItem(KEY)).toBe('{"level":2}')
    await settle()
    expect(client.state).toEqual({ user: null, status: 'guest' })
    expect(api.log).toEqual(['GET /auth/session'])
  })

  it('picks up a save the game made before it had the SDK', async () => {
    localStorage.setItem(KEY, '{"level":31}')
    expect(await open().loadSave()).toEqual({ payload: { level: 31 }, schemaVersion: 1 })
  })

  it('treats a damaged save as no save', async () => {
    localStorage.setItem(KEY, '{"level":')
    expect(await open().loadSave()).toBeNull()
  })

  it('keeps going in memory when the browser refuses storage', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    const client = open({ localStorageKey: 'elsewhere' })
    client.save({ level: 3 })
    vi.restoreAllMocks()
    expect(await client.loadSave()).toMatchObject({ payload: { level: 3 } })
  })
})

describe('offline', () => {
  it('starts from this device, and uploads once the connection is back', async () => {
    localStorage.setItem(KEY, '{"level":4}')
    api.signedIn = true
    api.online = false
    const client = open()
    expect(await client.loadSave()).toMatchObject({ payload: { level: 4 } })
    expect(client.state.status).toBe('offline')
    client.save({ level: 5 })
    expect(onDevice()).toEqual({ level: 5 })
    api.online = true
    dispatchEvent(new Event('online'))
    await settle()
    expect(client.state.status).toBe('synced')
    expect(inCloud()).toEqual({ level: 5 })
  })

  it('gives up on a silent API after 2.5 seconds and lets the game start', async () => {
    localStorage.setItem(KEY, '{"level":4}')
    const client = open({ fetch: () => new Promise(() => {}) })
    const loaded = vi.fn()
    void client.loadSave().then(loaded)
    await vi.advanceTimersByTimeAsync(2499)
    expect(loaded).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(loaded).toHaveBeenCalledWith({ payload: { level: 4 }, schemaVersion: 1 })
  })

  it('aborts a stalled request and lets the queued sync run', async () => {
    api.signedIn = true
    const fetch = vi.fn(api.fetch).mockImplementationOnce(() => new Promise(() => {}))
    const client = open({ fetch })
    const first = client.sync()
    const retry = client.sync()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fetch.mock.calls[0]![1]?.signal?.aborted).toBe(true)
    await Promise.all([first, retry])
    expect(client.state).toEqual({ user: player, status: 'synced' })
  })

  it('releases a stalled read and its deadlines when the game closes', async () => {
    const fetch = vi.fn<typeof window.fetch>(() => new Promise(() => {}))
    const client = open({ fetch })
    const loaded = client.loadSave()
    await vi.advanceTimersByTimeAsync(0)
    client.destroy()
    expect(fetch.mock.calls[0]![1]?.signal?.aborted).toBe(true)
    await loaded
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not hand a listing without its payload to a running game', async () => {
    const onCloudSave = vi.fn()
    const client = await synced({ onCloudSave })
    const { payload, ...listing } = await api.store('fuhdev', { level: 9 })
    const send = api.fetch
    vi.spyOn(api, 'fetch').mockImplementationOnce(send).mockResolvedValueOnce(Response.json(listing))
    await client.sync()
    expect(onCloudSave).not.toHaveBeenCalled()
    expect(client.state.status).toBe('offline')
    await client.sync()
    expect(onDevice()).toEqual(payload)
  })

  it('does not retry a conflict missing the server copy as a create', async () => {
    const client = await synced()
    const send = vi.spyOn(api, 'fetch').mockResolvedValueOnce(Response.json({ error: 'conflict' }, { status: 409 }))
    client.save({ level: 6 })
    await client.sync()
    expect(send).toHaveBeenCalledTimes(1)
    expect(client.state.status).toBe('offline')
    await client.sync()
    expect(inCloud()).toEqual({ level: 6 })
  })

  it('tries again at most every five seconds however often the game saves', async () => {
    const client = await synced()
    api.online = false
    api.log.length = 0
    for (let level = 6; level < 26; level++) {
      client.save({ level })
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(api.log.length).toBeGreaterThanOrEqual(3)
    expect(api.log.length).toBeLessThanOrEqual(4)
    api.online = true
    client.save({ level: 26 })
    await settle()
    expect(inCloud()).toEqual({ level: 26 })
  })
})

describe('signing in', () => {
  it('uploads a guest’s save when the cloud has none', async () => {
    localStorage.setItem(KEY, '{"level":7}')
    api.signedIn = true
    const client = open()
    await client.loadSave()
    expect(client.state).toEqual({ user: player, status: 'synced' })
    expect(inCloud()).toEqual({ level: 7 })
  })

  it('brings the cloud save to a new device', async () => {
    api.signedIn = true
    await api.store('fuhdev', { level: 40 })
    expect(await open().loadSave()).toEqual({ payload: { level: 40 }, schemaVersion: 1 })
    expect(onDevice()).toEqual({ level: 40 })
  })

  it('takes another device’s progress when nothing changed here since the last sync', async () => {
    const first = await synced()
    first.destroy()
    await api.store('fuhdev', { level: 12 })
    expect(await open().loadSave()).toMatchObject({ payload: { level: 12 } })
    expect(dialogs()).toHaveLength(0)
  })

  it('uploads progress made after signing out, once the same player is back', async () => {
    const client = await synced()
    expect(await client.signOut()).toBe(true)
    client.save({ level: 8 })
    await settle()
    expect(inCloud()).toEqual({ level: 5 })
    api.signedIn = true
    const back = open()
    await back.loadSave()
    expect(back.state.status).toBe('synced')
    expect(inCloud()).toEqual({ level: 8 })
  })

  it('asks when a guest’s save and the cloud save have nothing in common', async () => {
    localStorage.setItem(KEY, '{"level":3}')
    api.signedIn = true
    await api.store('fuhdev', { level: 40 })
    const client = open()
    expect(await client.loadSave()).toMatchObject({ payload: { level: 3 } })
    expect(client.state.status).toBe('conflict')
    expect(dialogs()).toHaveLength(1)
    expect([onDevice(), inCloud()]).toEqual([{ level: 3 }, { level: 40 }])
  })

  it.each([null, 40])('keeps the previous account’s save separate when the next account has level %s', async (level) => {
    const first = await synced()
    await first.signOut()
    first.destroy()
    switchPlayer()
    if (level) await api.store('fuhdev', { level })
    const client = open()
    await client.loadSave()
    expect(client.state.status).toBe('conflict')
    expect(dialogs()[0]!.shadowRoot!.textContent).toContain('Player Two')
    client.keepLocal()
    client.save({ level: 6 })
    show('hidden')
    await settle()
    expect(inCloud()).toEqual(level ? { level } : undefined)
    expect(api.stats.size).toBe(0)
    expect(onDevice()).toEqual({ level: 6 })
    await client.resolveConflict('local')
    expect(inCloud()).toEqual({ level: 6 })
    expect(client.state.status).toBe('synced')
  })

  it('requires a choice even if the second account has the last upload and the game combines saves', async () => {
    const first = await synced()
    await first.signOut()
    first.save({ level: 8 })
    first.destroy()
    switchPlayer()
    await api.store('fuhdev', { level: 5 })
    const client = open({ combines: true })
    await client.loadSave()
    expect(client.state.status).toBe('conflict')
    expect([onDevice(), inCloud()]).toEqual([{ level: 8 }, { level: 5 }])
  })
})

describe('signing out', () => {
  it('uploads what is waiting, then leaves the save on this device', async () => {
    const client = await synced()
    client.save({ level: 6 })
    await client.signOut()
    expect(client.state).toEqual({ user: null, status: 'guest' })
    expect(inCloud()).toEqual({ level: 6 })
    expect(onDevice()).toEqual({ level: 6 })
  })

  it('stays signed in when the API cannot be told', async () => {
    const client = await synced()
    api.online = false
    expect(await client.signOut()).toBe(false)
    expect(client.state.user).toEqual(player)
  })

  it('keeps the player signed in when logout is refused', async () => {
    const client = await synced({
      fetch: async (input, init) => String(input).endsWith('/auth/logout') ? new Response(null, { status: 403 }) : api.fetch(input, init),
    })
    expect(await client.signOut()).toBe(false)
    expect(client.state.user).toEqual(player)
  })

  it('does not sign out the player who took over the browser in another tab', async () => {
    const client = await synced()
    switchPlayer()
    expect(await client.signOut()).toBe(false)
    expect(api.signedIn).toBe(true)
  })

  it('goes back to guest when the session ends elsewhere, without losing the save', async () => {
    const client = await synced()
    api.signedIn = false
    client.save({ level: 6 })
    await settle()
    expect(client.state).toEqual({ user: null, status: 'guest' })
    expect(onDevice()).toEqual({ level: 6 })
  })
})

describe('a conflict', () => {
  it('describes both copies and touches neither, however long the player waits', async () => {
    const client = await conflicted()
    expect(client.conflict()).toEqual({
      cloud: { detail: 'Level 9', savedAt: expect.any(Number), bytes: 11 },
      local: { detail: 'Level 6', savedAt: expect.any(Number), bytes: 11 },
    })
    client.save({ level: 7 })
    await settle()
    expect([onDevice(), inCloud()]).toEqual([{ level: 7 }, { level: 9 }])
    expect(client.conflict()!.local.detail).toBe('Level 7')
  })

  it('reopens the choice when the local save changed after the dialog opened', async () => {
    const client = await conflicted({ onCloudSave() {} })
    localStorage.setItem(KEY, '{"level":8}')
    await client.resolveConflict('cloud')
    expect([onDevice(), inCloud()]).toEqual([{ level: 8 }, { level: 9 }])
    expect(dialogs()[0]?.shadowRoot?.textContent).toContain('Level 8')
  })

  it('drops a cloud choice when sign-out queues a session check during the conditional read', async () => {
    const onCloudSave = vi.fn()
    const client = await conflicted({ onCloudSave })
    const send = api.fetch
    vi.spyOn(api, 'fetch').mockImplementationOnce(async (input, init) => {
      const reply = await send(input, init)
      api.signedIn = false
      dispatchEvent(new Event('focus'))
      return reply
    })
    await client.resolveConflict('cloud')
    await settle()
    expect(client.state.status).toBe('guest')
    expect(onCloudSave).not.toHaveBeenCalled()
    expect(onDevice()).toEqual({ level: 6 })
  })

  it('keeps the cloud save and hands it to the game', async () => {
    const onCloudSave = vi.fn()
    const client = await conflicted({ onCloudSave })
    await client.resolveConflict('cloud')
    expect(onCloudSave).toHaveBeenCalledExactlyOnceWith({ payload: { level: 9 }, schemaVersion: 1 })
    expect([onDevice(), inCloud()]).toEqual([{ level: 9 }, { level: 9 }])
    expect(client.state.status).toBe('synced')
    expect(dialogs()).toHaveLength(0)
  })

  it('uploads the local save over the one the player was shown', async () => {
    const client = await conflicted()
    await client.resolveConflict('local')
    expect([onDevice(), inCloud()]).toEqual([{ level: 6 }, { level: 6 }])
    expect(client.state.status).toBe('synced')
  })

  it('asks again when the cloud moved while the player was choosing', async () => {
    const client = await conflicted()
    await api.store('fuhdev', { level: 10 })
    await client.resolveConflict('local')
    expect(client.state.status).toBe('conflict')
    expect(client.conflict()!.cloud?.detail).toBe('Level 10')
    expect(inCloud()).toEqual({ level: 10 })
  })

  it('keeps the choice open when the connection drops during it', async () => {
    const client = await conflicted()
    api.online = false
    await client.resolveConflict('local')
    expect(client.state.status).toBe('offline')
    api.online = true
    await client.sync()
    expect(client.state.status).toBe('conflict')
    expect([onDevice(), inCloud()]).toEqual([{ level: 6 }, { level: 9 }])
  })

  it('stays quiet about a save the player put off, until that save changes', async () => {
    const client = await conflicted()
    client.keepLocal()
    expect(dialogs()).toHaveLength(0)
    client.destroy()

    const again = open()
    await again.loadSave()
    expect(again.state.status).toBe('conflict')
    expect(dialogs()).toHaveLength(0)
    again.openConflict()
    expect(dialogs()).toHaveLength(1)
    again.destroy()

    await api.store('fuhdev', { level: 11 })
    await open().loadSave()
    expect(dialogs()).toHaveLength(1)
  })
})

describe('a client destroyed during a sync', () => {
  it('asks the player nothing', async () => {
    const client = await synced()
    await api.store('fuhdev', { level: 9 })
    client.save({ level: 6 })
    const sync = client.sync()
    client.destroy()
    await sync
    expect(dialogs()).toHaveLength(0)
    expect([onDevice(), inCloud()]).toEqual([{ level: 6 }, { level: 9 }])
  })

  it('leaves a cloud save for the next one to pick up', async () => {
    const onCloudSave = vi.fn()
    const client = await synced({ onCloudSave })
    await api.store('fuhdev', { level: 9 })
    const sync = client.sync()
    client.destroy()
    await sync
    expect(onCloudSave).not.toHaveBeenCalled()
    expect(onDevice()).toEqual({ level: 5 })
  })
})

describe('what does not go up', () => {
  it('holds back a save over 256 KB and resumes when it fits', async () => {
    const client = await synced()
    api.log.length = 0
    client.save({ level: 6, replay: 'x'.repeat(256 * 1024) } as Save)
    await settle()
    expect(client.state.status).toBe('too-large')
    expect(api.log).toEqual([])
    client.save({ level: 7 })
    await settle()
    expect(client.state.status).toBe('synced')
    expect(inCloud()).toEqual({ level: 7 })
  })

  it('leaves a save from a newer version of the game alone', async () => {
    localStorage.setItem(KEY, '{"level":3}')
    api.signedIn = true
    await api.store('fuhdev', { stage: 1 }, 2)
    const client = open()
    expect(await client.loadSave()).toMatchObject({ payload: { level: 3 } })
    client.save({ level: 4 })
    await settle()
    expect(client.state.status).toBe('newer')
    expect(inCloud()).toEqual({ stage: 1 })
  })

  it('hands over an older version of the save for the game to migrate', async () => {
    api.signedIn = true
    await api.store('fuhdev', { level: 1 }, 1)
    expect(await open({ schemaVersion: 3 }).loadSave()).toEqual({ payload: { level: 1 }, schemaVersion: 1 })
  })
})

describe('leaving the page', () => {
  it('uploads what the game saved on the way out, once', async () => {
    const client = await synced()
    const onHidden = () => client.save({ level: 7 })
    document.addEventListener('visibilitychange', onHidden, { once: true })
    client.save({ level: 6 })
    api.log.length = 0
    show('hidden')
    await settle()
    expect(inCloud()).toEqual({ level: 7 })
    expect(api.log.filter((line) => line.startsWith('PUT'))).toHaveLength(1)
  })

  it('records the session with where the player got to', async () => {
    const client = await synced()
    client.save({ level: 8 })
    show('hidden')
    await settle()
    expect(readLocalPlay('fuhdev')).toMatchObject({ sessions: 1, summary: { label: 'Level 8', progress: 0.08 } })
    expect(api.stats.get('fuhdev')).toMatchObject({ sessions: 1, summary: { label: 'Level 8', progress: 0.08 } })
  })

  it('keeps a guest’s sessions on this device, and counts none without play', async () => {
    const client = open()
    await client.loadSave()
    show('hidden')
    expect(readLocalPlay('fuhdev')).toBeNull()
    client.save({ level: 2 })
    show('hidden')
    show('visible')
    show('hidden')
    await settle()
    expect(readLocalPlay('fuhdev')).toEqual({ lastPlayedAt: expect.any(Number), sessions: 1, summary: { label: 'Level 2', progress: 0.02 } })
    expect(api.stats.size).toBe(0)
  })

  it('knows its own upload again when the page closed before hearing that it arrived', async () => {
    let cut = false
    const client = await synced({
      fetch: async (input, init) => {
        const response = await api.fetch(input, init)
        return cut ? new Promise(() => {}) : response
      },
    })
    cut = true
    client.save({ level: 6 })
    await settle()
    expect(inCloud()).toEqual({ level: 6 })
    client.save({ level: 7 })
    client.destroy()

    const back = open()
    expect(await back.loadSave()).toMatchObject({ payload: { level: 7 } })
    expect(back.state.status).toBe('synced')
    expect(inCloud()).toEqual({ level: 7 })
  })
})

describe('coming back to a tab left open', () => {
  it.each(['visibilitychange', 'focus', 'storage', 'online'])('checks the account on %s before a pending save', async (event) => {
    const client = await synced()
    client.save({ level: 8 })
    switchPlayer()
    if (event === 'visibilitychange') show('visible')
    else dispatchEvent(new Event(event))
    await settle()
    expect(client.state).toMatchObject({ user: { id: 'u2' }, status: 'conflict' })
    expect(api.log).toEqual(['GET /auth/session', 'GET /api/saves/fuhdev'])
    expect(onDevice()).toEqual({ level: 8 })
  })

  it('never applies an import choice to a different account during a session refresh', async () => {
    const client = await conflicted()
    switchPlayer()
    dispatchEvent(new Event('focus'))
    await client.resolveConflict('local')
    expect(client.state).toMatchObject({ user: { id: 'u2' }, status: 'conflict' })
    expect(inCloud()).toBeUndefined()
  })

  it('binds a pending upload to the player even when the cookie changes before a reconnect event', async () => {
    const client = await synced()
    client.save({ level: 8 })
    switchPlayer()
    await client.sync()
    expect(inCloud()).toBeUndefined()
    expect(onDevice()).toEqual({ level: 8 })
  })

  it('keeps the running game’s owner when another tab replaces the shared save', async () => {
    const first = await synced()
    switchPlayer()
    await api.store('fuhdev', { level: 40 })
    const second = open({ onCloudSave() {} })
    await second.loadSave()
    await second.resolveConflict('cloud')
    expect(onDevice()).toEqual({ level: 40 })
    first.save({ level: 6 })
    dispatchEvent(new Event('storage'))
    await settle()
    expect(first.state).toMatchObject({ user: { id: 'u2' }, status: 'conflict' })
    expect(inCloud()).toEqual({ level: 40 })
  })

  it('leaves the new owner intact when the previous account’s upload finishes late', async () => {
    const fetch = vi.fn(api.fetch)
    const first = await synced({ fetch })
    fetch.mockImplementationOnce(async (input, init) => {
      const response = await api.fetch(input, init)
      switchPlayer()
      await api.store('fuhdev', { level: 40 })
      const second = open({ onCloudSave() {} })
      await second.loadSave()
      await second.resolveConflict('cloud')
      return response
    })
    first.save({ level: 6 })
    await first.sync()
    const back = open()
    await back.loadSave()
    expect(back.state.status).toBe('synced')
    expect(onDevice()).toEqual({ level: 40 })
  })

  it('discards an open choice after another tab signs out', async () => {
    const client = await conflicted()
    api.signedIn = false
    dispatchEvent(new Event('focus'))
    await settle()
    expect(client.state).toEqual({ user: null, status: 'guest' })
    expect(dialogs()).toHaveLength(0)
  })

  it('swaps in what another device saved meanwhile, without asking', async () => {
    const onCloudSave = vi.fn()
    await synced({ onCloudSave })
    show('hidden')
    await api.store('fuhdev', { level: 12 })
    show('visible')
    await settle()
    expect(onCloudSave).toHaveBeenCalledExactlyOnceWith({ payload: { level: 12 }, schemaVersion: 1 })
    expect(onDevice()).toEqual({ level: 12 })
    expect(dialogs()).toHaveLength(0)
  })

  it('asks the API nothing for a guest', async () => {
    await open().loadSave()
    api.log.length = 0
    show('hidden')
    show('visible')
    await settle()
    expect(api.log).toEqual([])
  })

  it('uses If-None-Match 304 on unchanged rechecks and still uploads local edits when cloud stayed put', async () => {
    const statuses: number[] = []
    const client = await synced({
      fetch: async (input, init) => {
        const res = await api.fetch(input, init)
        if (String(input).endsWith('/api/saves/fuhdev') && (init?.method ?? 'GET') === 'GET') statuses.push(res.status)
        return res
      },
    })
    show('hidden')
    show('visible')
    await settle()
    expect(statuses.at(-1)).toBe(304)
    expect(client.state.status).toBe('synced')

    // Local change made while offline/unpushed still uploads cleanly after a 304 confirms cloud is unchanged.
    client.destroy()
    localStorage.setItem(KEY, '{"level":8}')
    const reopened = open({
      fetch: async (input, init) => {
        const res = await api.fetch(input, init)
        if (String(input).endsWith('/api/saves/fuhdev') && (init?.method ?? 'GET') === 'GET') statuses.push(res.status)
        return res
      },
    })
    await reopened.loadSave()
    expect(statuses.at(-1)).toBe(304)
    expect(reopened.state.status).toBe('synced')
    expect(inCloud()).toEqual({ level: 8 })
  })
})

describe('a game with its own storage', () => {
  it('sends only what the game reads out, and gets cloud saves back through it', async () => {
    let state = { level: 3, volume: 0.4 }
    const storage = { read: () => ({ level: state.level }), write: ({ level }: Save) => void (state = { ...state, level }) }
    api.signedIn = true
    const client = open({ storage })
    await client.loadSave()
    expect(inCloud()).toEqual({ level: 3 })
    state.level = 4
    client.changed()
    await settle()
    expect(inCloud()).toEqual({ level: 4 })
    await api.store('fuhdev', { level: 9 })
    await client.sync()
    expect(state).toEqual({ level: 9, volume: 0.4 })
  })

  it('gathers a save kept under several keys, and clears the ones the cloud save lacks', async () => {
    localStorage.setItem('ride.1', '{"level":3}')
    localStorage.setItem('ride.2', '{"level":8}')
    localStorage.setItem('ride.3', '{"half a save')
    api.signedIn = true
    const client = createKslopClient({ gameId: 'fuhdev', schemaVersion: 1, fetch: api.fetch, storage: keyStorage(['ride.1', 'ride.2', 'ride.3']), onCloudSave() {} })
    clients.push(client as never)
    await client.loadSave()
    expect(inCloud()).toEqual({ 'ride.1': { level: 3 }, 'ride.2': { level: 8 } })
    await api.store('fuhdev', { 'ride.1': { level: 5 } })
    await client.sync()
    expect([1, 2, 3].map((n) => localStorage.getItem(`ride.${n}`))).toEqual(['{"level":5}', null, null])
  })

  it('clears missing storage keys even when their names are inherited from Object', () => {
    const storage = keyStorage(['__proto__', 'constructor', 'toString'])
    storage.write(JSON.parse('{"__proto__":{"level":3},"constructor":1,"toString":2}'))
    storage.write({ toString: 4 })
    expect(storage.read()).toEqual({ toString: 4 })
    expect(localStorage.getItem('constructor')).toBeNull()
  })

  it('combines two copies without asking when the game can', async () => {
    let best: Record<string, number> = { a: 40, b: 70 }
    const storage = {
      read: () => best,
      write(cloud: Record<string, number>) {
        for (const [track, time] of Object.entries(cloud)) best = { ...best, [track]: Math.min(time, best[track] ?? Infinity) }
      },
    }
    api.signedIn = true
    await api.store('fuhdev', { a: 50, b: 60, c: 30 })
    const onCloudSave = vi.fn()
    const client = createKslopClient({ gameId: 'fuhdev', schemaVersion: 1, fetch: api.fetch, storage, combines: true, onCloudSave })
    clients.push(client as never)
    await client.sync()
    expect(best).toEqual({ a: 40, b: 60, c: 30 })
    expect(inCloud()).toEqual({ a: 40, b: 60, c: 30 })
    expect(client.state.status).toBe('synced')
    expect(onCloudSave).toHaveBeenCalledOnce()
    expect(dialogs()).toHaveLength(0)
  })
})

describe('the account badge', () => {
  const mount = (client: KslopClient<Save>) => {
    const box = document.body.appendChild(document.createElement('div'))
    const remove = client.mountAccountBadge(box)
    const root = box.firstElementChild!.shadowRoot!
    return { root, remove, box, button: (name: string) => [...root.querySelectorAll('button')].find((node) => node.textContent === name)! }
  }

  it('works in a game that cancels every touch and key it does not know', async () => {
    const cancel = (event: Event) => event.preventDefault()
    const types = ['touchstart', 'touchend', 'keydown']
    for (const type of types) document.addEventListener(type, cancel, { passive: false })
    const { root } = mount(open())
    const reached = types.map((type) =>
      root.querySelector('.badge')!.dispatchEvent(new Event(type, { bubbles: true, cancelable: true, composed: true })),
    )
    for (const type of types) document.removeEventListener(type, cancel)
    expect(reached).toEqual([true, true, true])
  })

  it('goes from guest to signed in and back', async () => {
    api.signedIn = true
    const client = open()
    const { root, button } = mount(client)
    expect(root.querySelector('.name')!.textContent).toBe('Sign in')
    await settle()
    expect(root.querySelector('.name')!.textContent).toBe('Player One')
    root.querySelector<HTMLElement>('.badge')!.click()
    expect(root.querySelector('.menu strong')!.textContent).toBe('Saved to the cloud')
    button('Sign out').click()
    await settle()
    expect(root.querySelector('.name')!.textContent).toBe('Sign in')
  })

  it('shows a hostile name as text', async () => {
    api = createFakeApi({ ...player, name: '<img src=x onerror=alert(1)>' })
    api.signedIn = true
    const { root } = mount(open())
    await settle()
    expect(root.querySelector('.name')!.textContent).toBe('<img src=x onerror=alert(1)>')
    expect(root.querySelector('img')).toBeNull()
  })

  it('stays out of sight until there is an API to sign in to', async () => {
    api.online = false
    const { box } = mount(open())
    const host = box.firstElementChild as HTMLElement
    expect(host.hidden).toBe(true)
    await settle()
    expect(host.hidden).toBe(true)
    api.online = true
    dispatchEvent(new Event('online'))
    await settle()
    expect(host.hidden).toBe(false)
  })

  it('sends the player to sign in and back to this page', () => {
    expect(open().signInUrl()).toBe(
      'https://kslop-api.kaushrajesh.com/auth/google/start?return_to=https%3A%2F%2Fkaushrajesh.com%2Ffuhdev%2F',
    )
  })

  it('does not duplicate the startup sync when mounted right after loadSave', async () => {
    api.signedIn = true
    const client = open()
    await client.loadSave()
    api.log.length = 0
    mount(client)
    await settle()
    expect(api.log).toEqual([])
  })

  it('leaves nothing behind when removed', () => {
    const { remove, box } = mount(open())
    expect(box.childElementCount).toBe(1)
    remove()
    expect(box.childElementCount).toBe(0)
  })
})

describe('sync across storage and session changes', () => {
  it('asks before uploading a save whose ownership note is damaged', async () => {
    localStorage.setItem(KEY, '{"level":7}')
    localStorage.setItem(`kslop.sync.${KEY}`, '{"userId":')
    api.signedIn = true
    const client = open()
    expect(await client.loadSave()).toMatchObject({ payload: { level: 7 } })
    expect(client.conflict()?.otherAccount).toBe(true)
    expect(inCloud()).toBeUndefined()
  })

  it('keeps a memory-only upload from relabelling the older save on disk', async () => {
    const key = 'quota-save'
    const client = await synced({ localStorageKey: key })
    const before = localStorage.getItem(`kslop.sync.${key}`)
    const write = Storage.prototype.setItem
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, name, value) {
      if (name === key) throw new DOMException('full', 'QuotaExceededError')
      write.call(this, name, value)
    })
    try {
      client.save({ level: 6 })
      await client.sync()
      expect(inCloud()).toEqual({ level: 6 })
      expect(localStorage.getItem(key)).toBe('{"level":5}')
      expect(localStorage.getItem(`kslop.sync.${key}`)).toBe(before)
    } finally {
      spy.mockRestore()
    }
  })

  it('rejects a 304 for another tag instead of authorizing a pending upload', async () => {
    const client = await synced()
    client.destroy()
    localStorage.setItem(KEY, '{"level":6}')
    const again = open({
      fetch: (input, init) => new Headers(init?.headers).has('If-None-Match')
        ? Promise.resolve(new Response(null, { status: 304, headers: { ETag: '"wrong"' } }))
        : api.fetch(input, init),
    })
    await again.loadSave()
    expect(again.state.status).toBe('offline')
    expect(inCloud()).toEqual({ level: 5 })
  })

  it('does not use a cached tag to downgrade a save written by a newer game', async () => {
    const newer = await synced({ schemaVersion: 2 })
    newer.destroy()
    const older = open()
    await older.loadSave()
    expect(older.state.status).toBe('newer')
    older.save({ level: 6 })
    await settle()
    await older.sync()
    expect(inCloud()).toEqual({ level: 5 })
  })

  it('discards a download when another tab finishes a newer sync first', async () => {
    const first = await synced({ onCloudSave: vi.fn() })
    await api.store('fuhdev', { level: 6 })
    const send = api.fetch
    vi.spyOn(api, 'fetch').mockImplementationOnce(send).mockImplementationOnce(async (input, init) => {
      const reply = await send(input, init)
      await api.store('fuhdev', { level: 7 })
      await open().loadSave()
      return reply
    })
    await first.sync()
    expect(onDevice()).toEqual({ level: 7 })
  })

  it('leaves a cloud save alone when sign-out arrives during the local comparison', async () => {
    const onCloudSave = vi.fn()
    const client = await synced({ onCloudSave })
    await api.store('fuhdev', { level: 9 })
    const hash = crypto.subtle.digest.bind(crypto.subtle)
    vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce(async (algorithm, data) => {
      const result = await hash(algorithm, data)
      api.signedIn = false
      dispatchEvent(new Event('focus'))
      return result
    })
    await client.sync()
    await settle()
    expect(client.state.status).toBe('guest')
    expect(onCloudSave).not.toHaveBeenCalled()
    expect(onDevice()).toEqual({ level: 5 })
  })

  it('drops an in-flight download when a session check is queued after sign-out', async () => {
    const onCloudSave = vi.fn()
    const client = await synced({ onCloudSave })
    await api.store('fuhdev', { level: 9 })
    const send = api.fetch
    vi.spyOn(api, 'fetch').mockImplementationOnce(send).mockImplementationOnce(async (input, init) => {
      const reply = await send(input, init)
      api.signedIn = false
      dispatchEvent(new Event('focus'))
      return reply
    })
    await client.sync()
    await settle()
    expect(client.state.status).toBe('guest')
    expect(onCloudSave).not.toHaveBeenCalled()
    expect(onDevice()).toEqual({ level: 5 })
  })

  it('checks the cookie again before applying the cloud side of a conflict', async () => {
    const client = await conflicted({ onCloudSave: vi.fn() })
    switchPlayer()
    await client.resolveConflict('cloud')
    expect(onDevice()).toEqual({ level: 6 })
    expect(client.state.status).toBe('guest')
  })
})

describe('parseJson boundary', () => {
  const encode = (text: string) => new TextEncoder().encode(text)

  it('parses normal JSON and valid scientific notation while rejecting non-finite numbers and invalid UTF-8', () => {
    expect(parseJson(encode('{"score":42,"nested":[1,2,3]}'))).toEqual({ score: 42, nested: [1, 2, 3] })
    expect(parseJson(encode('{"small":1.5e-5,"big":1e+20}'))).toEqual({ small: 1.5e-5, big: 1e20 })
    expect(() => parseJson(encode('{"overflow":1e309}'))).toThrow(SyntaxError)
    expect(() => parseJson(encode(`{"huge":${'9'.repeat(310)}}`))).toThrow(SyntaxError)
    expect(() => parseJson(new Uint8Array([0xff, 0xfe]))).toThrow(TypeError)
  })
})
