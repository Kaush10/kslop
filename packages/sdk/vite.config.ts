import { defineConfig } from 'vitest/config'

export default defineConfig({
  build: {
    lib: { entry: 'src/kslop.ts', formats: ['es'], fileName: 'kslop' },
    target: 'es2022',
    minify: true,
  },
  test: { environment: 'jsdom', environmentOptions: { jsdom: { url: 'https://kaushrajesh.com/fuhdev/' } } },
})
