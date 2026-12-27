import { parseJson } from 'kslop/contract'

/** Thrown anywhere in a handler. The entry point turns it into a JSON response. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: { error: string; [key: string]: unknown },
  ) {
    super(body.error)
  }
}

export const json = (body: unknown, status = 200, headers: HeadersInit = {}) => {
  const response = Response.json(body, { status, headers })
  response.headers.set('Cache-Control', 'no-store')
  return response
}

export const redirect = (to: string, cookies: string[] = []) => {
  const headers = new Headers({ Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  for (const cookie of cookies) headers.append('Set-Cookie', cookie)
  return new Response(null, { status: 302, headers })
}

/** Reads a JSON object and stops as soon as the body passes `limit`, whatever Content-Length claims. */
export async function readJson(request: Request, limit: number): Promise<Record<string, unknown>> {
  const chunks: Uint8Array[] = []
  let size = 0
  if (request.body) {
    for await (const chunk of request.body as ReadableStream<Uint8Array>) {
      size += chunk.byteLength
      if (size > limit) throw new HttpError(413, { error: 'too_large', limit })
      chunks.push(chunk)
    }
  }
  let bytes: Uint8Array
  if (chunks.length === 0) bytes = new Uint8Array(0)
  else if (chunks.length === 1) bytes = chunks[0]!
  else {
    bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
  }
  try {
    const value = parseJson(bytes)
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    // Falls through to the same answer as any other body that is not an object.
  }
  throw new HttpError(400, { error: 'bad_json' })
}

export function readCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return undefined
}
