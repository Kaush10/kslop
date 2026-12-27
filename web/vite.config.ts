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
  plugins: [stripPreloadHelper(), react(), pages()],
  // Each page's HTML names what to preload, and every browser with ES2024 can.
  build: { target: 'es2024', assetsInlineLimit: 0, modulePreload: false },
  // GitHub Pages sends no "Vary: Origin". With it, Safari ignores the preloaded font and fetches it again.
  preview: { cors: false },
})
