// npm run dev: rebuilds the new web app when its source changes, and restarts the server when its code changes.
// Plain Node, so the same on Windows and Linux (no extra dependency). The server reads web/dist on each request.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

const monitorDir = path.join(import.meta.dirname, '..', '..');
const root = path.join(monitorDir, '..');
const win = process.platform === 'win32';
const children: ChildProcess[] = [
  spawn(win ? 'npm.cmd' : 'npm', ['run', 'build:watch', '-w', '@work-monitor/web'], { cwd: root, stdio: 'inherit', shell: win }),
  spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', '--watch', `--env-file-if-exists=${path.join(monitorDir, '.env')}`, path.join(monitorDir, 'server.js')], {
    cwd: root,
    stdio: 'inherit',
    // build:watch above owns the build: the server must not start a second one (setting the dist path skips its startup build).
    env: { ...process.env, WORK_MONITOR_WEB_DIST: path.join(monitorDir, 'web', 'dist') },
  }),
];

let stopping = false;
function stop(code: number): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exitCode = code;
}
for (const child of children) child.on('exit', (code) => stop(code ?? 0));
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
