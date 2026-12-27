export interface Env {
  DB: D1Database
  API_ORIGIN: string
  ALLOWED_ORIGINS: string
  SESSION_SECRET: string
  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
  DEV_ALLOW_MOCK_AUTH?: string
}

export interface Config extends Omit<Env, 'ALLOWED_ORIGINS' | 'DEV_ALLOW_MOCK_AUTH'> {
  allowedOrigins: string[]
  /** Off for local http, where browsers drop Secure cookies. */
  secure: boolean
  /** Needs the flag and a loopback API_ORIGIN, so the flag alone does nothing on a deployed Worker. */
  mockAuth: boolean
}

export function readConfig(env: Env): Config {
  const { ALLOWED_ORIGINS, DEV_ALLOW_MOCK_AUTH, ...rest } = env
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  const api = new URL(env.API_ORIGIN)
  const allowedOrigins = ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)
  if (!allowedOrigins.length || allowedOrigins.some((origin) => !/^https?:\/\//.test(origin) || new URL(origin).origin !== origin)) {
    throw new Error('Invalid ALLOWED_ORIGINS')
  }
  return {
    ...rest,
    allowedOrigins,
    secure: api.protocol === 'https:',
    mockAuth: DEV_ALLOW_MOCK_AUTH === '1' && ['localhost', '127.0.0.1'].includes(api.hostname),
  }
}
