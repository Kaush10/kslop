import { applyD1Migrations, reset } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { vi } from 'vitest'
import worker from '../src/index'

export const API = 'https://kslop-api.kaushrajesh.com'
export const SITE = 'https://kaushrajesh.com'

export async function freshDatabase() {
  await reset()
  await applyD1Migrations(env.DB, env.MIGRATIONS)
}

type Init = { method?: string; body?: unknown; headers?: Record<string, string>; origin?: string | null }

/** Talks to the Worker the way a browser does: keeps cookies, and sends an Origin from scripts but not page loads. */
export class Browser {
  readonly jar = new Map<string, string>()
  lastSetCookie: string[] = []

  constructor(readonly vars: Record<string, string> = {}) {}

  visit(path: string) {
    return this.send(path, { origin: null })
  }

  async send(path: string, { method = 'GET', body, headers = {}, origin = SITE }: Init = {}): Promise<Response> {
    const request = new Request(`${API}${path}`, {
      method,
      headers: {
        ...(this.jar.size && { Cookie: [...this.jar].map(([name, value]) => `${name}=${value}`).join('; ') }),
        ...(origin && { Origin: origin }),
        ...headers,
      },
      ...(body !== undefined && { body: typeof body === 'string' || body instanceof ReadableStream ? body : JSON.stringify(body) }),
    })
    const response = await worker.fetch(request, { ...env, ...this.vars })
    this.lastSetCookie = response.headers.getSetCookie()
    for (const line of this.lastSetCookie) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/)!
      if (/Max-Age=0/.test(line)) this.jar.delete(name!)
      else this.jar.set(name!, value!)
    }
    return response
  }
}

const base64url = (text: string) => btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

export const PLAYER = { sub: 'google-1', email: 'player@example.test', name: 'Player One', picture: 'https://example.test/a.png' }

/** Stands in for Google's token endpoint, and like Google it only answers a verifier that matches the challenge. */
export function fakeGoogle(claims: Record<string, unknown> = {}) {
  const google = {
    challenge: '',
    requests: [] as URLSearchParams[],
  }
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (input !== 'https://oauth2.googleapis.com/token') throw new Error(`Unexpected request to ${input}`)
    const form = init!.body as URLSearchParams
    google.requests.push(form)
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(form.get('code_verifier')!))
    const challenge = base64url(String.fromCharCode(...new Uint8Array(digest)))
    if (challenge !== google.challenge) return Response.json({ error: 'invalid_grant' }, { status: 400 })
    const payload = { iss: 'https://accounts.google.com', aud: 'client-id', exp: Date.now() / 1000 + 3600, ...PLAYER, ...claims }
    return Response.json({ id_token: `e30.${base64url(JSON.stringify(payload))}.c2ln` })
  })
  return google
}

/** Goes through Google and back. Returns the callback's response. */
export async function signIn(browser: Browser, returnTo = `${SITE}/kslop/`, claims?: Record<string, unknown>) {
  const google = fakeGoogle(claims)
  const start = await browser.visit(`/auth/google/start?return_to=${encodeURIComponent(returnTo)}`)
  const consent = new URL(start.headers.get('Location')!)
  google.challenge = consent.searchParams.get('code_challenge')!
  const response = await browser.visit(`/auth/google/callback?code=abc&state=${consent.searchParams.get('state')}`)
  return { response, consent, google }
}
