import {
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
import { read, readNote, type SyncNote, write, writeLocalPlay, writeNote } from './storage'
import { type BadgeOptions, type ConflictDialog, mountAccountBadge, showConflict } from './ui'

export const API_BASE = 'https://kslop-api.kaushrajesh.com'

/** How long loadSave waits for the cloud before the game starts with what this device has. */
const LOAD_WAIT = 2500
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
  /** A few words about a save, such as "Level 12, 45,000 credits", so a player can tell two copies apart. */
  describeSave?: (save: Save) => string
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
  /** The API could not be reached. Saves stay on this device and go up later. */
  | 'offline'
  /** Both copies changed. Nothing is uploaded until the player chooses. */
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
  /** Uploads or downloads whatever is outstanding now. */
  sync(): Promise<void>
  /** Both copies while they are in conflict, otherwise null. */
  conflict(): { cloud: SaveCopy; local: SaveCopy } | null
  /** Replaces one copy with the other. */
  resolveConflict(choice: 'cloud' | 'local'): Promise<void>
  /** Leaves both copies alone and closes the dialog. The badge offers the choice again. */
  keepLocal(): void
  /** Shows the dialog again while the copies are in conflict, and moves the keyboard into it. */
  openConflict(): void
  /** Call once per session, at its end or start. */
  recordPlay(summary?: PlaySummary): Promise<void>
  /** Returns a function that removes it. */
  mountAccountBadge(container: HTMLElement, options?: BadgeOptions): () => void
  /** Stops timers and listeners and closes the conflict dialog. A sync under way no longer touches the page. */
  destroy(): void
}

class SignedOut extends Error {}

const bytesOf = (text: string) => new TextEncoder().encode(text).length

