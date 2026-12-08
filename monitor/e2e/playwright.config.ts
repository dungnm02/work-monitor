import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Loaded as CommonJS (root package.json has no "type": "module"), so __dirname is available.
const repoRoot = path.resolve(__dirname, '../..');
// E2E_PORT lets parallel worktrees run their own e2e server.
const PORT = Number(process.env.E2E_PORT || 4390);

export default defineConfig({
  testDir: __dirname,
  testMatch: '*.spec.ts',
  // One server and one events file are shared by every spec: run files one after another so test order is fixed.
  workers: 1,
  fullyParallel: false,
  globalSetup: path.join(__dirname, 'global-setup.ts'),
  outputDir: path.join(repoRoot, 'test-results'),
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command:
      'node --experimental-strip-types --disable-warning=ExperimentalWarning monitor/e2e/prepare-fixtures.ts && node --experimental-strip-types --disable-warning=ExperimentalWarning monitor/server.js',
    cwd: repoRoot,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    env: {
      TRACKER: 'mock',
      // Test-only mock hook: the failed outbox lines the new banner shows (see prepare-fixtures.ts).
      JIRA_MOCK_FAILURES_FILE: path.join(__dirname, '.tmp', 'jira-failures.json'),
      DOCS: 'script',
      DOCS_SCRIPT_PAGE: `"${process.execPath}" "${path.join(__dirname, '.tmp', 'docs-page.js')}"`,
      WORK_MONITOR_PORT: String(PORT),
      WORK_MONITOR_EVENTS: path.join(__dirname, '.tmp', 'events.jsonl'),
      // Task context cache: never ~/.work-monitor/context from a test run.
      WORK_MONITOR_CONTEXT_DIR: path.join(__dirname, '.tmp', 'context'),
      // Runner fixture built by global-setup.ts: never the user's repo, agents file or real harness.
      RUNNER_REPO: path.join(__dirname, '.tmp', 'runner', 'repo'),
      RUNNER_BASE_BRANCH: 'main',
      RUNNER_WORKTREE_ROOT: path.join(__dirname, '.tmp', 'runner', 'repo-worktrees'),
      RUNNER_HARNESS: 'claude',
      RUNNER_AGENTS_FILE: path.join(__dirname, '.tmp', 'agents.json'),
      // The fake gh in .tmp/fakebin answers `gh pr view` (review-flow.spec.ts); nothing reaches GitHub.
      CODE_HOST: 'gh',
      EDITOR_KIND: 'command',
      EDITOR_COMMAND: 'echo',
      PATH: `${path.join(__dirname, '.tmp', 'fakebin')}${path.delimiter}${process.env.PATH ?? ''}`,
    },
  },
});
