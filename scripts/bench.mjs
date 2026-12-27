import { build } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { gzipSync } from 'node:zlib'

const ROOT = process.cwd()

const makeNightline = (withGhost) => ({
  version: 2,
  quality: 1,
  native4K: false,
  camera: 'close',
  volume: 0.7,
  music: 0.5,
  metric: false,
  autoGas: false,
  track: 'lsd',
  car: 'gt90',
  best: {
    score: 98400,
    combo: 14,
    topMph: 184,
    miles: 38.4,
    ...(withGhost ? { replay: { samples: Array.from({ length: 12000 }, (_, i) => [i * 16, i * 0.5, (i % 7) - 3]) } } : {}),
  },
  career: {
    credits: 45200,
    stars: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`dist-${i}`, (i % 3) + 1])),
    history: Array.from({ length: 400 }, (_, i) => ({ run: i, score: 1000 + i * 37, dist: `dist-${i % 16}`, clean: i % 2 === 0 })),
  },
})

const makeWirt = () => ({
  mute: false,
  best: { 1: 41.2, 2: 58.03, 3: 44.1, 4: 51.9, 5: 39.8, 6: 62.4, 7: 48.0, 8: 55.1 },
  scores: { 1: 1200, 2: 980, 3: 1450, 4: 1110, 5: 1600, 6: 890, 7: 1320, 8: 1040 },
  trials: { 1: 3, 2: 2, 3: 3, 4: 2, 5: 3, 6: 1, 7: 2, 8: 2 },
  tapes: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [String(i + 1), 'A'.repeat(14_000)])),
  splits: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [String(i + 1), Array.from({ length: 40 }, (_, j) => j * 1.25)])),
})

const makeFuhdev = () => ({
  'fuhdev.ride.v1': { route: 4, crew: Array.from({ length: 60 }, (_, i) => ({ id: i, lvl: (i % 9) + 1, hype: i * 12 })) },
  'fuhdev.ride.v1.2': { route: 7, crew: Array.from({ length: 60 }, (_, i) => ({ id: i, lvl: (i % 9) + 1, hype: i * 15 })) },
  'fuhdev.ride.v1.3': { route: 2, crew: Array.from({ length: 40 }, (_, i) => ({ id: i, lvl: 1, hype: i * 5 })) },
  'fuhdev.slot': 1,
})

const makeCyberworlds = () =>
  Object.fromEntries(
    ['zenith', 'forge', 'conduit', 'continuum', 'spire', 'veil', 'nexus'].map((w, i) => [
      w,
      { awakened: i < 5, act: i + 1, beacons: Array.from({ length: 50 }, (_, j) => ({ id: j, lit: j <= i * 7 })) },
    ]),
  )

async function bench(name, fn, warmup = 5, iters = 40) {
  for (let i = 0; i < warmup; i++) await fn(i)
  const samples = []
  for (let i = 0; i < iters; i++) {
    const t0 = performance.now()
    await fn(i + warmup)
    samples.push(performance.now() - t0)
  }
  samples.sort((a, b) => a - b)
  const p50 = samples[Math.floor(samples.length * 0.5)]
  const p95 = samples[Math.floor(samples.length * 0.95)]
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length
  console.log(`${name.padEnd(50)} p50=${p50.toFixed(3)}ms  mean=${mean.toFixed(3)}ms  p95=${p95.toFixed(3)}ms`)
}

// 1. Bundle sizes (when built)
console.log('=== 1. BUNDLE SIZES ===')
for (const [label, dir, filter] of [
  ['SDK', join(ROOT, 'packages/sdk/dist'), (f) => f.endsWith('.js')],
  ['Web', join(ROOT, 'web/dist/assets'), (f) => f.endsWith('.js') || f.endsWith('.css')],
]) {
  if (!existsSync(dir)) {
    console.log(`${label}: not built yet (run npm run build)`)
    continue
  }
  for (const name of readdirSync(dir).filter(filter).sort()) {
    const buf = readFileSync(join(dir, name))
    const gz = gzipSync(buf, { level: 9 }).length
    console.log(`${`${label} ${name}`.padEnd(50)} raw=${(buf.length / 1024).toFixed(2).padStart(7)} KiB  gz9=${(gz / 1024).toFixed(2).padStart(6)} KiB`)
  }
}

