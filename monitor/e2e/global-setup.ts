import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Fresh events file per run so the board never reads or writes ~/.work-monitor/events.jsonl.
export default function globalSetup(): void {
  const repoRoot = path.resolve(__dirname, '../..');
  const dir = path.join(__dirname, '.tmp');
  fs.mkdirSync(dir, { recursive: true });
  // Fixture docs: fixtures/agent-work/<KEY>/*.md are copied to .tmp/repo/.agent-work/<KEY>/, and one runner event
  // points each fixture card at that repo, so the board lists them as 📄 docs (docsDir = cwd/.agent-work/<KEY>).
  const repo = path.join(dir, 'repo');
  fs.rmSync(repo, { recursive: true, force: true });
  const fixtures = path.join(__dirname, 'fixtures', 'agent-work');
  const keys = fs.existsSync(fixtures) ? fs.readdirSync(fixtures) : [];
  const ts = new Date().toISOString();
  const lines = keys.map((key) => {
    fs.cpSync(path.join(fixtures, key), path.join(repo, '.agent-work', key), { recursive: true });
    return JSON.stringify({ source: 'runner', event: 'run-end', task: key, ts, cwd: repo });
  });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), lines.map((l) => `${l}\n`).join(''));
  // The /next spec needs the new web build. Built only when missing: run the build by hand after web changes.
  if (!fs.existsSync(path.join(repoRoot, 'monitor', 'web', 'dist', 'index.html'))) {
    execSync('npm run build -w @work-monitor/web', { cwd: repoRoot, stdio: 'inherit' });
  }
}
