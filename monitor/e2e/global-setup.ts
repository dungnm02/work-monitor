import fs from 'node:fs';
import path from 'node:path';

// Fresh events file per run so the board never reads or writes ~/.work-monitor/events.jsonl.
export default function globalSetup(): void {
  const dir = path.join(__dirname, '.tmp');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), '');
}
