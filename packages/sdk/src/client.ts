import {
  API_BASE,
  type CloudSave,
  type ConflictBody,
  etagOf,
  type GameId,
  MAX_SAVE_BYTES,
  type PlaySummary,
  type SaveInfo,
  type Session,
  type User,
} from './contract'
import { readJson, readNote, type SaveStorage, type SyncNote, write, writeLocalPlay, writeNote } from './storage'
import { type BadgeOptions, type ConflictDialog, mountAccountBadge, showConflict } from './ui'

export { API_BASE }

/** How long loadSave waits for the cloud before the game starts with what this device has. */
const LOAD_WAIT = 2500
const REQUEST_TIMEOUT = 10_000
/** The shortest time between two tries at the API, however often the game saves. */
const PUSH_GAP = 5000
/** Browsers refuse a larger body on a request that outlives its page. */
const KEEPALIVE_LIMIT = 60_000

export interface KslopOptions<Save> {
  gameId: GameId
  /** Raise it whenever the shape of the save changes. */
  schemaVersion: number
  apiBase?: string
  /** Where the game already keeps its save. The SDK writes the same plain JSON there. */
  localStorageKey?: string
  /**
   * For a game whose save is not simply one key, such as one with settings in it that belong to this device. The game
   * goes on writing its own storage, and calls `changed` when it has.
   */
  storage?: SaveStorage<Save>
  /** Set it when `storage.write` adds to what is here and never takes away, as best times can. This only combines saves for the same account or a guest. */
  combines?: boolean
  /** Where the player stands. It tells two copies apart in a conflict, and is what the storefront shows. */
  describeSave?: (save: Save) => PlaySummary
  /** Called when a cloud save has replaced the one on this device during play. Reloads the page if left out. */
  onCloudSave?: (loaded: LoadedSave<Save>) => void
  /** Local work can point this at the mock sign-in. */
  signInPath?: string
  fetch?: typeof fetch
}

export interface LoadedSave<Save> {
  payload: Save
  /** The version it was written with, for the game to migrate from. */
  schemaVersion: number
}

export type SyncStatus =
  /** Signed out. Saves stay on this device. */
  | 'guest'
  | 'syncing'
  | 'synced'
  /** The API has not answered yet, or could not be reached. Saves stay on this device and go up later. */
  | 'offline'
  /** The copies diverged or belong to different players. Nothing is uploaded until the player chooses. */
  | 'conflict'
  /** Over the size cap. */
  | 'too-large'
  /** The cloud save was written by a newer version of the game than this one. */
  | 'newer'

/** One side of a conflict, as the player sees it. */
export interface SaveCopy {
  detail: string | null
  savedAt: number | null
  bytes: number
}

export interface KslopState {
  /** Null while signed out, and until the API has answered. */
  user: User | null
  status: SyncStatus
}

export interface KslopClient<Save> {
  readonly state: KslopState
  subscribe(listener: (state: KslopState) => void): () => void
  /** Asks the API who is signed in, and catches up with their cloud save. */
  getSession(): Promise<Session>
  signInUrl(returnTo?: string): string
  openSignIn(returnTo?: string): void
  /** Resolves false when the API could not be reached, in which case the player is still signed in. */
  signOut(): Promise<boolean>
  /** This device's save after catching up with the cloud, or null for a new player. Never waits more than 2.5 seconds. */
  loadSave(): Promise<LoadedSave<Save> | null>
  /** Writes to this device before it returns. The upload follows on its own. */
  save(payload: Save): void
  /** Says that the game has written its own storage. The upload follows on its own. */
  changed(): void
  /** Uploads or downloads whatever is outstanding now. */
  sync(): Promise<void>
  /** The choices in a conflict. A new account may have no cloud copy. */
  conflict(): { cloud: SaveCopy | null; local: SaveCopy; otherAccount?: boolean; combines?: boolean } | null
  /** Replaces one copy with the other. */
  resolveConflict(choice: 'cloud' | 'local'): Promise<void>
  /** Leaves both copies alone and closes the dialog. The badge offers the choice again. */
  keepLocal(): void
  /** Shows the dialog again while the copies are in conflict, and moves the keyboard into it. */
  openConflict(): void
  /** Returns a function that removes it. */
  mountAccountBadge(container: HTMLElement, options?: BadgeOptions): () => void
  /** Stops timers and listeners and closes the conflict dialog. A sync under way no longer touches the page. */
  destroy(): void
}

class SignedOut extends Error {}