export function createKslopClient<Save = unknown>(options: KslopOptions<Save>): KslopClient<Save> {
  const { gameId, schemaVersion, apiBase = API_BASE, describeSave, signInPath = '/auth/google/start' } = options
  const saveKey = options.localStorageKey ?? `kslop.save.${gameId}`
  const send = options.fetch ?? ((input, init) => fetch(input, init))

  let state: KslopState = { user: null, status: 'guest' }
  let cloud: CloudSave | null = null
  /** The text last known to match the cloud, to skip uploads that would change nothing. */
  let settled: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastTry = -PUSH_GAP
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
    if (state.status !== 'conflict') {
      cloud = null
      dialog?.close()
      dialog = undefined
    }
    for (const listener of listeners) listener(state)
  }

  const blankNote = (): SyncNote => ({ userId: null, etag: null, deferred: null, savedAt: null, schemaVersion })
  const note = () => readNote(saveKey) ?? blankNote()
  /** The etag this device last shared with the signed-in player's cloud save. */
  const base = () => {
    const { userId, etag } = note()
    return userId === state.user?.id ? etag : null
  }
  const agree = (etag: string, text: string) => {
    settled = text
    writeNote(saveKey, { ...note(), userId: state.user!.id, etag })
  }

  /** This device's save as compact JSON, or null when there is none or another program has damaged it. */
  function localText(): string | null {
    try {
      const raw = read(saveKey)
      return raw === null ? null : JSON.stringify(JSON.parse(raw))
    } catch {
      return null
    }
  }

  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await send(`${apiBase}${path}`, { credentials: 'include', ...init })
    if (response.status === 401) throw new SignedOut()
    if (response.status >= 500) throw new Error(`The API answered ${response.status}`)
    return response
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
    const body = `{"schemaVersion":${note().schemaVersion},"payload":${text}}`
    if (bytesOf(body) > MAX_SAVE_BYTES) return set({ status: 'too-large' })
    lastTry = performance.now()
    set({ status: 'syncing' })
    const response = await call(`/api/saves/${gameId}`, {
      method: 'PUT',
      body,
      keepalive: document.visibilityState === 'hidden' && body.length < KEEPALIVE_LIMIT,
      headers: { 'Content-Type': 'application/json', ...(replacing && { 'If-Match': `"${replacing}"` }) },
    })
    if (response.status === 409) return reconcile(((await response.json()) as ConflictBody).server)
    if (!response.ok) throw new Error(`The API answered ${response.status}`)
    agree(((await response.json()) as SaveInfo).etag, text)
    set({ status: 'synced' })
  }

  /** Puts a cloud save on this device. */
  function adopt(save: CloudSave): void {
    const text = JSON.stringify(save.payload)
    write(saveKey, text)
    writeNote(saveKey, { ...note(), savedAt: save.updatedAt, schemaVersion: save.schemaVersion })
    agree(save.etag, text)
    set({ status: 'synced' })
  }

  /** Whichever side changed since they last agreed wins. When both did, the player decides. */
  async function reconcile(remote: CloudSave | null): Promise<void> {
    if (destroyed) return
    const text = localText()
    if (!remote) return text === null ? set({ status: 'synced' }) : upload(text, null)
    if (remote.schemaVersion > schemaVersion) return set({ status: 'newer' })
    if (text === null) return deliver(remote)

    const local = await etagOf(note().schemaVersion, text)
    // The game may have saved, or destroyed this client, while that was worked out.
    if (destroyed || localText() !== text) return reconcile(remote)
    if (local === remote.etag) {
      agree(remote.etag, text)
      return set({ status: 'synced' })
    }
    if (local === base()) return deliver(remote)
    if (remote.etag === base()) return upload(text, remote.etag)
    cloud = remote
    set({ status: 'conflict' })
    if (remote.etag !== note().deferred && client.conflict()) dialog ??= showConflict(client)
  }

  function deliver(save: CloudSave): void {
    adopt(save)
    if (loading) return
    if (options.onCloudSave) return options.onCloudSave({ payload: save.payload as Save, schemaVersion: save.schemaVersion })
    // The game still holds the old save in memory, and must not write it back on its way out.
    handedOver = true
    location.reload()
  }

  const catchUp = () => {
    clearTimeout(timer)
    timer = undefined
    return enqueue(async () => {
      lastTry = performance.now()
      if (!state.user) {
        const response = await call('/auth/session')
        const session = (await response.json()) as Session
        if (!session.authenticated) return set({ user: null, status: 'guest' })
        set({ user: session.user, status: 'syncing' })
      }
      if (state.status === 'conflict') return
      const response = await call(`/api/saves/${gameId}`)
      await reconcile(response.status === 204 ? null : ((await response.json()) as CloudSave))
    })
  }

  function pushNow(): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    return enqueue(async () => {
      const text = localText()
      if (!state.user || state.status === 'conflict' || state.status === 'newer' || text === null) return
      if (text === settled) return set({ status: 'synced' })
      await upload(text, base())
    })
  }

  const ready = () => (firstCatchUp ??= catchUp())

  const onOnline = () => void catchUp()
  const onHidden = () => {
    if (document.visibilityState === 'hidden' && timer) void pushNow()
  }
  addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onHidden)

  const copy = (payload: Save, savedAt: number | null, text: string): SaveCopy => ({
    detail: describeSave?.(payload) ?? null,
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
    openSignIn: (returnTo) => location.assign(client.signInUrl(returnTo)),
    async signOut() {
      if (timer) await pushNow()
      try {
        await call('/auth/logout', { method: 'POST' })
      } catch {
        return false
      }
      set({ user: null, status: 'guest' })
      return true
    },
    async loadSave() {
      loading = true
      await Promise.race([catchUp(), new Promise((resolve) => setTimeout(resolve, LOAD_WAIT))])
      loading = false
      const text = localText()
      return text === null ? null : { payload: JSON.parse(text) as Save, schemaVersion: note().schemaVersion }
    },
    save(payload) {
      if (handedOver) return
      write(saveKey, JSON.stringify(payload))
      writeNote(saveKey, { ...note(), savedAt: Date.now(), schemaVersion })
      if (state.status === 'guest' || state.status === 'conflict') return
      timer ??= setTimeout(() => void client.sync(), Math.max(0, lastTry + PUSH_GAP - performance.now()))
    },
    sync: () => (state.user && timer ? pushNow() : catchUp()),
    conflict() {
      const text = localText()
      if (!cloud || text === null) return null
      return {
        cloud: copy(cloud.payload as Save, cloud.updatedAt, JSON.stringify(cloud.payload)),
        local: copy(JSON.parse(text), note().savedAt, text),
      }
    },
    resolveConflict: (choice) =>
      enqueue(async () => {
        const text = localText()
        if (!cloud || text === null) return
        if (choice === 'cloud') deliver(cloud)
        else await upload(text, cloud.etag)
      }),
    keepLocal() {
      if (!cloud) return
      writeNote(saveKey, { ...note(), deferred: cloud.etag })
      dialog?.close()
      dialog = undefined
    },
    openConflict() {
      if (!client.conflict()) return
      dialog ??= showConflict(client)
      dialog.focus()
    },
    async recordPlay(summary) {
      writeLocalPlay(gameId, summary ?? null)
      await ready()
      if (!state.user) return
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
    },
    mountAccountBadge(container, badge) {
      void ready()
      return mountAccountBadge(client, container, badge)
    },
    destroy() {
      destroyed = true
      clearTimeout(timer)
      dialog?.close()
      listeners.clear()
      removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onHidden)
    },
  }
  return client
}
