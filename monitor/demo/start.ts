'use strict';
// `npm run demo`: rebuild the demo data, then run the board on 4318 with mock Jira and the sandbox runner.
// Env is set here, never read from monitor/.env, so the real board, Jira and runner are untouched.
// CommonJS-format TS: monitor/demo has no package.json "type", and its playwright.config.ts needs __dirname.
const { spawn, spawnSync } = require('node:child_process') as typeof import('node:child_process');
const path = require('node:path') as typeof import('node:path');

const TMP = path.join(__dirname, '.tmp');
const server = path.join(__dirname, '..', 'server.js');

const seeded = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', path.join(__dirname, 'seed.ts')], { stdio: 'inherit' });
if (seeded.status !== 0) process.exit(seeded.status ?? 1);

const env = { ...process.env };
// Drop values an outer shell may have set, so the demo always uses its own fixtures and the default editor.
for (const key of ['WORK_MONITOR_WEB_DIST', 'JIRA_MOCK_FILE', 'JIRA_MOCK_FAILURES_FILE', 'JIRA_BASE_URL', 'JIRA_PHASES', 'JIRA_POLL_SECONDS', 'RUNNER_REVIEW_HARNESS', 'RUNNER_SKILLS_DIR', 'RUNNER_LOCAL_FILES', 'RUNNER_EXTRA_TOOLS', 'EDITOR_KIND', 'EDITOR_COMMAND', 'EDITOR_TERMINAL', 'WIP_LIMIT', 'WIP_REVIEW_LIMIT', 'WATCH_STALL_MIN', 'JIRA_ADAPTER', 'JIRA_SYNC_HARNESS', 'JIRA_SYNC_SKILL', 'JIRA_SYNC_SKILL_DIR', 'JIRA_SYNC_TOOLS', 'JIRA_MCP_SERVER', 'RUNNER_EDITOR', 'JIRA_SPRINT_FILE']) delete env[key];
Object.assign(env, {
  TRACKER: 'mock',
  // Written by seed.ts: mock/sprint.json plus the time / review demo cases, and one failed Jira write.
  JIRA_MOCK_FILE: path.join(TMP, 'sprint.json'),
  JIRA_MOCK_FAILURES_FILE: path.join(TMP, 'failures.json'),
  WORK_MONITOR_PORT: '4318',
  WORK_MONITOR_EVENTS: path.join(TMP, 'events.jsonl'),
  WORK_MONITOR_CONTEXT_DIR: path.join(TMP, 'context'),
  RUNNER_REPO: path.join(TMP, 'runner', 'repo'),
  RUNNER_BASE_BRANCH: 'main',
  RUNNER_WORKTREE_ROOT: path.join(TMP, 'runner', 'repo-worktrees'),
  RUNNER_AGENTS_FILE: path.join(TMP, 'agents.json'),
  RUNNER_HARNESS: 'opencode',
  RUNNER_OPENCODE_AUTO: '1',
  DIFF_IGNORE: 'dist,coverage',
});

console.log('Demo board: http://localhost:4318  (Ctrl+C để dừng)');
const child = spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', server], { env, stdio: 'inherit' });
child.on('error', (e) => {
  console.error(e.message);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
