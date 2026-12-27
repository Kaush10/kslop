import { build } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { gzipSync } from 'node:zlib'

const ROOT = process.cwd()
const compareIdx = process.argv.indexOf('--compare')
const COMPARE_REF = compareIdx !== -1 ? (process.argv[compareIdx + 1] ?? 'origin/main') : null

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

const aliasFor = (dir) => ({
  'kslop/contract': join(dir, 'packages/sdk/src/contract.ts'),
  'kslop/progress': join(dir, 'packages/sdk/src/progress.ts'),
  'kslop/storage': join(dir, 'packages/sdk/src/storage.ts'),
  'kslop/fake-api': join(dir, 'packages/sdk/src/fake-api.ts'),
  kslop: join(dir, 'packages/sdk/src/kslop.ts'),
})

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

const cssInlinePlugin = {
  name: 'css-inline',
  setup(build) {
    build.onResolve({ filter: /\.css\?inline$/ }, (args) => ({
      path: join(args.resolveDir, args.path.replace(/\?inline$/, '')),
      namespace: 'css-inline',
    }))
    build.onLoad({ filter: /.*/, namespace: 'css-inline' }, (args) => ({
      contents: readFileSync(args.path, 'utf8'),
      loader: 'text',
    }))
  },
}

async function buildHotpathBundle(srcDir, outFile) {
  const hasCheckSave = existsSync(join(srcDir, 'web/src/check-save.ts'))
  const hasCheck = existsSync(join(srcDir, 'web/src/check.ts'))
  const hasNav = existsSync(join(srcDir, 'web/src/nav.ts'))
  const hasDiff = existsSync(join(srcDir, 'web/src/Diff.tsx'))
  const hasExactInStanding = readFileSync(join(srcDir, 'web/src/standing.ts'), 'utf8').includes('export const exact')
  const checkImport = hasCheckSave
    ? `import { checkSave } from './web/src/check-save.ts'\nimport { cloudText } from './web/src/check.ts'`
    : hasCheck
      ? `import { checkSave, cloudText } from './web/src/check.ts'`
      : `import { checkSave, cloudText } from './web/src/standing.ts'`
  const navImport = hasNav
    ? `import { distance, moveFocus, moveToEnd } from './web/src/nav.ts'`
    : `import { distance, listenForKeys, moveFocus } from './web/src/focus.ts'`
  const diffImport = hasDiff ? `import { changes } from './web/src/Diff.tsx'` : ''
  const exactImport = hasExactInStanding
    ? `import { ago, allStandings, exact, readDeviceSave } from './web/src/standing.ts'`
    : `import { ago, allStandings, readDeviceSave } from './web/src/standing.ts'\nimport { exact } from './web/src/export.ts'`
  const contents = `
import { etagOf } from 'kslop/contract'
import { noteKey } from 'kslop/storage'
import { GAMES } from './web/src/catalog.ts'
import { lastPlayed } from './web/src/Activity.tsx'
import { readBundle } from './web/src/BundlePanel.tsx'
import { check, importBackups } from './web/src/sync.ts'
import { refresh } from './web/src/account.ts'
${exactImport}
${checkImport}
${navImport}
${diffImport}
export { GAMES, ago, allStandings, check, checkSave, cloudText, distance, etagOf, exact, importBackups, lastPlayed, moveFocus, noteKey, readBundle, readDeviceSave, refresh ${hasNav ? ', moveToEnd' : ', listenForKeys'} ${hasDiff ? ', changes' : ''} }
`
  await build({
    stdin: { contents, resolveDir: srcDir, loader: 'ts' },
    bundle: true,
    outfile: outFile,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    packages: 'external',
    plugins: [cssInlinePlugin],
    loader: { '.svg': 'dataurl' },
    define: { 'import.meta.env.BASE_URL': '"/kslop/"', 'import.meta.env.VITE_API_BASE': 'undefined', 'import.meta.env.VITE_MOCK_AUTH': 'undefined' },
    alias: aliasFor(srcDir),
  })
}

