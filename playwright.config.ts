import { defineConfig, type PlaywrightTestConfig } from '@playwright/test'

const SCREENS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  ipad: { viewport: { width: 834, height: 1194 }, hasTouch: true, isMobile: true },
  iphone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
}

const ENGINES = {
  chromium: { launchOptions: { args: ['--mute-audio'] } },
  // WebKit has no such switch. The tests silence every page themselves, in both engines.
  webkit: {},
}

const projects: PlaywrightTestConfig['projects'] = Object.entries(ENGINES).flatMap(([browserName, engine]) =>
  Object.entries(SCREENS).map(([screen, use]) => ({
    name: `${browserName}-${screen}`,
    use: { browserName: browserName as keyof typeof ENGINES, deviceScaleFactor: 2, ...engine, ...use },
  })),
)

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: 4,
  reporter: 'list',
  forbidOnly: !!process.env.CI,
  projects,
  webServer: [
    {
      // The real Worker on a fresh local database, with the mock sign-in on.
      command:
        'rm -rf .wrangler/e2e && npx wrangler d1 migrations apply DB --local --persist-to .wrangler/e2e && npx wrangler dev --port 8787 --persist-to .wrangler/e2e --env-file .dev.vars.example --log-level warn',
      cwd: 'worker',
      url: 'http://localhost:8787/auth/session',
      reuseExistingServer: !process.env.CI,
      env: { WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
    },
    {
      // The production build pointed at that Worker, with a tiny game beside it that ships the built SDK.
      command: 'npm run build:e2e && npx vite preview --outDir dist-e2e --port 4173 --strictPort',
      cwd: 'web',
      url: 'http://localhost:4173/kslop/',
      reuseExistingServer: !process.env.CI,
    },
  ],
})
