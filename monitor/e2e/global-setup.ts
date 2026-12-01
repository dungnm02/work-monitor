import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Fresh events file per run so the board never reads or writes ~/.work-monitor/events.jsonl.
export default function globalSetup(): void {
  const repoRoot = path.resolve(__dirname, '../..');
  const dir = path.join(__dirname, '.tmp');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), '');
  // The /next spec needs the new web build. Built only when missing: run the build by hand after web changes.
  if (!fs.existsSync(path.join(repoRoot, 'monitor', 'web', 'dist', 'index.html'))) {
    execSync('npm run build -w @work-monitor/web', { cwd: repoRoot, stdio: 'inherit' });
  }
}