/** Minimal synthetic DOM grid for repeatable spatial-lookup benchmarking (`moveFocus` / `distance`) with rect-read counting. */
function makeFocusDom() {
  class FakeElement {
    constructor(attrs, rect, group, pane) {
      this.attrs = attrs
      this.rect = rect
      this.group = group
      this.pane = pane
      this.focused = false
    }
    checkVisibility() {
      return true
    }
    getBoundingClientRect() {
      FakeElement.rectReads++
      return this.rect
    }
    closest(sel) {
      if (sel === '[data-group]') return this.group
      if (sel === '[data-panes]') return this.pane
      return null
    }
    focus() {
      doc.activeElement = this
    }
    contains(other) {
      return other === this
    }
  }
  FakeElement.rectReads = 0

  class FakeGroup {
    constructor(nodes) {
      this.nodes = nodes
      this.entry = nodes[0] ?? null
    }
    querySelector(sel) {
      if (sel === '[data-entry]') return this.entry
      return null
    }
    querySelectorAll() {
      return this.nodes
    }
    contains(node) {
      return this.nodes.includes(node)
    }
  }

  const pane = {
    nodes: [],
    contains(node) {
      return this.nodes.includes(node)
    },
  }

  // 4 groups x 6 controls = 24 controls laid out in realistic topbar / hero / shelf / activity rows + side panes.
  const groups = []
  const all = []
  for (let g = 0; g < 4; g++) {
    const grp = new FakeGroup([])
    for (let c = 0; c < 6; c++) {
      const rect = { left: c * 180 + 20, top: g * 140 + 20, right: c * 180 + 160, bottom: g * 140 + 90 }
      const el = new FakeElement({ id: `g${g}-c${c}` }, rect, grp, g >= 2 ? pane : null)
      grp.nodes.push(el)
      all.push(el)
      if (g >= 2) pane.nodes.push(el)
    }
    grp.entry = grp.nodes[0]
    groups.push(grp)
  }

  const doc = {
    visibilityState: 'visible',
    activeElement: all[0],
    querySelector(sel) {
      if (sel === 'dialog[open]') return null
      if (sel === '[data-first]') return all[12]
      return null
    },
    querySelectorAll() {
      return all
    },
  }
  return { FakeElement, all, doc }
}

