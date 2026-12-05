import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Loaded as CommonJS (root package.json has no "type": "module"), so __dirname is available.
const repoRoot = path.resolve(__dirname, '../..');
const PORT = 4318;

export default defineConfig({
  testDir: __dirname,
  testMatch: '*.spec.ts',
  // One demo server and one events file are shared by every spec: run one at a time so the order is fixed.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  outputDir: path.join(__dirname, '.tmp', 'test-results'),
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node --experimental-strip-types --disable-warning=ExperimentalWarning monitor/demo/start.cjs',
    cwd: repoRoot,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