// 2. Worker (real Miniflare + D1 dispatchFetch)
console.log('\n=== 2. WORKER (MINIFLARE + D1) ===')
const alias = {
  'kslop/contract': join(ROOT, 'packages/sdk/src/contract.ts'),
  'kslop/progress': join(ROOT, 'packages/sdk/src/progress.ts'),
  'kslop/storage': join(ROOT, 'packages/sdk/src/storage.ts'),
  'kslop/fake-api': join(ROOT, 'packages/sdk/src/fake-api.ts'),
  kslop: join(ROOT, 'packages/sdk/src/kslop.ts'),
}
const { outputFiles } = await build({
  entryPoints: [join(ROOT, 'worker/src/index.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  alias,
})
const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: outputFiles[0].text,
    compatibilityDate: '2026-12-01',
    bindings: {
      SESSION_SECRET: 'bench-secret-key',
      GOOGLE_CLIENT_ID: 'bench',
      GOOGLE_CLIENT_SECRET: 'bench',
      API_ORIGIN: 'http://localhost:8787',
      ALLOWED_ORIGINS: 'http://localhost:4173',
      DEV_ALLOW_MOCK_AUTH: '1',
    },
    d1Databases: ['DB'],
  }),
)
try {
  const db = await mf.getD1Database('DB')
  for (const file of readdirSync(join(ROOT, 'worker/migrations')).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(ROOT, 'worker/migrations', file), 'utf8')
    const stmts = sql.split(/;\s*(?:\n|$)/).map((s) => s.replace(/^--.*$/gm, '').trim()).filter(Boolean)
    await db.batch(stmts.map((s) => db.prepare(s)))
  }
  const start = await mf.dispatchFetch('http://localhost:8787/auth/mock/start?as=bench', { redirect: 'manual' })
  const cookie = start.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('kslop_session='))
  const headers = { Cookie: cookie, Origin: 'http://localhost:4173', 'Content-Type': 'application/json' }
  const seed = async (game, payload, schemaVersion) => {
    const r = await mf.dispatchFetch(`http://localhost:8787/api/saves/${game}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ schemaVersion, payload }),
    })
    if (!r.ok) throw new Error(`seed ${game}: ${r.status}`)
    return await r.json()
  }
  const nlObj = makeNightline(false)
  const wirtObj = makeWirt()
  let nlInfo = await seed('nightline-90', nlObj, 2)
  let wirtInfo = await seed('wirt-dash', wirtObj, 3)
  await seed('fuhdev', makeFuhdev(), 8)
  await seed('cyberworlds', makeCyberworlds(), 1)

  await bench('Worker GET /auth/session?include=saves (4 saves)', async () => {
    const r = await mf.dispatchFetch('http://localhost:8787/auth/session?include=saves', { headers: { Cookie: cookie, Origin: 'http://localhost:4173' } })
    await r.text()
  }, 6, 50)

  await bench('Worker GET /api/saves (4 large saves)', async () => {
    const r = await mf.dispatchFetch('http://localhost:8787/api/saves', { headers: { Cookie: cookie, Origin: 'http://localhost:4173' } })
    await r.text()
  }, 6, 50)

  await bench('Worker GET /api/saves/wirt-dash (304 hit)', async () => {
    const r = await mf.dispatchFetch('http://localhost:8787/api/saves/wirt-dash', {
      headers: { Cookie: cookie, Origin: 'http://localhost:4173', 'If-None-Match': `"${wirtInfo.etag}"` },
    })
    if (r.status !== 304) throw new Error(`expected 304, got ${r.status}`)
  }, 6, 50)

  await bench('Worker GET /api/saves/wirt-dash (200, 111 KiB)', async () => {
    const r = await mf.dispatchFetch('http://localhost:8787/api/saves/wirt-dash', {
      headers: { Cookie: cookie, Origin: 'http://localhost:4173', 'If-None-Match': '"stale"' },
    })
    await r.text()
  }, 6, 50)

  await db.prepare('DELETE FROM rate_limits').run()
  await bench('Worker PUT /api/saves/nightline-90 (200)', async (i) => {
    if (i % 20 === 0) await db.prepare('DELETE FROM rate_limits').run()
    const body = JSON.stringify({ schemaVersion: 2, payload: { ...nlObj, career: { ...nlObj.career, credits: i + 1 } } })
    const r = await mf.dispatchFetch('http://localhost:8787/api/saves/nightline-90', {
      method: 'PUT',
      headers: { ...headers, 'If-Match': `"${nlInfo.etag}"` },
      body,
    })
    if (r.status !== 200) throw new Error(`expected 200, got ${r.status}`)
    nlInfo = await r.json()
  }, 4, 25)

  await db.prepare('DELETE FROM rate_limits').run()
  const staleBody = JSON.stringify({ schemaVersion: 3, payload: { ...wirtObj, legacyTrack: 1 } })
  await bench('Worker PUT /api/saves/wirt-dash (409 conflict)', async (i) => {
    if (i % 20 === 0) await db.prepare('DELETE FROM rate_limits').run()
    const r = await mf.dispatchFetch('http://localhost:8787/api/saves/wirt-dash', {
      method: 'PUT',
      headers: { ...headers, 'If-Match': '"stale"' },
      body: staleBody,
    })
    if (r.status !== 409) throw new Error(`expected 409, got ${r.status}`)
    await r.text()
  }, 4, 25)
} finally {
  await mf.dispose()
}

// 3 & 4. Contract, SDK & Web hot paths (bundled in-place into node_modules/.cache and removed on exit)
const cacheDir = join(ROOT, 'node_modules/.cache')
mkdirSync(cacheDir, { recursive: true })
const clientBenchFile = join(cacheDir, 'kslop-client-bench.mjs')
const clientSrc = `
import { performance } from 'node:perf_hooks'
import { etagOf, parseJson } from 'kslop/contract'
import { createFakeApi } from 'kslop/fake-api'
import { createKslopClient } from 'kslop'
import { noteKey } from 'kslop/storage'
import { GAMES } from './web/src/catalog.ts'
import { allStandings, cloudText, verifySave } from './web/src/standing.ts'
import { readBundle } from './web/src/BundlePanel.tsx'
import { importBackups } from './web/src/sync.ts'
import { refresh } from './web/src/account.ts'

const store = globalThis.__benchStore
const makeNightline = ${makeNightline.toString()}
const makeWirt = ${makeWirt.toString()}
const makeFuhdev = ${makeFuhdev.toString()}
const makeCyberworlds = ${makeCyberworlds.toString()}
const bench = ${bench.toString()}

const wirtObj = makeWirt()
const wirtJson = JSON.stringify(wirtObj)
const wirtBuf = new TextEncoder().encode(wirtJson).buffer
const bundleObj = {
  exportedAt: '2026-12-25T10:30:00.000Z',
  saves: {
    'nightline-90': { source: 'device', save: makeNightline(true) },
    'wirt-dash': { source: 'cloud', save: wirtObj },
    fuhdev: { source: 'device', save: makeFuhdev() },
    cyberworlds: { source: 'cloud', save: makeCyberworlds() },
  },
}
const bundleJson = JSON.stringify(bundleObj)
const bundleBuf = new TextEncoder().encode(bundleJson).buffer

console.log('\\n=== 3. CONTRACT & SDK HOT PATHS ===')
await bench('parseJson (111 KiB wirt-dash save)', () => parseJson(wirtBuf), 10, 60)
await bench('parseJson (341 KiB 4-game bundle)', () => parseJson(bundleBuf), 5, 40)
await bench('etagOf (111 KiB wirt-dash save)', () => etagOf(3, wirtJson), 10, 60)

const fakeApi = createFakeApi({ id: 'u1', name: 'Bench', email: 'b@example.test', avatarUrl: null })
fakeApi.signedIn = true
const sdkClient = createKslopClient({ gameId: 'wirt-dash', schemaVersion: 3, localStorageKey: 'bench-wirt', fetch: fakeApi.fetch, onCloudSave() {} })
sdkClient.save(wirtObj)
await sdkClient.sync()
await bench('SDK getSession() 304 hit (111 KiB save)', () => sdkClient.getSession(), 10, 60)
await bench('SDK save() + sync() write (111 KiB save)', async (i) => {
  sdkClient.save({ ...wirtObj, scores: { ...wirtObj.scores, 1: 1200 + i } })
  await sdkClient.sync()
}, 5, 30)
sdkClient.destroy()

console.log('\\n=== 4. WEB HOT PATHS ===')
store.clear()
store.set('nightline90', JSON.stringify(makeNightline(true)))
store.set('night-shift.set.3', wirtJson)
store.set('cyberworlds.journey', JSON.stringify(makeCyberworlds()))
const fuh = makeFuhdev()
for (const [k, v] of Object.entries(fuh)) store.set(k, JSON.stringify(v))

const nlClean = Object.fromEntries(Object.entries(makeNightline(false)).filter(([k]) => !GAMES.find((g) => g.id === 'nightline-90').isSetting(k)))
const nlJson = JSON.stringify(nlClean)
const cwJson = JSON.stringify(makeCyberworlds())
const wirtCloud = cloudText(GAMES.find((g) => g.id === 'wirt-dash'), { text: wirtJson, bytes: wirtBuf.byteLength, progress: null, owner: null })
const fuhJson = JSON.stringify(fuh)
const records = [
  { gameId: 'nightline-90', save: { schemaVersion: 2, updatedAt: Date.now(), etag: await etagOf(2, nlJson), bytes: nlJson.length, progress: { label: '32 of 48 stars', progress: 32 / 48 } }, stats: null },
  { gameId: 'wirt-dash', save: { schemaVersion: 3, updatedAt: Date.now(), etag: await etagOf(3, wirtCloud), bytes: wirtCloud.length, progress: { label: '8 of 10 tracks', progress: 0.8 } }, stats: null },
  { gameId: 'fuhdev', save: { schemaVersion: 8, updatedAt: Date.now(), etag: await etagOf(8, fuhJson), bytes: fuhJson.length, progress: { label: 'Line 8 of 10', progress: 0.7 } }, stats: null },
  { gameId: 'cyberworlds', save: { schemaVersion: 1, updatedAt: Date.now(), etag: await etagOf(1, cwJson), bytes: cwJson.length, progress: { label: '5 of 7 worlds', progress: 5 / 7 } }, stats: null },
]
const accountState = {
  status: 'signed-in',
  user: { id: 'u1', name: 'Bench', email: 'b@example.test', avatarUrl: null },
  games: Object.fromEntries((await Promise.all(records.map(verifySave))).map((r) => [r.gameId, r])),
}
await bench('Web verifySave x4 (all 4 large saves)', () => Promise.all(records.map(verifySave)), 5, 30)
await bench('Web allStandings(account) (all 4 large saves)', () => allStandings(accountState), 5, 40)

const bundleFile = new File([bundleJson], 'kslop-saves-bench.json', { type: 'application/json' })
await bench('Web readBundle (4-game 341 KiB bundle)', async () => {
  const res = await readBundle(bundleFile)
  if (typeof res === 'string') throw new Error(res)
}, 5, 30)

globalThis.fetch = async () => Response.json({ authenticated: false })
await refresh()
const parsedBundle = await readBundle(bundleFile)
const backups = parsedBundle.entries.map((e) => e.read)
const guestAcct = { status: 'guest', user: null, games: {} }
await bench('Web importBackups (4-game commit)', async () => {
  const ok = await importBackups(backups, null, allStandings(guestAcct))
  if (!ok) throw new Error('expected true')
}, 3, 25)

const origSet = localStorage.setItem
const failKey = noteKey('fuhdev.ride.v1')
await bench('Web importBackups (4-game reverse rollback)', async () => {
  const standings = allStandings(guestAcct)
  localStorage.setItem = (k, v) => {
    if (k === failKey) throw new DOMException('full', 'QuotaExceededError')
    origSet(k, v)
  }
  try {
    await importBackups(backups, null, standings)
    throw new Error('expected rollback')
  } catch (e) {
    if (!(e instanceof DOMException)) throw e
  } finally {
    localStorage.setItem = origSet
  }
}, 3, 25)
`

const setupBanner = `
const __benchStore = new Map();
Object.assign(globalThis, {
  __benchStore,
  localStorage: {
    getItem: (k) => __benchStore.get(k) ?? null,
    setItem: (k, v) => __benchStore.set(k, v),
    removeItem: (k) => __benchStore.delete(k),
    clear: () => __benchStore.clear(),
  },
  document: { visibilityState: 'visible' },
  location: new URL('https://kaushrajesh.com/kslop/'),
  history: { state: null, replaceState() {}, pushState() {}, back() {} },
  matchMedia: () => ({ matches: false }),
  addEventListener: () => {},
  removeEventListener: () => {},
});
`

try {
  await build({
    stdin: { contents: clientSrc, resolveDir: ROOT, loader: 'ts' },
    bundle: true,
    outfile: clientBenchFile,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    banner: { js: setupBanner },
    loader: { '.svg': 'dataurl' },
    define: { 'import.meta.env.BASE_URL': '"/kslop/"', 'import.meta.env.VITE_API_BASE': 'undefined', 'import.meta.env.VITE_MOCK_AUTH': 'undefined' },
    alias,
  })
  execFileSync(process.execPath, [clientBenchFile], { stdio: 'inherit' })
} finally {
  rmSync(clientBenchFile, { force: true })
}
