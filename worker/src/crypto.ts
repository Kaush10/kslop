const text = new TextEncoder()

export const base64url = (bytes: Uint8Array) => bytes.toBase64({ alphabet: 'base64url', omitPadding: true })

export const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)))

export const sha256 = async (value: string) =>
  base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(value))))

const hmacKeys = new Map<string, Promise<CryptoKey>>()

const hmacKey = (secret: string) => {
  let key = hmacKeys.get(secret)
  if (!key) {
    key = crypto.subtle.importKey('raw', text.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
    hmacKeys.set(secret, key)
  }
  return key
}

/** `value.signature` */
export async function sign(value: string, secret: string): Promise<string> {
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), text.encode(value))
  return `${value}.${base64url(new Uint8Array(signature))}`
}

/** The value inside a signed token, or undefined when the signature does not match. */
export async function unsign(token: string, secret: string): Promise<string | undefined> {
  const [, value, signature] = token.match(/^([\w-]+)\.([\w-]{43})$/) ?? []
  if (!value || !signature) return undefined
  let bytes: Uint8Array
  try {
    bytes = Uint8Array.fromBase64(signature, { alphabet: 'base64url' })
    if (base64url(bytes) !== signature) return undefined
  } catch {
    return undefined
  }
  return (await crypto.subtle.verify('HMAC', await hmacKey(secret), bytes, text.encode(value))) ? value : undefined
}
