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
const listeners = new Set<() => void>()

function set(next: Account) {
  account = next
  for (const notify of listeners) notify()
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`${API}${path}`, { credentials: 'include', ...init })
  if (!response.ok) throw new Error(`The API answered ${response.status}`)
  return response
}

export async function refresh(): Promise<void> {
  try {
    const session = (await (await call('/auth/session')).json()) as Session
    if (!session.authenticated) return set({ status: 'guest', user: null, games: {} })
    const { games } = (await (await call('/api/saves')).json()) as { games: GameRecord[] }
    const checked = await Promise.all(games.map(verifySave))
    set({ status: 'signed-in', user: session.user, games: Object.fromEntries(checked.map((game) => [game.gameId, game])) })
  } catch {
    set({ ...account, status: 'offline' })
  }
}

export const signInUrl = (kind: 'google' | 'mock') => `${API}/auth/${kind}/start?return_to=${encodeURIComponent(location.origin + location.pathname)}`

export async function signOut(): Promise<void> {
  // Whether or not it got through, what the API says next is what the page shows.
  await call('/auth/logout', { method: 'POST' }).catch(() => {})
  await refresh()
}

export const fetchSave = async (id: GameId) => (await (await call(`/api/saves/${id}`)).json()) as CloudSave

export async function deleteSave(id: GameId): Promise<void> {
  await call(`/api/saves/${id}`, { method: 'DELETE' })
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
