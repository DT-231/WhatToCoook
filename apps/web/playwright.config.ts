import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const SYSTEM_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
const BASE_URL = `http://127.0.0.1:${WEB_PORT}`;

const useSystemChrome =
  process.env.PLAYWRIGHT_USE_BUNDLED_CHROMIUM !== '1' && fs.existsSync(SYSTEM_CHROME);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      ...(useSystemChrome ? { executablePath: SYSTEM_CHROME } : {}),
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    },
  },
  webServer: {
    command: 'node e2e/test-server.mjs',
    url: `${BASE_URL}/vi`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
