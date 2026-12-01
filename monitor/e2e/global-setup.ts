import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Fixtures are built by prepare-fixtures.cjs inside the webServer command (see playwright.config.ts).
// Here: the specs need the new web build (served at /). Built only when missing: run the build by hand after web changes.
export default function globalSetup(): void {
  const repoRoot = path.resolve(__dirname, '../..');
  if (!fs.existsSync(path.join(repoRoot, 'monitor', 'web', 'dist', 'index.html'))) {
    execSync('npm run build -w @work-monitor/web', { cwd: repoRoot, stdio: 'inherit' });
  }
}
