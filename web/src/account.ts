import { API_BASE, type CloudSave, type GameId, type GameRecord, type SessionWithSaves, type User } from 'kslop/contract'
import { useSyncExternalStore } from 'react'
import { type Checked, hasDeviceSave } from './standing'

export const API = import.meta.env.VITE_API_BASE ?? API_BASE

export interface Account {
  /** `loading` until the API has answered once. */
  status: 'loading' | 'guest' | 'signed-in' | 'offline'
  user: User | null
  games: Partial<Record<GameId, GameRecord & { checked?: Checked | undefined }>>
}

let account: Account = { status: 'loading', user: null, games: {} }
let revision = 0
const listeners = new Set<() => void>()

export const getAccount = () => account
export const currentUser = (user: User | null) => account.user?.id === user?.id

/** Each listed copy owns its in-flight or completed read until the session or version changes. */
export const saveReads = new Map<GameId, { etag?: string; read?: Promise<CloudSave> }>()

function set(next: Account) {
  for (const id of saveReads.keys()) {
    if (!currentUser(next.user) || account.games[id]?.save?.etag !== next.games[id]?.save?.etag) saveReads.delete(id)
  }
  revision++
  account = next
  for (const notify of listeners) notify()
}

export async function call(path: string, method = 'GET', userId?: string, init: { body?: string; headers?: Record<string, string> } = {}): Promise<Response> {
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

export const setGuest = () => set({ status: 'guest', user: null, games: {} })

export async function refresh(): Promise<void> {
  // A late read must not restore an account after logout or deletion.
  const current = ++revision
  try {
    const session = (await (await call('/auth/session?include=saves')).json()) as SessionWithSaves
    if (current !== revision) return
    if (!session.authenticated) return setGuest()
    const needsCheck = session.games.some((record) => record.save && hasDeviceSave(record.gameId))
    const checked = needsCheck
      ? await import('./check-save').then(({ checkSave }) => Promise.all(session.games.map((record) => checkSave(record, session.user.id))))
      : session.games
    if (current !== revision) return
    set({ status: 'signed-in', user: session.user, games: Object.fromEntries(checked.map((game) => [game.gameId, game])) })
  } catch {
    if (current === revision) set({ status: 'offline', user: null, games: {} })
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
