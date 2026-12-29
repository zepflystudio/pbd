import { defineConfig, devices } from '@playwright/test';

// End-to-end test of the munshi daily flow on a phone-sized screen.
// Starts the real server (built web app + API) on :4317 with a fresh seeded database.
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4317', trace: 'retain-on-failure', locale: 'hi-IN', timezoneId: 'Asia/Kolkata' },
  projects: [{ name: 'mobile', use: { ...devices['Pixel 7'], browserName: 'chromium' } }],
  webServer: { command: 'node scripts/e2e-server.js', url: 'http://localhost:4317/api/health', timeout: 300_000, reuseExistingServer: false, stdout: 'pipe' },
});
