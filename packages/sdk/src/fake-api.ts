import { type CloudSave, etagOf, type Json, matchTag, type PlayStats, unchangedSince, type Session, type User } from './contract'

const json = (body: unknown, status = 200) => Response.json(body, { status })

/** The API in memory, for the SDK's tests and the storefront's preview. Hand its `fetch` to a client. */
export function createFakeApi(user: User) {
  const saves = new Map<string, CloudSave>()
  const stats = new Map<string, PlayStats>()
  async function makeSave(payload: Json, schemaVersion: number, updatedAt: number) {
    const text = JSON.stringify(payload)
    return { schemaVersion, payload, updatedAt, etag: await etagOf(schemaVersion, text), bytes: new TextEncoder().encode(text).length }
  }
  const api = {
    signedIn: false,
    online: true,
    /** Every request as `METHOD /path`, in order. */
    log: [] as string[],
    saves,
    stats,
    /** Saves as another device would, replacing whatever is there. */
    async store(gameId: string, payload: Json, schemaVersion = 1, updatedAt = Date.now()) {
      const save = await makeSave(payload, schemaVersion, updatedAt)
      saves.set(gameId, save)
      return save
    },
    fetch: async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      const { pathname } = new URL(String(input))
      const method = init.method ?? 'GET'
      api.log.push(`${method} ${pathname}`)
      if (!api.online) throw new TypeError('Failed to fetch')
      const expectedUser = new Headers(init.headers).get('X-Kslop-User')
      if (expectedUser !== null && expectedUser !== user.id) return json({ error: 'signed_out' }, 401)
      if (pathname === '/auth/logout') api.signedIn = false
      if (pathname.startsWith('/auth/')) return json((api.signedIn ? { authenticated: true, user } : { authenticated: false }) satisfies Session)
      if (!api.signedIn) return json({ error: 'signed_out' }, 401)
      const [, , kind, gameId] = pathname.split('/') as [string, string, string, string]
      const body = init.body ? JSON.parse(init.body as string) : undefined
      if (kind === 'stats') {
        const play = { lastPlayedAt: Date.now(), sessions: (stats.get(gameId)?.sessions ?? 0) + 1, summary: body.summary ?? stats.get(gameId)?.summary ?? null }
        stats.set(gameId, play)
        return json(play)
      }
      if (method === 'GET') {
        const stored = saves.get(gameId)
        if (!stored) return new Response(null, { status: 204 })
        const ifNoneMatch = new Headers(init.headers).get('If-None-Match')
        if (unchangedSince(ifNoneMatch, stored.etag)) return new Response(null, { status: 304, headers: { ETag: `"${stored.etag}"` } })
        return Response.json(stored, { status: 200, headers: { ETag: `"${stored.etag}"` } })
      }
      const save = await makeSave(body.payload, body.schemaVersion, Date.now())
      const seen = matchTag(new Headers(init.headers).get('If-Match'))
      const current = saves.get(gameId)
      if (current && current.etag !== save.etag && current.etag !== seen) return json({ error: 'conflict', server: current }, 409)
      if (current?.etag !== save.etag) saves.set(gameId, save)
      const { payload: _, ...info } = saves.get(gameId)!
      return json(info)
    },
  }
  return api
}
