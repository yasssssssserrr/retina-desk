import { defineConfig, devices } from '@playwright/test';

const port = '4177';
const localBrowser = process.env.RETINA_BROWSER_EXECUTABLE;

export default defineConfig({
  testDir: './e2e',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
    launchOptions: localBrowser ? { executablePath: localBrowser } : {}
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  workers: 1,
  webServer: { command: 'node server.mjs', url: `http://127.0.0.1:${port}/healthz`, env: { PORT: port }, reuseExistingServer: false }
});