const NOT_MODIFIED = Symbol('not-modified')
const encoder = new TextEncoder()
const bytesOf = (text: string) => encoder.encode(text).length

export function createKslopClient<Save = unknown>(options: KslopOptions<Save>): KslopClient<Save> {
  const { gameId, schemaVersion, apiBase = API_BASE, describeSave, signInPath = '/auth/google/start' } = options
  const saveKey = options.localStorageKey ?? `kslop.save.${gameId}`
  const storage: SaveStorage<Save> = options.storage ?? {
    read: () => readJson(saveKey) as Save | null,
    write: (save) => write(saveKey, JSON.stringify(save)),
  }
  const send = options.fetch ?? ((input, init) => fetch(input, init))

  let state: KslopState = { user: null, status: 'offline' }
  let pending: { cloud: CloudSave | null; key: string; otherAccount: boolean } | null = null
  /** The text last known to match the cloud, to skip uploads that would change nothing. */
  let settled: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastTry = -PUSH_GAP
  /** Whether the game has saved since the last session was recorded. */
  let played = false
  let queue = Promise.resolve()
  /** True while loadSave waits, when it will return the save itself. */
  let loading = false
  /** True once the page is reloading to pick up a cloud save. */
  let handedOver = false
  let destroyed = false
  let firstCatchUp: Promise<void> | undefined
  let dialog: ConflictDialog | undefined
  const listeners = new Set<(state: KslopState) => void>()

  function set(next: Partial<KslopState>) {
    state = { ...state, ...next }
    if (!state.user) settled = null
    if (state.status !== 'conflict') {
      pending = null
      dialog?.close()
      dialog = undefined
    }
    for (const listener of listeners) listener(state)
  }

  const blankNote = (): SyncNote => ({ userId: null, etag: null, sent: null, deferred: null, savedAt: null, schemaVersion })
  const note = () => readNote(saveKey) ?? blankNote()
  // Another tab can replace the shared save while this game still has the previous player's progress in memory.
  let gameOwner = note().userId
  const otherAccount = () => {
    const { userId } = note()
    const active = state.user?.id
    return (gameOwner !== null && gameOwner !== active) || (userId !== null && userId !== active)
  }
  /** The etag this device last shared with the signed-in player's cloud save. */
  const base = () => {
    const { userId, etag } = note()
    return userId === state.user?.id ? etag : null
  }
  const agree = (etag: string, text: string) => {
    settled = text
    gameOwner = state.user!.id
    writeNote(saveKey, { ...note(), userId: gameOwner, etag, sent: null, deferred: null })
  }

  /** This device's save as compact JSON, or null when there is none. */
  function localText(): string | null {
    const save = storage.read()
    return save === null ? null : JSON.stringify(save)
  }

  async function call<T = void>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController()
    let deadline: ReturnType<typeof setTimeout>
    const timeout = new Promise<never>((_, reject) => {
      deadline = setTimeout(() => {
        controller.abort()
        reject(controller.signal.reason)
      }, REQUEST_TIMEOUT)
    })
    try {
      const headers = new Headers(init.headers)
      if (path !== '/auth/session') headers.set('X-Kslop-User', state.user!.id)
      const request = send(`${apiBase}${path}`, { credentials: 'include', ...init, headers, signal: controller.signal })
      const response = await Promise.race([request, timeout])
      if (response.status === 401) throw new SignedOut()
      if (response.status === 304) return NOT_MODIFIED as T
      if (!response.ok && !(init.method === 'PUT' && response.status === 409)) throw new Error(`The API answered ${response.status}`)
      if (response.status === 204 || init.method === 'POST') return null as T
      return (await Promise.race([response.json(), timeout])) as T
    } finally {
      clearTimeout(deadline!)
    }
  }

  /** Runs sync work one piece at a time, and turns a lost connection or session into a status. */
  function enqueue(work: () => Promise<void>): Promise<void> {
    queue = queue.then(async () => {
      try {
        await work()
      } catch (error) {
        if (error instanceof SignedOut) set({ user: null, status: 'guest' })
        else set({ status: 'offline' })
      }
    })
    return queue
  }

  async function upload(text: string, replacing: string | null): Promise<void> {
    const before = note()
    const body = `{"schemaVersion":${before.schemaVersion},"payload":${text}}`
    if (bytesOf(body) > MAX_SAVE_BYTES) return set({ status: 'too-large' })
    lastTry = performance.now()
    set({ status: 'syncing' })
    // Noted before the answer, which may come after the page has closed.
    const userId = state.user!.id
    void etagOf(before.schemaVersion, text).then((sent) => {
      const current = note()
      if (!current.userId || current.userId === userId) writeNote(saveKey, { ...current, userId, sent })
    })
    const result = await call<SaveInfo | ConflictBody>(`/api/saves/${gameId}`, {
      method: 'PUT',
      body,
      keepalive: document.visibilityState === 'hidden' && body.length < KEEPALIVE_LIMIT,
      headers: { 'Content-Type': 'application/json', ...(replacing && { 'If-Match': `"${replacing}"` }) },
    })
    const owner = note().userId
    if (owner !== before.userId && owner !== userId) return refresh()
    if ('error' in result) return reconcile(result.server)
    agree(result.etag, text)
    set({ status: 'synced' })
  }

  /** Puts a cloud save on this device. */
  function adopt(save: CloudSave): void {
    storage.write(save.payload as Save)
    writeNote(saveKey, { ...note(), savedAt: save.updatedAt, schemaVersion: save.schemaVersion })
    agree(save.etag, JSON.stringify(save.payload))
    set({ status: 'synced' })
  }

  /** Whichever side changed since they last agreed wins. When both did, the player decides. */
  async function reconcile(remote: CloudSave | null): Promise<void> {
    if (destroyed) return
    const text = localText()
    if (remote && remote.schemaVersion > schemaVersion) return set({ status: 'newer' })
    if (text === null) return remote ? deliver(remote) : set({ status: 'synced' })
    if (otherAccount()) return ask(remote, true)
    if (!remote) return upload(text, null)

    const local = await etagOf(note().schemaVersion, text)
    // The game may have saved, or destroyed this client, while that was worked out.
    if (destroyed || otherAccount() || localText() !== text) return reconcile(remote)
    if (local === remote.etag) {
      agree(remote.etag, text)
      return set({ status: 'synced' })
    }
    if (local === base()) return deliver(remote)
    if (remote.etag === base() || remote.etag === note().sent) return upload(text, remote.etag)
    if (options.combines) return combine(remote)
    ask(remote, false)
  }

  function combine(remote: CloudSave) {
    deliver(remote)
    return upload(localText()!, remote.etag)
  }

  function ask(cloud: CloudSave | null, importing: boolean) {
    const key = importing ? `${state.user!.id}:${cloud?.etag ?? ''}` : cloud!.etag
    pending = { cloud, key, otherAccount: importing }
    set({ status: 'conflict' })
    if (key !== note().deferred && client.conflict()) dialog ??= showConflict(client)
  }

  function deliver(save: CloudSave): void {
    adopt(save)
    if (loading) return
    if (options.onCloudSave) return options.onCloudSave({ payload: save.payload as Save, schemaVersion: save.schemaVersion })
    // The game still holds the old save in memory, and must not write it back on its way out.
    handedOver = true
    location.reload()
  }

  async function reconcileUnchanged(known: string): Promise<void> {
    if (destroyed) return
    const text = localText()
    if (text === null || otherAccount()) return refresh()
    if (text === settled) return set({ status: 'synced' })
    const local = await etagOf(note().schemaVersion, text)
    if (destroyed || otherAccount() || localText() !== text) return refresh()
    if (local === known) {
      agree(known, text)
      return set({ status: 'synced' })
    }
    return upload(text, known)
  }

  async function refresh() {
    lastTry = performance.now()
    const session = await call<Session>('/auth/session')
    if (!session.authenticated) return set({ user: null, status: 'guest' })
    if (state.user?.id !== session.user.id) settled = null
    else if (pending && pending.otherAccount === otherAccount()) return
    set({ user: session.user, status: 'syncing' })
    const known = !otherAccount() && localText() !== null ? base() : null
    const remote = await call<CloudSave | null | typeof NOT_MODIFIED>(
      `/api/saves/${gameId}`,
      known ? { headers: { 'If-None-Match': `"${known}"` } } : undefined,
    )
    if (remote === NOT_MODIFIED) return reconcileUnchanged(known!)
    await reconcile(remote)
  }

  function catchUp() {
    clearTimeout(timer)
    timer = undefined
    return (firstCatchUp = enqueue(refresh))
  }

  function pushNow(): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    return enqueue(async () => {
      const text = localText()
      if (!state.user || state.status === 'conflict' || state.status === 'newer' || text === null) return
      if (otherAccount()) return refresh()
      if (text === settled) return set({ status: 'synced' })
      await upload(text, base())
    })
  }

  async function recordPlay(): Promise<void> {
    const save = storage.read()
    const summary = save === null ? null : (describeSave?.(save) ?? null)
    writeLocalPlay(gameId, summary)
    if (!state.user || otherAccount()) return
    try {
      await call(`/api/stats/${gameId}`, {
        method: 'POST',
        body: JSON.stringify({ summary }),
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
      })
    } catch {
      // The session still counts on this device.
    }
  }

  const onReconnect = () => void catchUp()
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      // Another device may have been playing meanwhile.
      if (state.user) void catchUp()
      return
    }
    if (timer) void pushNow()
    if (played) void recordPlay()
    played = false
  }
  addEventListener('online', onReconnect)
  addEventListener('focus', onReconnect)
  addEventListener('storage', onReconnect)
  // On the window, to run after a game that saves on the way out from its own listener on the document.
  addEventListener('visibilitychange', onVisibility)

  const copy = (payload: Save, savedAt: number | null, text: string): SaveCopy => ({
    detail: describeSave?.(payload).label ?? null,
    savedAt,
    bytes: bytesOf(text),
  })

  const client: KslopClient<Save> = {
    get state() {
      return state
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async getSession() {
      await catchUp()
      return state.user ? { authenticated: true, user: state.user } : { authenticated: false }
    },
    signInUrl: (returnTo = location.href) => `${apiBase}${signInPath}?return_to=${encodeURIComponent(returnTo)}`,
    // Google refuses to open inside a frame, such as the demo on a project page.
    openSignIn: (returnTo) => window.top!.location.assign(client.signInUrl(returnTo)),
    async signOut() {
      const userId = state.user?.id
      if (timer) await pushNow()
      let signedOut = false
      await enqueue(async () => {
        if (!userId || state.user?.id !== userId) return
        try {
          await call('/auth/logout', { method: 'POST' })
        } catch {
          return
        }
        set({ user: null, status: 'guest' })
        signedOut = true
      })
      return signedOut
    },
    async loadSave() {
      loading = true
      await Promise.race([catchUp(), new Promise((resolve) => setTimeout(resolve, LOAD_WAIT))])
      loading = false
      const payload = storage.read()
      return payload === null ? null : { payload, schemaVersion: note().schemaVersion }
    },
    save(payload) {
      if (handedOver) return
      storage.write(payload)
      client.changed()
    },
    changed() {
      played = true
      const current = note()
      gameOwner ??= current.userId ?? state.user?.id ?? null
      const previous = current.userId === gameOwner ? current : blankNote()
      writeNote(saveKey, { ...previous, userId: gameOwner, savedAt: Date.now(), schemaVersion })
      if (state.status === 'guest' || state.status === 'conflict') return
      timer ??= setTimeout(() => void client.sync(), Math.max(0, lastTry + PUSH_GAP - performance.now()))
    },
    sync: () => (state.user && timer ? pushNow() : catchUp()),
    conflict() {
      const text = localText()
      if (!pending || text === null) return null
      const { cloud } = pending
      return {
        cloud: cloud && copy(cloud.payload as Save, cloud.updatedAt, JSON.stringify(cloud.payload)),
        ...(pending.otherAccount && { otherAccount: true }),
        ...(options.combines && { combines: true }),
        local: copy(JSON.parse(text), note().savedAt, text),
      }
    },
    resolveConflict(choice) {
      const shown = pending
      return enqueue(async () => {
        if (!shown || pending !== shown) return
        const { cloud } = shown
        const text = localText()
        if (text === null) return
        if (choice === 'cloud') {
          if (cloud && !options.combines) deliver(cloud)
          return
        }
        if (cloud && options.combines) return combine(cloud)
        await upload(text, cloud?.etag ?? null)
      })
    },
    keepLocal() {
      if (!pending) return
      writeNote(saveKey, { ...note(), deferred: pending.key })
      dialog?.close()
      dialog = undefined
    },
    openConflict() {
      if (!client.conflict()) return
      dialog ??= showConflict(client)
      dialog.focus()
    },
    mountAccountBadge(container, badge) {
      firstCatchUp ??= catchUp()
      return mountAccountBadge(client, container, badge)
    },
    destroy() {
      destroyed = true
      clearTimeout(timer)
      dialog?.close()
      listeners.clear()
      removeEventListener('online', onReconnect)
      removeEventListener('focus', onReconnect)
      removeEventListener('storage', onReconnect)
      removeEventListener('visibilitychange', onVisibility)
    },
  }
  return client
}
