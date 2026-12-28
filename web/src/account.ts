import { API_BASE, type GameId, type GameRecord, type SessionWithSaves, type User } from 'kslop/contract'
import { useSyncExternalStore } from 'react'
import { GAMES_BY_ID } from './catalog'
import { type Checked, readDeviceSave } from './standing'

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
let updates: BroadcastChannel | undefined
let onChange: ((prev: Account, next: Account) => void) | undefined

export const getAccount = () => account
export const currentUser = (user: User | null) => account.user?.id === user?.id
export const onAccountChange = (fn: (prev: Account, next: Account) => void) => {
  onChange = fn
}

function set(next: Account) {
  onChange?.(account, next)
  revision++
  account = next
  for (const notify of listeners) notify()
}

export const request = (path: string, init?: RequestInit) =>
  fetch(`${API}${path}`, { credentials: 'include', signal: AbortSignal.timeout(10_000), ...init })

export const notifyWindows = (signedOut?: string) => updates?.postMessage(signedOut)

export const setGuest = () => set({ status: 'guest', user: null, games: {} })

export async function refresh(): Promise<void> {
  // A late read must not restore an account after logout or deletion.
  const current = ++revision
  try {
    const response = await request('/auth/session?include=saves')
    if (!response.ok) throw new Error()
    const session = (await response.json()) as SessionWithSaves
    if (current !== revision) return
    if (!session.authenticated) return setGuest()
    const needsCheck = session.games.some((record) => record.save && readDeviceSave(GAMES_BY_ID[record.gameId]))
    const checked = needsCheck
      ? await import('./check-save').then(({ checkSave }) => Promise.all(session.games.map((record) => checkSave(record, session.user.id))))
      : session.games
    if (current !== revision) return
    set({ status: 'signed-in', user: session.user, games: Object.fromEntries(checked.map((game) => [game.gameId, game])) })
  } catch {
    if (current === revision) set({ status: 'offline', user: null, games: {} })
  }
}

/** Sign-out and cloud edits in another window may leave local storage untouched. */
function subscribe(notify: () => void) {
  if (!updates) {
    try {
      updates = new BroadcastChannel('kslop.account')
      updates.onmessage = ({ data }) => {
        // Drop this account's pending reads before waiting for the session.
        if (data && data === account.user?.id) setGuest()
        void refresh()
      }
    } catch {}
  }
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
    if (!listeners.size) {
      updates?.close()
      updates = undefined
    }
  }
}

export const useAccount = () => useSyncExternalStore(subscribe, getAccount)
