// Work Monitor board server — plain Node, no dependencies beyond the repo. Started through monitor/server.js.
// Run: npm start   then open http://localhost:4317
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { webBuildInputs, webBuildStatus } from '../../lib/web-build.js';
import { loadConfig, MONITOR_DIR } from './config.ts';
import { createApp } from './http/app.ts';
import { newToken } from './http/security.ts';
import { writeKeepAlive } from './http/sse.ts';
import { createMonitor } from './monitor.ts';
import { createServices } from './services/index.ts';

const BROADCAST_MS = 60000;
const KEEP_ALIVE_MS = 25000;

// Startup build (not when WORK_MONITOR_WEB_DIST is set: tests never build). Runs the build once when it is missing,
// warns when it is older than the sources, and never refuses to run an existing (stale) build.
function ensureWebBuild(): void {
  const status = webBuildStatus(webBuildInputs(), fs);
  if (status === 'no-deps') {
    console.error('Chưa cài dependencies — chạy: npm ci && npm run build');
    process.exit(1);
  }
  if (status === 'missing') {
    console.log('Chưa có bản build của board — đang chạy npm run build…');
    const win = process.platform === 'win32';
    const r = spawnSync(win ? 'npm.cmd' : 'npm', ['run', 'build'], { cwd: path.join(MONITOR_DIR, '..'), stdio: 'inherit', shell: win });
    if (r.status !== 0) {
      console.error('Build lỗi — sửa lỗi rồi chạy lại: npm run build');
      process.exit(1);
    }
  } else if (status === 'stale') {
    console.warn('⚠ Bản build của board cũ hơn mã nguồn — chạy: npm run build để cập nhật');
  }
}

// A bad config (a renamed variable, a missing required one, an unknown harness) stops here with the one-line reason,
// not a stack trace.
function buildOrExit<T>(build: () => T): T {
  try {
    return build();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}

const config = buildOrExit(loadConfig);
// The composition root: adapters are built once here and injected into the monitor.
let onSyncDone = (): void => {};
const services = buildOrExit(() => createServices(config, { onDone: () => onSyncDone() }));
const monitor = createMonitor(config, services);
onSyncDone = monitor.pollJira;
const server = createApp(config, monitor, newToken());

if (!config.webDistOverride) ensureWebBuild();

// Only listen on loopback: the board is personal.
server.listen(config.port, '127.0.0.1', () => {
  console.log(`Work Monitor: http://localhost:${config.port}  (jira=${monitor.adapter.name}, docs=${services.docs.kind}, events=${config.eventsPath})`);
  console.log(config.runner ? `Runner: repo=${config.runner.repo} harness=${config.runner.harness} review=${config.runner.reviewHarness}` : 'Runner: tắt (chưa có RUNNER_REPO)');
});

fs.mkdirSync(path.dirname(config.eventsPath), { recursive: true });
fs.watchFile(config.eventsPath, { interval: 1000 }, () => {
  try {
    monitor.broadcast();
  } catch (e) {
    console.error('broadcast failed:', e); // same as pollJira: a throw here must not crash the watcher
  }
});
setInterval(monitor.pollJira, config.jiraPollMs);
// Silence and stall change with time, not with events: re-send the state every minute (broadcast skips unchanged JSON).
setInterval(() => {
  try {
    monitor.broadcast();
  } catch (e) {
    console.error('broadcast failed:', e);
  }
}, BROADCAST_MS);
setInterval(() => writeKeepAlive(monitor.clients), KEEP_ALIVE_MS);
monitor.pollJira();
