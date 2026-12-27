import type { CloudSave, GameId, SaveInfo, User } from 'kslop/contract'
import { API, call, currentUser, getAccount, refresh, setGuest } from './account'

let signInNotice: string | null | undefined

/** What the API said when a sign-in came back without a session. Read once, then gone from the address bar. */
export function signInResult(): string | null {
  if (signInNotice === undefined) {
    signInNotice = new URLSearchParams(location.search).get('signin')
    if (signInNotice) history.replaceState(history.state, '', location.pathname + location.hash)
  }
  return signInNotice
}

const saveCache = new Map<GameId, { userId: string; save: CloudSave }>()

export const signInUrl = (kind: 'google' | 'mock') => `${API}/auth/${kind}/start?return_to=${encodeURIComponent(location.origin + location.pathname + location.hash)}`

export async function signOut(userId: string): Promise<void> {
  await call('/auth/logout', 'POST', userId)
  if (getAccount().user?.id === userId) {
    saveCache.clear()
    setGuest()
  }
}

export async function deleteAccount(userId: string): Promise<void> {
  await call('/api/account', 'DELETE', userId)
  if (getAccount().user?.id === userId) {
    saveCache.clear()
    setGuest()
  }
}

async function readCloud(id: GameId, user: User, etag?: string): Promise<CloudSave> {
  const save = (await (await call(`/api/saves/${id}`, 'GET', user.id)).json()) as CloudSave
  if (!currentUser(user) || (etag && save.etag !== etag)) throw new Error('Save changed')
  saveCache.set(id, { userId: user.id, save })
  return save
}

/** Reads of a listed copy that are still on their way. */
const reading = new Map<string, Promise<CloudSave>>()

/** Inspection can reuse the listed copy, or the answer already on its way. A restore rechecks both the session and the save on the server. */
export async function fetchSave(id: GameId, etag?: string): Promise<CloudSave> {
  const user = getAccount().user!
  if (!etag) return readCloud(id, user)
  const cached = saveCache.get(id)
  if (cached && cached.userId === user.id && cached.save.etag === etag) return cached.save
  const key = `${user.id} ${id} ${etag}`
  let read = reading.get(key)
  if (!read) {
    read = readCloud(id, user, etag).finally(() => reading.delete(key))
    reading.set(key, read)
  }
  return read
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
    if (getAccount().user?.id === userId) {
      saveCache.delete(id)
      await refresh()
    }
  }
}