async function runInterleavedCompare(ref) {
  const cacheDir = join(ROOT, 'node_modules/.cache/kslop-compare')
  const baseDir = join(cacheDir, 'base')
  rmSync(cacheDir, { recursive: true, force: true })
  mkdirSync(baseDir, { recursive: true })
  try {
    execFileSync('sh', ['-c', `git archive ${ref} | tar -x -C "${baseDir}"`], { cwd: ROOT, stdio: 'pipe' })
    const baseBundle = join(cacheDir, 'base.mjs')
    const headBundle = join(cacheDir, 'head.mjs')
    await Promise.all([buildHotpathBundle(baseDir, baseBundle), buildHotpathBundle(ROOT, headBundle)])

    // Install shared environment before loading bundles.
    const store = new Map()
    const { FakeElement, all: domNodes, doc } = makeFocusDom()
    const keyHandlers = new Set()
    Object.assign(globalThis, {
      HTMLElement: FakeElement,
      localStorage: {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => store.set(k, v),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
      },
      document: doc,
      location: new URL('https://kaushrajesh.com/kslop/'),
      history: { state: null, replaceState() {}, pushState() {}, back() {} },
      matchMedia: () => ({ matches: false }),
      addEventListener: (type, fn) => {
        if (type === 'keydown') keyHandlers.add(fn)
      },
      removeEventListener: (type, fn) => {
        if (type === 'keydown') keyHandlers.delete(fn)
      },
    })

    const baseMod = await import(baseBundle)
    const headMod = await import(headBundle)

    // Deterministic dataset shared identically by A and B.
    const NOW = Date.UTC(2026, 11, 25, 12, 0, 0)
    const nlGhost = makeNightline(true)
    const wirtObj = makeWirt()
    const wirtJson = JSON.stringify(wirtObj)
    const fuhObj = makeFuhdev()
    const cwObj = makeCyberworlds()
    const cwJson = JSON.stringify(cwObj)
    const fuhJson = JSON.stringify(fuhObj)

    const seedStore = (mod) => {
      store.clear()
      store.set('nightline90', JSON.stringify(nlGhost))
      store.set('night-shift.set.3', wirtJson)
      store.set('cyberworlds.journey', cwJson)
      for (const [k, v] of Object.entries(fuhObj)) store.set(k, JSON.stringify(v))
      store.set('kslop.play.nightline-90', JSON.stringify({ lastPlayedAt: NOW - 12 * 60_000, sessions: 5, summary: { label: '32 of 48 stars', progress: 32 / 48 } }))
      store.set('kslop.play.wirt-dash', JSON.stringify({ lastPlayedAt: NOW - 3 * 3_600_000, sessions: 9, summary: { label: '8 of 10 tracks', progress: 0.8 } }))
      store.set('kslop.play.fuhdev', JSON.stringify({ lastPlayedAt: NOW - 26 * 3_600_000, sessions: 4, summary: { label: 'Line 8 of 10', progress: 0.7 } }))
      store.set('kslop.launched.cyberworlds', String(NOW - 5 * 60_000))
      // Seed notes so checkSave exercises synced, device-newer, cloud-newer, and apart paths.
      const games = Object.fromEntries(mod.GAMES.map((g) => [g.id, g]))
      return games
    }

    const gamesBase = seedStore(baseMod)
    const nlCloud = baseMod.cloudText(gamesBase['nightline-90'], baseMod.readDeviceSave(gamesBase['nightline-90']))
    const wirtCloud = baseMod.cloudText(gamesBase['wirt-dash'], baseMod.readDeviceSave(gamesBase['wirt-dash']))
    const nlTag = await baseMod.etagOf(2, nlCloud)
    const wirtTag = await baseMod.etagOf(3, wirtCloud)
    const fuhTag = await baseMod.etagOf(8, fuhJson)
    const cwTag = await baseMod.etagOf(1, cwJson)
    const cwCloudNewerJson = JSON.stringify({ ...cwObj, nexus: { ...cwObj.nexus, awakened: true } })
    const cwCloudNewerTag = await baseMod.etagOf(1, cwCloudNewerJson)

    const seedNotes = () => {
      store.set(baseMod.noteKey('nightline90'), JSON.stringify({ userId: 'u1', etag: nlTag, sent: null, deferred: null, savedAt: NOW - 60_000, schemaVersion: 2 }))
      store.set(baseMod.noteKey('night-shift.set.3'), JSON.stringify({ userId: 'u1', etag: wirtTag, sent: null, deferred: null, savedAt: NOW - 60_000, schemaVersion: 3 }))
      store.set(baseMod.noteKey('fuhdev.ride.v1'), JSON.stringify({ userId: 'u1', etag: fuhTag, sent: null, deferred: null, savedAt: NOW - 60_000, schemaVersion: 8 }))
      store.set(baseMod.noteKey('cyberworlds.journey'), JSON.stringify({ userId: 'u1', etag: cwTag, sent: null, deferred: null, savedAt: NOW - 60_000, schemaVersion: 1 }))
    }
    seedNotes()

    // Records: nightline synced, wirt synced, fuhdev local-synced, cyberworlds cloud-newer (same byte length to test double-hash!)
    const records = [
      { gameId: 'nightline-90', save: { schemaVersion: 2, updatedAt: NOW - 120_000, etag: nlTag, bytes: nlCloud.length, progress: { label: '32 of 48 stars', progress: 32 / 48 } }, stats: { lastPlayedAt: NOW - 18 * 60_000, sessions: 12, summary: { label: '32 of 48 stars', progress: 32 / 48 } } },
      { gameId: 'wirt-dash', save: { schemaVersion: 3, updatedAt: NOW - 600_000, etag: wirtTag, bytes: wirtCloud.length, progress: { label: '8 of 10 tracks', progress: 0.8 } }, stats: { lastPlayedAt: NOW - 2 * 3_600_000, sessions: 21, summary: { label: '8 of 10 tracks', progress: 0.8 } } },
      { gameId: 'fuhdev', save: { schemaVersion: 8, updatedAt: NOW - 3_600_000, etag: fuhTag, bytes: fuhJson.length, progress: { label: 'Line 8 of 10', progress: 0.7 } }, stats: { lastPlayedAt: NOW - 30 * 3_600_000, sessions: 6, summary: { label: 'Line 8 of 10', progress: 0.7 } } },
      { gameId: 'cyberworlds', save: { schemaVersion: 1, updatedAt: NOW - 86_400_000, etag: cwCloudNewerTag, bytes: cwCloudNewerJson.length, progress: { label: '6 of 7 worlds', progress: 6 / 7 } }, stats: { lastPlayedAt: NOW - 4 * 86_400_000, sessions: 15, summary: { label: '6 of 7 worlds', progress: 6 / 7 } } },
    ]

    // Deterministic Wave 7 Save Diff pairs (large saves with realistic sparse edits + array-heavy cap case).
    const diffNlCloud = makeNightline(false)
    const diffNlDevice = structuredClone(diffNlCloud)
    diffNlDevice.career.credits = 49800
    diffNlDevice.career.stars['dist-15'] = 3
    diffNlDevice.career.stars['dist-16'] = 2
    diffNlDevice.career.history[120].score += 500
    diffNlDevice.career.history[399].clean = !diffNlDevice.career.history[399].clean
    diffNlDevice.career.history.push({ run: 400, score: 19999, dist: 'dist-0', clean: true })
    delete diffNlDevice.best.topMph

    const diffWirtCloud = makeWirt()
    const diffWirtDevice = structuredClone(diffWirtCloud)
    diffWirtDevice.best['3'] = 42.95
    diffWirtDevice.scores['8'] = 1520
    diffWirtDevice.splits['5'][22] = 28.5
    diffWirtDevice.splits['8'].push(51.25)

    const diffCwCloud = makeCyberworlds()
    const diffCwDevice = structuredClone(diffCwCloud)
    diffCwDevice.veil.awakened = true
    diffCwDevice.veil.beacons[48].lit = true
    diffCwDevice.nexus.beacons.push({ id: 50, lit: true })

    const diffArrCloud = Array.from({ length: 12000 }, (_, i) => (i % 19 === 0 ? i + 1 : i))
    const diffArrDevice = Array.from({ length: 12000 }, (_, i) => i)

    // Deterministic 4-game BundlePanel input (341 KiB) + guest fetch stub for importBackups.
    const bundleObj = {
      exportedAt: '2026-12-25T10:30:00.000Z',
      saves: {
        'nightline-90': { source: 'device', save: makeNightline(true) },
        'wirt-dash': { source: 'cloud', save: makeWirt() },
        fuhdev: { source: 'device', save: makeFuhdev() },
        cyberworlds: { source: 'cloud', save: makeCyberworlds() },
      },
    }
    const bundleJson = JSON.stringify(bundleObj)
    const bundleFile = new File([bundleJson], 'kslop-saves-bench.json', { type: 'application/json' })
    const origFetch = globalThis.fetch
    globalThis.fetch = async () => Response.json({ authenticated: false })
    await baseMod.refresh()
    await headMod.refresh()
    globalThis.fetch = origFetch

    const makeAccount = async (mod) => {
      const checked = await Promise.all(records.map((r) => mod.checkSave(r, 'u1')))
      return {
        status: 'signed-in',
        user: { id: 'u1', name: 'Bench', email: 'b@example.test', avatarUrl: null },
        games: Object.fromEntries(checked.map((r) => [r.gameId, r])),
      }
    }

    const baseAccount = await makeAccount(baseMod)
    const headAccount = await makeAccount(headMod)

    const hash = (val) => createHash('sha256').update(JSON.stringify(val)).digest('hex').slice(0, 16)
    const normalizeStanding = (s) =>
      Object.fromEntries(
        Object.entries(s).map(([id, v]) => [
          id,
          {
            hasDevice: !!v.device,
            deviceTextLen: v.device?.text.length ?? 0,
            owner: v.device?.owner ?? null,
            verifiedCloudTextLen: v.verifiedCloudText?.length ?? 0,
            lastPlayedAt: v.lastPlayedAt,
            progress: v.progress,
            light: v.light,
            status: v.status,
            sync: v.sync,
          },
        ]),
      )

    const sampleBoxes = Array.from({ length: 24 }, (_, i) => ({
      left: (i % 6) * 180 + 20,
      top: Math.floor(i / 6) * 140 + 20,
      right: (i % 6) * 180 + 160,
      bottom: Math.floor(i / 6) * 140 + 90,
    }))
    const dirs = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']
    const timestamps = [
      NOW - 10_000,
      NOW - 60_000,
      NOW - 5 * 60_000,
      NOW - 60 * 60_000,
      NOW - 5 * 3_600_000,
      NOW - 24 * 3_600_000,
      NOW - 9 * 86_400_000,
      NOW - 90 * 86_400_000,
    ]

    const workloads = [
      {
        name: 'checkSave x4 (warm repeat refresh, 4 large saves)',
        iters: 20,
        async run(mod) {
          let last
          for (let i = 0; i < 20; i++) last = await Promise.all(records.map((r) => mod.checkSave(r, 'u1')))
          return last.map((r) => ({ id: r.gameId, copies: r.checked?.copies, len: r.checked?.cloudText.length }))
        },
      },
      {
        name: 'checkSave x4 (cold changed saves, 4 large saves)',
        iters: 6,
        async run(mod) {
          let last
          for (let i = 0; i < 6; i++) {
            const mutatedNl = { ...nlGhost, career: { ...nlGhost.career, credits: 45200 + i } }
            const mutatedWirt = { ...wirtObj, scores: { ...wirtObj.scores, 1: 1200 + i } }
            store.set('nightline90', JSON.stringify(mutatedNl))
            store.set('night-shift.set.3', JSON.stringify(mutatedWirt))
            last = await Promise.all(records.map((r) => mod.checkSave(r, 'u1')))
          }
          // Restore deterministic baseline saves after cold mutations.
          store.set('nightline90', JSON.stringify(nlGhost))
          store.set('night-shift.set.3', wirtJson)
          return last.map((r) => ({ id: r.gameId, copies: r.checked?.copies, len: r.checked?.cloudText.length }))
        },
      },
      {
        name: 'allStandings(account) x100 (4 large saves)',
        iters: 100,
        async run(mod, acct) {
          let last
          for (let i = 0; i < 100; i++) last = mod.allStandings(acct)
          return normalizeStanding(last)
        },
      },
      {
        name: 'Activity freshness + lastPlayed + ago x2000',
        iters: 2000,
        async run(mod, acct) {
          const st = mod.allStandings(acct)
          let out
          for (let i = 0; i < 2000; i++) {
            const lp = mod.lastPlayed(st, false)
            const lpAll = mod.lastPlayed(st, true)
            const labels = timestamps.map((t) => mod.ago(t, NOW))
            const lines = mod.GAMES.map((g) => `${g.id}:${st[g.id].light}:${st[g.id].sync}:${st[g.id].lastPlayedAt ? mod.ago(st[g.id].lastPlayedAt, NOW) : 'none'}`)
            out = { lp: lp?.id, lpAll: lpAll?.id, labels, lines }
          }
          return out
        },
      },
      {
        name: 'focus spatial distance() x5000 (24x4 pairs)',
        iters: 5000,
        async run(mod) {
          let sum = 0
          for (let r = 0; r < 5000; r++) {
            const from = sampleBoxes[r % sampleBoxes.length]
            const dir = dirs[r & 3]
            for (let j = 0; j < sampleBoxes.length; j++) {
              const d = mod.distance(from, sampleBoxes[j], dir, (r & 7) === 0)
              if (d !== null) sum += d
            }
          }
          return Math.round(sum * 1000) / 1000
        },
      },
      {
        name: 'focus moveFocus() x400 (24-control grid + panes)',
        iters: 400,
        async run(mod) {
          const visited = []
          doc.activeElement = domNodes[0]
          FakeElement.rectReads = 0
          for (let i = 0; i < 400; i++) {
            mod.moveFocus(dirs[i & 3])
            visited.push(doc.activeElement.attrs.id)
          }
          return { visited: visited.slice(-16), rectReads: FakeElement.rectReads }
        },
      },
      {
        name: 'focus Home/End moveToEnd() x400 (6-control row)',
        iters: 400,
        async run(mod) {
          const visited = []
          doc.activeElement = domNodes[0]
          FakeElement.rectReads = 0
          if (mod.moveToEnd) {
            for (let i = 0; i < 400; i++) {
              mod.moveToEnd(i % 2 === 0 ? ['ArrowRight', 'ArrowDown'] : ['ArrowLeft', 'ArrowUp'])
              visited.push(doc.activeElement.attrs.id)
            }
          } else {
            const stop = mod.listenForKeys(() => {})
            const [onKey] = [...keyHandlers]
            for (let i = 0; i < 400; i++) {
              onKey({ key: i % 2 === 0 ? 'End' : 'Home', defaultPrevented: false, metaKey: false, ctrlKey: false, altKey: false, preventDefault() {} })
              visited.push(doc.activeElement.attrs.id)
            }
            stop()
          }
          return { visited: visited.slice(-16), rectReads: FakeElement.rectReads }
        },
      },
      {
        name: 'E2E storefront refresh cycle (checkSave+allStandings+Activity) x15',
        iters: 15,
        async run(mod) {
          let summary
          for (let i = 0; i < 15; i++) {
            const checked = await Promise.all(records.map((r) => mod.checkSave(r, 'u1')))
            const acct = {
              status: 'signed-in',
              user: { id: 'u1', name: 'Bench', email: 'b@example.test', avatarUrl: null },
              games: Object.fromEntries(checked.map((r) => [r.gameId, r])),
            }
            const st = mod.allStandings(acct)
            const lp = mod.lastPlayed(st, false)
            summary = { lp: lp?.id, standings: normalizeStanding(st) }
          }
          return summary
        },
      },
      ...(baseMod.changes && headMod.changes
        ? [
            {
              name: 'Wave 7 Diff changes() large saves (3 games, sparse edits) x30',
              iters: 30,
              async run(mod) {
                let last
                for (let i = 0; i < 30; i++) {
                  const nl = mod.changes(diffNlCloud, diffNlDevice)
                  const wd = mod.changes(diffWirtCloud, diffWirtDevice)
                  const cw = mod.changes(diffCwCloud, diffCwDevice)
                  last = { nl, wd, cw }
                }
                return last
              },
            },
            {
              name: 'Wave 7 Diff changes() large arrays + 200-row cap x60',
              iters: 60,
              async run(mod) {
                let last
                for (let i = 0; i < 60; i++) {
                  const arr = mod.changes(diffArrCloud, diffArrDevice)
                  const same = mod.changes(diffNlCloud, diffNlCloud)
                  last = { arrLen: arr.length, first: arr[0], last: arr.at(-1), sameLen: same.length }
                }
                return last
              },
            },
          ]
        : []),
      {
        name: 'Wave 7 Session history + Activity (standing + sessions + exact + ago) x200',
        iters: 200,
        async run(mod, acct) {
          let out
          for (let i = 0; i < 200; i++) {
            const st = mod.allStandings(acct)
            const lp = mod.lastPlayed(st, false)
            const cards = mod.GAMES.map((g) => {
              const s = st[g.id]
              return {
                id: g.id,
                sessions: s.sessions,
                last: s.lastPlayedAt ? mod.ago(s.lastPlayedAt, NOW) : 'Not yet',
                exactLast: s.lastPlayedAt ? mod.exact(s.lastPlayedAt) : '',
                exactCloud: s.cloud ? mod.exact(s.cloud.updatedAt) : '',
                sync: s.sync,
                light: s.light,
              }
            })
            out = { lp: lp?.id, cards }
          }
          return out
        },
      },
      {
        name: 'Wave 7 BundlePanel readBundle() (4-game 341 KiB bundle) x10',
        iters: 10,
        async run(mod) {
          let last
          for (let i = 0; i < 10; i++) {
            const res = await mod.readBundle(bundleFile)
            if (typeof res === 'string') throw new Error(res)
            last = {
              exportedAt: res.exportedAt,
              entries: res.entries.map(({ game, source, read }) =>
                typeof read === 'string'
                  ? { id: game.id, err: read }
                  : { id: game.id, source, bytes: read.bytes, progress: read.progress },
              ),
            }
          }
          return last
        },
      },
      {
        name: 'Wave 7 BundlePanel check() + importBackups() (4-game commit over existing saves) x8',
        iters: 8,
        async run(mod) {
          const prevFetch = globalThis.fetch
          globalThis.fetch = async () => Response.json({ authenticated: false })
          let snapshot
          try {
            const guestAcct = { status: 'guest', user: null, games: {} }
            for (let i = 0; i < 8; i++) {
              seedStore(mod)
              seedNotes()
              const st = mod.allStandings(guestAcct)
              const backups = mod.GAMES.map((game) => {
                const entry = bundleObj.saves[game.id]
                const checked = mod.check(game, entry.save)
                if (!checked || typeof checked === 'string') throw new Error(`check failed for ${game.id}`)
                return checked
              })
              const ok = await mod.importBackups(backups, null, st)
              if (!ok) throw new Error('importBackups returned false')
              snapshot = mod.GAMES.map((game) => {
                const dev = mod.readDeviceSave(game)
                return { id: game.id, len: dev?.text.length ?? 0, progress: dev?.progress ?? null, owner: dev?.owner ?? null }
              })
            }
            seedStore(mod)
            seedNotes()
            return snapshot
          } finally {
            globalThis.fetch = prevFetch
          }
        },
      },
    ]

    const RUNS = 9
    const [l1, l5, l15] = loadavg()
    console.log(`=== INTERLEAVED A/B BENCHMARK (${ref} vs working tree, ${RUNS} alternating runs/side) ===`)
    console.log(`Host: ${cpus().length} cores, loadavg=${l1.toFixed(2)} ${l5.toFixed(2)} ${l15.toFixed(2)}\n`)

    // Warmup both sides once before timed alternation.
    for (const w of workloads) {
      await w.run(baseMod, baseAccount)
      await w.run(headMod, headAccount)
    }

    let errors = 0
    for (const w of workloads) {
      const timesA = []
      const timesB = []
      let outA
      let outB
      for (let r = 0; r < RUNS; r++) {
        // Alternate A then B on even runs, B then A on odd runs to remove order bias too.
        const order = r % 2 === 0 ? ['A', 'B'] : ['B', 'A']
        for (const side of order) {
          const t0 = performance.now()
          try {
            if (side === 'A') {
              outA = await w.run(baseMod, baseAccount)
              timesA.push(performance.now() - t0)
            } else {
              outB = await w.run(headMod, headAccount)
              timesB.push(performance.now() - t0)
            }
          } catch (e) {
            errors++
            console.error(`ERROR in ${w.name} (${side}):`, e)
          }
        }
      }

      const sort = (arr) => [...arr].sort((a, b) => a - b)
      const sA = sort(timesA)
      const sB = sort(timesB)
      const medA = sA[Math.floor(sA.length / 2)]
      const medB = sB[Math.floor(sB.length / 2)]
      const p95A = sA[Math.min(sA.length - 1, Math.floor(sA.length * 0.95))]
      const p95B = sB[Math.min(sB.length - 1, Math.floor(sB.length * 0.95))]
      const speedup = medA / medB
      const pct = ((medA - medB) / medA) * 100

      // For moveFocus, exclude rectReads from behavioral parity checksum (report rectReads separately).
      const stripMeta = (v) => (v && typeof v === 'object' && 'rectReads' in v ? { visited: v.visited } : v)
      const ckA = hash(stripMeta(outA))
      const ckB = hash(stripMeta(outB))
      const parity = ckA === ckB ? `MATCH (${ckA})` : `MISMATCH (${ckA} vs ${ckB})`
      if (ckA !== ckB) errors++

      console.log(w.name)
      console.log(`  base (${ref}): median=${medA.toFixed(3)}ms  p95=${p95A.toFixed(3)}ms  range=${sA[0].toFixed(3)}..${sA.at(-1).toFixed(3)}ms`)
      console.log(`  head (work):   median=${medB.toFixed(3)}ms  p95=${p95B.toFixed(3)}ms  range=${sB[0].toFixed(3)}..${sB.at(-1).toFixed(3)}ms`)
      console.log(`  delta: ${pct >= 0 ? '-' : '+'}${Math.abs(pct).toFixed(1)}% (${speedup.toFixed(2)}x)  checksum: ${parity}`)
      if (outA && typeof outA === 'object' && 'rectReads' in outA) {
        console.log(`  DOM getBoundingClientRect calls: ${outA.rectReads} -> ${outB.rectReads} (${(((outA.rectReads - outB.rectReads) / outA.rectReads) * 100).toFixed(1)}% fewer)`)
      }
      console.log()
    }
    console.log(`Total errors: ${errors}`)
    if (errors > 0) process.exitCode = 1
  } finally {
    rmSync(cacheDir, { recursive: true, force: true })
  }
}

