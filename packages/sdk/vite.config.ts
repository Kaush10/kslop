import { defineConfig } from 'vitest/config'
import { version } from './package.json'

export default defineConfig({
  build: {
    lib: { entry: 'src/kslop.ts', formats: ['es'], fileName: 'kslop' },
    target: 'es2022',
    minify: true,
    // Each game keeps its own copy of the file, so the file says which one it is.
    rollupOptions: { output: { banner: `/*! kslop ${version} */` } },
  },
  test: { environment: 'jsdom', environmentOptions: { jsdom: { url: 'https://kaushrajesh.com/fuhdev/' } } },
})
