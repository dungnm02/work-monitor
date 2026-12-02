import { execSync } from 'node:child_process';
import path from 'node:path';

// Plain-JS helper shared with server.js and doctor.js; it has no .d.ts, so the call is typed here.
const { webBuildInputs, webBuildStatus } = require('../lib/web-build') as {
  webBuildInputs: (root?: string) => { distIndex: string; srcDirs: string[]; nodeModules: string };
  webBuildStatus: (inputs: { distIndex: string; srcDirs: string[]; nodeModules: string }) => string;
};

// Fixtures are built by prepare-fixtures.cjs inside the webServer command (see playwright.config.ts).
// Here: the specs need the current web build (served at /). Rebuild it when missing or older than any source.
export default function globalSetup(): void {
  const root = path.resolve(__dirname, '../..');
  const inputs = webBuildInputs(root);
  // vite.config.* is not in the shared rule (server/doctor only warn); the specs must rebuild for it.
  inputs.srcDirs.push(path.join(root, 'monitor', 'web', 'vite.config.mts'));
  if (webBuildStatus(inputs) !== 'ok') {
    execSync('npm run build -w @work-monitor/web', { cwd: root, stdio: 'inherit' });
  }
}
