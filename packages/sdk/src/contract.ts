/** What the API and its clients agree on. The Worker, the SDK and the storefront all import it from here. */

export * from './contract-core'

/** The largest request body `PUT /api/saves/:gameId` takes. */
export const MAX_SAVE_BYTES = 256 * 1024

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
// Only exponents or 309+ digit integers can overflow IEEE-754 doubles to ±Infinity in valid JSON.
const MAY_OVERFLOW = /\d[eE][+-]?\d|\d{309}/

/**
 * Names a save by its contents: base64url SHA-256 of the schema version, a newline and the compact JSON. The client can
 * work it out too, which is how it tells whether this device has changed since the last sync.
 */
export async function etagOf(schemaVersion: number, payloadJson: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${schemaVersion}\n${payloadJson}`))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

/** A write must name one exact copy. Reads also accept weak validators and lists. */
export const matchTag = (header: string | null) => header?.match(/^"([\w-]+)"$/)?.[1] ?? null
export const unchangedSince = (header: string | null, etag: string) =>
  header === '*' || !!header?.split(',').some((part) => matchTag(part.trim().replace(/^W\//, '')) === etag)

/** Reject damaged UTF-8 and numbers that JSON.stringify would silently turn into null. */
export function parseJson(bytes: BufferSource): unknown {
  const text = decoder.decode(bytes)
  if (!MAY_OVERFLOW.test(text)) return JSON.parse(text)
  return JSON.parse(text, (_, field) => {
    if (typeof field === 'number' && !Number.isFinite(field)) throw new SyntaxError()
    return field
  })
}
