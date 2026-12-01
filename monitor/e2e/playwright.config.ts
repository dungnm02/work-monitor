import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Loaded as CommonJS (root package.json has no "type": "module"), so __dirname is available.
const repoRoot = path.resolve(__dirname, '../..');
// E2E_PORT lets parallel worktrees run their own e2e server.
const PORT = Number(process.env.E2E_PORT || 4390);

export default defineConfig({
  testDir: __dirname,
  testMatch: '*.spec.ts',
  globalSetup: path.join(__dirname, 'global-setup.ts'),
  outputDir: path.join(repoRoot, 'test-results'),
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node monitor/server.js',
    cwd: repoRoot,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    env: {
      JIRA_ADAPTER: 'mock',
      WORK_MONITOR_PORT: String(PORT),
      WORK_MONITOR_EVENTS: path.join(__dirname, '.tmp', 'events.jsonl'),
      // Empty string disables the runner even if the shell sets RUNNER_REPO.
      RUNNER_REPO: '',
    },
  },
});
