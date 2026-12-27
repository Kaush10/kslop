import { API_BASE } from 'kslop'
import type { CloudSave, GameId, GameRecord, Session, User } from 'kslop/contract'
import { useSyncExternalStore } from 'react'
import { verifySave } from './standing'

const API = import.meta.env.VITE_API_BASE ?? API_BASE

export interface Account {
  /** `loading` until the API has answered once. */
  status: 'loading' | 'guest' | 'signed-in' | 'offline'
  user: User | null
  games: Partial<Record<GameId, GameRecord & { verifiedText?: string }>>
}

/** What the API said when a sign-in came back without a session. Read once, then gone from the address bar. */
export const signInResult = new URLSearchParams(location.search).get('signin')
if (signInResult) history.replaceState(history.state, '', location.pathname)

let account: Account = { status: 'loading', user: null, games: {} }
let revision = 0
const listeners = new Set<() => void>()

function set(next: Account) {
  revision++
  account = next
  for (const notify of listeners) notify()
}

async function call(path: string, method = 'GET', userId?: string): Promise<Response> {
  const response = await fetch(`${API}${path}`, {
    method,
    credentials: 'include',
    signal: AbortSignal.timeout(10_000),
    headers: userId ? { 'X-Kslop-User': userId } : {},
  })
  if (!response.ok) throw new Error(`The API answered ${response.status}`)
  return response
}

const guest = () => set({ status: 'guest', user: null, games: {} })

export async function refresh(): Promise<void> {
  // A late read must not restore an account after logout or deletion.
  const current = ++revision
  try {
    const session = (await (await call('/auth/session')).json()) as Session
    if (current !== revision) return
    if (!session.authenticated) return guest()
    const { games } = (await (await call('/api/saves', 'GET', session.user.id)).json()) as { games: GameRecord[] }
    const checked = await Promise.all(games.map(verifySave))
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

export const fetchSave = async (id: GameId) =>
  (await (await call(`/api/saves/${id}`, 'GET', account.user!.id)).json()) as CloudSave

export async function deleteSave(id: GameId, userId: string): Promise<void> {
  await call(`/api/saves/${id}`, 'DELETE', userId)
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