if (COMPARE_REF) {
  await runInterleavedCompare(COMPARE_REF)
  process.exit(process.exitCode ?? 0)
}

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
const alias = aliasFor(ROOT)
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
import { lastPlayed } from './web/src/Activity.tsx'
import { cloudText, isSetting } from './web/src/check.ts'
import { checkSave } from './web/src/check-save.ts'
import { distance } from './web/src/nav.ts'
import { changes } from './web/src/Diff.tsx'
${readFileSync(join(ROOT, 'web/src/standing.ts'), 'utf8').includes('export const exact') ? "import { ago, allStandings, exact } from './web/src/standing.ts'" : "import { ago, allStandings } from './web/src/standing.ts'\nimport { exact } from './web/src/export.ts'"}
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

const nlClean = Object.fromEntries(Object.entries(makeNightline(false)).filter(([k]) => !isSetting('nightline-90', k)))
const nlJson = JSON.stringify(nlClean)
const cwJson = JSON.stringify(makeCyberworlds())
const wirtCloud = cloudText(GAMES.find((g) => g.id === 'wirt-dash'), { text: wirtJson, progress: null, owner: null })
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
  games: Object.fromEntries((await Promise.all(records.map((r) => checkSave(r, 'u1')))).map((r) => [r.gameId, r])),
}
await bench('Web checkSave x4 (all 4 large saves)', () => Promise.all(records.map((r) => checkSave(r, 'u1'))), 5, 30)
await bench('Web allStandings(account) (all 4 large saves)', () => allStandings(accountState), 5, 40)
const st = allStandings(accountState)
const now = Date.now()
await bench('Web Activity lastPlayed + ago x200', () => {
  for (let i = 0; i < 200; i++) {
    lastPlayed(st, false)
    ago(now - 180_000, now)
  }
}, 5, 40)
const bA = { left: 20, top: 20, right: 160, bottom: 90 }
const bB = { left: 200, top: 20, right: 340, bottom: 90 }
await bench('Web focus distance() x10000', () => {
  let s = 0
  for (let i = 0; i < 10000; i++) s += distance(bA, bB, 'ArrowRight') ?? 0
  return s
}, 5, 40)

