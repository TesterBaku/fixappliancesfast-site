// @ts-check
const { defineConfig } = require('@playwright/test');

function resolvePort(raw) {
  if (raw === undefined || raw === '') return 8788;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`Invalid PORT "${raw}": expected an integer between 1 and 65535 (omit PORT to use the default 8788).`);
  }
  return n;
}

const PORT = resolvePort(process.env.PORT);
const ORIGIN = `http://localhost:${PORT}`;

module.exports = defineConfig({
  testDir: './test',
  testMatch: ['**/*.spec.js'],
  fullyParallel: true,
  timeout: 10000,
  retries: process.env.CI ? 2 : 1,
  reporter: [['list']],
  use: {
    baseURL: ORIGIN,
    headless: true,
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: 'node test/serve.js',
    url: ORIGIN,
    env: { PORT: String(PORT) },
    reuseExistingServer: !process.env.CI,
    timeout: 10000,
  },
});
