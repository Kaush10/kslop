import { API_BASE, type CloudSave, type GameId, type GameRecord, type SaveInfo, type SessionWithSaves, type User } from 'kslop/contract'
import { useSyncExternalStore } from 'react'
import { noteCloud, verifySave } from './standing'

const API = import.meta.env.VITE_API_BASE ?? API_BASE

export interface Account {
  /** `loading` until the API has answered once. */
  status: 'loading' | 'guest' | 'signed-in' | 'offline'
  user: User | null
  games: Partial<Record<GameId, GameRecord & { verifiedText?: string; verifiedCloudText?: string }>>
}

/** What the API said when a sign-in came back without a session. Read once, then gone from the address bar. */
export const signInResult = new URLSearchParams(location.search).get('signin')
if (signInResult) history.replaceState(history.state, '', location.pathname)

let account: Account = { status: 'loading', user: null, games: {} }
let revision = 0
const listeners = new Set<() => void>()
const saveCache = new Map<string, CloudSave>()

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
  if (!response.ok && response.status !== 409) throw new Error(`The API answered ${response.status}`)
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
    const checked = await Promise.all(session.games.map(verifySave))
    if (current !== revision) return
    set({ status: 'signed-in', user: session.user, games: Object.fromEntries(checked.map((game) => [game.gameId, game])) })
  } catch {
    if (current === revision) set({ status: 'offline', user: null, games: {} })
  }
}

export const signInUrl = (kind: 'google' | 'mock') => `${API}/auth/${kind}/start?return_to=${encodeURIComponent(location.origin + location.pathname)}`

export async function signOut(userId: string): Promise<void> {
  await call('/auth/logout', 'POST', userId)
  guest()
}

export async function deleteAccount(userId: string): Promise<void> {
  await call('/api/account', 'DELETE', userId)
  guest()
}

export async function fetchSave(id: GameId, etag?: string): Promise<CloudSave> {
  const userId = account.user!.id
  const key = etag ? `${userId}:${id}:${etag}` : null
  const cached = key ? saveCache.get(key) : undefined
  const save = cached ?? ((await (await call(`/api/saves/${id}`, 'GET', userId)).json()) as CloudSave)
  saveCache.set(`${userId}:${id}:${save.etag}`, save)
  noteCloud(id, save)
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

export async function deleteSave(id: GameId, userId: string): Promise<void> {
  await call(`/api/saves/${id}`, 'DELETE', userId)
  for (const key of saveCache.keys()) {
    if (key.startsWith(`${userId}:${id}:`)) saveCache.delete(key)
  }
  await refresh()
}

export const useAccount = () =>
  useSyncExternalStore(
    (notify) => {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
    () => account,
  )
