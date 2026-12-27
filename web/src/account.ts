import { API_BASE, type CloudSave, type GameId, type GameRecord, type SaveInfo, type SessionWithSaves, type User } from 'kslop/contract'
import { useSyncExternalStore } from 'react'
import { type Checked, checkSave } from './standing'

const API = import.meta.env.VITE_API_BASE ?? API_BASE

export interface Account {
  /** `loading` until the API has answered once. */
  status: 'loading' | 'guest' | 'signed-in' | 'offline'
  user: User | null
  games: Partial<Record<GameId, GameRecord & { checked?: Checked | undefined }>>
}

/** What the API said when a sign-in came back without a session. Read once, then gone from the address bar. */
export const signInResult = new URLSearchParams(location.search).get('signin')
if (signInResult) history.replaceState(history.state, '', location.pathname + location.hash)

let account: Account = { status: 'loading', user: null, games: {} }
let revision = 0
const listeners = new Set<() => void>()
const saveCache = new Map<GameId, CloudSave>()
export const currentUser = (user: User | null) => account.user?.id === user?.id

function set(next: Account) {
  if (next.user?.id !== account.user?.id) saveCache.clear()
  revision++
  account = next
  for (const notify of listeners) notify()
}

async function call(path: string, method = 'GET', userId?: string, init: { body?: string; headers?: Record<string, string> } = {}): Promise<Response> {
  const response = await fetch(`${API}${path}`, {
    method,
    credentials: 'include',
    signal: AbortSignal.timeout(10_000),
    ...init,
    headers: { ...init.headers, ...(userId && { 'X-Kslop-User': userId }) },
  })
  // A 409 is an answer: the cloud save is not the one named.
  if (!response.ok && !(method === 'PUT' && response.status === 409)) throw new Error(`The API answered ${response.status}`)
  return response
}

const guest = () => set({ status: 'guest', user: null, games: {} })

export async function refresh(): Promise<void> {
  // A late read must not restore an account after logout or deletion.
  const current = ++revision
  try {
    const session = (await (await call('/auth/session?include=saves')).json()) as SessionWithSaves
    if (current !== revision) return
    if (!session.authenticated) return guest()
    const checked = await Promise.all(session.games.map((record) => checkSave(record, session.user.id)))
    if (current !== revision) return
    set({ status: 'signed-in', user: session.user, games: Object.fromEntries(checked.map((game) => [game.gameId, game])) })
  } catch {
    if (current === revision) set({ status: 'offline', user: null, games: {} })
  }
}

export const signInUrl = (kind: 'google' | 'mock') => `${API}/auth/${kind}/start?return_to=${encodeURIComponent(location.origin + location.pathname + location.hash)}`

export async function signOut(userId: string): Promise<void> {
  await call('/auth/logout', 'POST', userId)
  if (account.user?.id === userId) guest()
}

export async function deleteAccount(userId: string): Promise<void> {
  await call('/api/account', 'DELETE', userId)
  if (account.user?.id === userId) guest()
}

/** Inspection can reuse the listed copy. A restore rechecks both the session and the save on the server. */
export async function fetchSave(id: GameId, etag?: string): Promise<CloudSave> {
  const user = account.user!
  const cached = saveCache.get(id)
  if (cached && cached.etag === etag) return cached
  const save = (await (await call(`/api/saves/${id}`, 'GET', user.id)).json()) as CloudSave
  if (!currentUser(user) || (etag && save.etag !== etag)) throw new Error('Save changed')
  saveCache.set(id, save)
  return save
}

/** Replaces the cloud save named by its etag, or creates the first one. Null when the cloud holds some other save. */
export async function putSave(id: GameId, userId: string, body: string, replacing?: string): Promise<SaveInfo | null> {
  const response = await call(`/api/saves/${id}`, 'PUT', userId, {
    body,
    headers: { 'Content-Type': 'application/json', ...(replacing && { 'If-Match': `"${replacing}"` }) },
  })
  return response.status === 409 ? null : ((await response.json()) as SaveInfo)
}

export async function deleteSave(id: GameId, userId: string, etag: string): Promise<void> {
  try {
    await call(`/api/saves/${id}`, 'DELETE', userId, { headers: { 'If-Match': `"${etag}"` } })
  } finally {
    if (account.user?.id === userId) {
      saveCache.delete(id)
      await refresh()
    }
  }
}

export const useAccount = () =>
  useSyncExternalStore(
    (notify) => {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
    () => account,
  )
