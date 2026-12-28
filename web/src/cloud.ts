import type { CloudSave, GameId, SaveInfo } from 'kslop/contract'
import { API, call, getAccount, onAccountChange, refresh, setGuest } from './account'

/** Each listed copy owns its in-flight or completed read until the session or version changes. */
const saveReads = new Map<GameId, { etag?: string; read?: Promise<CloudSave | null> }>()

onAccountChange((prev, next) => {
  for (const id of saveReads.keys()) {
    if (prev.user?.id !== next.user?.id || prev.games[id]?.save?.etag !== next.games[id]?.save?.etag) saveReads.delete(id)
  }
})

let signInNotice: string | null | undefined

/** What the API said when a sign-in came back without a session. Read once, then gone from the address bar. */
export function signInResult(): string | null {
  if (signInNotice === undefined) {
    signInNotice = new URLSearchParams(location.search).get('signin')
    if (signInNotice) history.replaceState(history.state, '', location.pathname + location.hash)
  }
  return signInNotice
}

export const signInUrl = (kind: 'google' | 'mock') => `${API}/auth/${kind}/start?return_to=${encodeURIComponent(location.origin + location.pathname + location.hash)}`

export async function signOut(userId: string): Promise<void> {
  await call('/auth/logout', 'POST', userId)
  if (getAccount().user?.id === userId) setGuest()
}

export async function deleteAccount(userId: string): Promise<void> {
  await call('/api/account', 'DELETE', userId)
  if (getAccount().user?.id === userId) setGuest()
}

/** Inspection shares a read. A restore always checks the session and save on the server. */
export function fetchSave(id: GameId): Promise<CloudSave | null>
export function fetchSave(id: GameId, etag: string): Promise<CloudSave>
export async function fetchSave(id: GameId, etag?: string): Promise<CloudSave | null> {
  const { user } = getAccount()
  if (!user) throw new Error('Save changed')
  let copy = saveReads.get(id)
  if (!copy || (etag && copy.etag && copy.etag !== etag)) {
    copy = {}
    saveReads.set(id, copy)
  }
  const read = async () => {
    const response = await call(`/api/saves/${id}`, 'GET', user.id)
    return response.status === 204 ? null : (await response.json()) as CloudSave
  }
  if (etag) copy.etag = etag
  const request = etag ? (copy.read ??= read()) : read()
  try {
    const save = await request
    if (saveReads.get(id) !== copy) throw new Error('Save changed')
    if (copy.etag && save?.etag !== copy.etag) saveReads.delete(id)
    if (etag && save?.etag !== etag) throw new Error('Save changed')
    return save
  } catch (error) {
    if (copy.read === request) delete copy.read
    throw error
  }
}

/** Replaces the cloud save named by its etag, or creates the first one. Null when the cloud holds some other save. */
export async function putSave(id: GameId, userId: string, body: string, replacing?: string): Promise<SaveInfo | null> {
  const response = await call(`/api/saves/${id}`, 'PUT', userId, {
    body,
    headers: { 'Content-Type': 'application/json', ...(replacing && { 'If-Match': `"${replacing}"` }) },
  })
  if (getAccount().user?.id === userId) saveReads.delete(id)
  return response.status === 409 ? null : ((await response.json()) as SaveInfo)
}

export async function deleteSave(id: GameId, userId: string, etag: string): Promise<void> {
  try {
    await call(`/api/saves/${id}`, 'DELETE', userId, { headers: { 'If-Match': `"${etag}"` } })
  } finally {
    if (getAccount().user?.id === userId) {
      saveReads.delete(id)
      await refresh()
    }
  }
}