const diffCloud = makeNightline(false)
const diffDevice = structuredClone(diffCloud)
diffDevice.career.credits = 49800
diffDevice.career.history[120].score += 500
diffDevice.career.history.push({ run: 400, score: 19999, dist: 'dist-0', clean: true })
await bench('Web Diff changes() (400-run nightline save)', () => changes(diffCloud, diffDevice), 5, 40)
await bench('Web Session history exact() + ago() x200', () => {
  for (let i = 0; i < 200; i++) {
    exact(now - 180_000)
    ago(now - 180_000, now)
  }
}, 5, 40)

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

try {
  await build({
    stdin: { contents: clientSrc, resolveDir: ROOT, loader: 'ts' },
    bundle: true,
    outfile: clientBenchFile,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    packages: 'external',
    plugins: [cssInlinePlugin],
    banner: { js: setupBanner },
    loader: { '.svg': 'dataurl' },
    define: { 'import.meta.env.BASE_URL': '"/kslop/"', 'import.meta.env.VITE_API_BASE': 'undefined', 'import.meta.env.VITE_MOCK_AUTH': 'undefined' },
    alias,
  })
  execFileSync(process.execPath, [clientBenchFile], { stdio: 'inherit' })
} finally {
  rmSync(clientBenchFile, { force: true })
}
