import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { type Page, PAGES } from './src/pages.ts'

const BASE = '/kslop/'
const SITE = `https://kaushrajesh.com${BASE}`
const HERO_SIZES = '(max-width: 640px) 600px, max(100vw, 120vh)'

const heroPreload = (path: string) => {
  const match = path.match(/^games\/([^/]+)\/$/)
  if (!match) return ''
  const id = match[1]
  return `\n    <link rel="preload" as="image" imagesrcset="${BASE}art/${id}-hero-1200.webp 1200w, ${BASE}art/${id}-hero-2400.webp 2400w" imagesizes="${HERO_SIZES}" fetchpriority="high" />`
}

const head = ({ path, title, description, image }: Page, scripts: string[]) => `${heroPreload(path)}${scripts
  .map((file) => `\n    <link rel="modulepreload" crossorigin href="${BASE}${file}" />`)
  .join('')}
    <title>${title}</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${SITE}${path}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${SITE}${path}" />
    <meta property="og:image" content="${SITE}${image}" />
    <meta name="twitter:card" content="summary_large_image" />
  </head>`

const stripPreloadHelper = (): Plugin => ({
  name: 'strip-preload-helper',
  enforce: 'pre',
  load(id) {
    if (id === '\0vite/preload-helper.js')
      return 'export const __vitePreload = (fn) => fn(); export const __vitePreloadThunk = (fn) => fn().then((r) => r?.());'
  },
})

const REACT_CJS_ENTRIES: Record<string, string> = {
  'react/index': 'react.production.js',
  'react/jsx-runtime': 'react-jsx-runtime.production.js',
  'react-dom/index': 'react-dom.production.js',
  'react-dom/client': 'react-dom-client.production.js',
}

/**
 * React ships CommonJS production files, so Rolldown cannot tree-shake unused exports (e.g. Children, Component,
 * preconnect/preload, hydrateRoot) or CJS wrappers. Exposing the production files as ESM lets Rolldown drop only what
 * this app does not import.
 */
const reactEsm = (): Plugin => ({
  name: 'react-esm',
  enforce: 'pre',
  apply: 'build',
  load(id) {
    const match = id.split('?')[0]?.match(/^(.*\/node_modules\/(react|react-dom))\/(index|client|jsx-runtime)\.js$/)
    if (!match) return
    const [, dir, pkg, entry] = match
    const file = REACT_CJS_ENTRIES[`${pkg}/${entry}`]
    if (!file) return
    const src = readFileSync(join(dir!, 'cjs', file), 'utf8')
    if (/\bmodule\.exports\b|\bexports\b(?!\.\w+\s*=)/.test(src)) return
    let out = src.replace(/"use strict";\s*/, '')
    const imports: string[] = []
    const reqs: { name: string; spec: string }[] = []
    out = out.replace(/var\s+\w+\s*=\s*require\("[^"]+"\)(?:\s*,\s*\w+\s*=\s*require\("[^"]+"\))*;/g, (stmt) => {
      for (const [, name, spec] of stmt.matchAll(/(\w+)\s*=\s*require\("([^"]+)"\)/g)) reqs.push({ name: name!, spec: spec! })
      return ''
    })
    if (/\brequire\s*\(/.test(out)) return
    for (const { name, spec } of reqs) {
      if (spec === 'scheduler') {
        imports.push(`import * as ${name} from "${spec}";`)
      } else {
        const props = [...new Set([...out.matchAll(new RegExp(`\\b${name}\\.(\\w+)`, 'g'))].map((m) => m[1]!))]
        imports.push(`import { ${props.map((p) => `${p} as __${name}_${p}`).join(', ')} } from "${spec}";`)
        for (const p of props) out = out.replace(new RegExp(`\\b${name}\\.${p}\\b`, 'g'), `__${name}_${p}`)
      }
    }
    const exported: string[] = []
    out = out.replace(/^exports\.(\w+)\s*=/gm, (_, name: string) => {
      const local = `__cjs_exp_${name}`
      exported.push(`${local} as ${name}`)
      return `var ${local} =`
    })
    return `${imports.join('\n')}\n${out}\nexport { ${exported.join(', ')} };\n`
  },
})

/**
 * GitHub Pages serves files, so every address needs one. Each is the same app with its own title and link preview, and
 * 404.html catches the rest.
 */
const pages = (): Plugin => ({
  name: 'pages',
  generateBundle: {
    order: 'post',
    handler(_, bundle) {
      const index = bundle['index.html']
      if (index?.type !== 'asset') throw new Error('The build has no index.html')
      const font = Object.keys(bundle).find((file) => file.endsWith('.woff2'))
      const chunks = Object.values(bundle).filter((file) => file.type === 'chunk')
      /** What a page loads apart from the entry, so that the browser need not run the entry to find out. */
      const scripts = ({ path }: Page) => {
        const name = path === 'saves/' ? 'Saves' : path === 'support/' ? 'Support' : path.startsWith('games/') ? 'GameView' : undefined
        if (!name) return []
        const chunk = chunks.find((chunk) => chunk.name === name)
        if (!chunk) throw new Error(`The build has no ${name} chunk`)
        const extra = path === 'saves/' ? chunks.filter((other) => other.name === 'Preview').map((other) => other.fileName) : []
        return [
          chunk.fileName,
          ...chunk.imports.filter((file) => !chunks.some(({ fileName, isEntry }) => isEntry && fileName === file)),
          ...extra,
        ]
      }
      const html = String(index.source).replace(
        '</head>',
        `  <link rel="preload" href="${BASE}${font}" as="font" type="font/woff2" crossorigin />\n  </head>`,
      )
      const [home, ...rest] = PAGES.map((page) => ({ path: page.path, source: html.replace('  </head>', head(page, scripts(page)).slice(1)) }))
      index.source = home!.source
      this.emitFile({ type: 'asset', fileName: '404.html', source: home!.source })
      for (const { path, source } of rest) this.emitFile({ type: 'asset', fileName: `${path}index.html`, source })
    },
  },
})

export default defineConfig({
  base: BASE,
  plugins: [stripPreloadHelper(), reactEsm(), react(), pages()],
  // Each page's HTML names what to preload, and every browser with ES2024 can.
  build: { target: 'es2024', assetsInlineLimit: 0, modulePreload: false },
  // GitHub Pages sends no "Vary: Origin". With it, Safari ignores the preloaded font and fetches it again.
  preview: { cors: false },
})
