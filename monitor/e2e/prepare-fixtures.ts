// Builds the e2e fixtures, then exits. Run by the Playwright webServer command right before the board starts, so the
// server never sees a half-built fixture (Playwright may start webServer before globalSetup).
// - .tmp/events.jsonl: one runner event per fixtures/agent-work/<KEY>/ pointing the card at .tmp/repo, whose
//   .agent-work/<KEY>/ holds a copy of those docs (the board lists them as ✦ docs);
//   ABC-101 also gets a Self test step (P10), so the board proposes its Jira sub-task changes;
// - .tmp/runner/repo: git repo on `main`; .tmp/runner/repo-worktrees/ABC-102 on feature/ABC-102 with a ~300 KB
//   package-lock.json change, a source change and an untracked file (🔀 Diff with a collapsed lockfile);
// - .tmp/fakebin: a fake `claude` (sh + .cmd) first on PATH, so ▶ in a test never starts a real agent.
// CommonJS-format TS: monitor/e2e has no package.json "type", and its playwright.config.ts needs __dirname.

const { execFileSync } = require('node:child_process') as typeof import('node:child_process');
const fs = require('node:fs') as typeof import('node:fs');
const path = require('node:path') as typeof import('node:path');

const dir = path.join(__dirname, '.tmp');
fs.mkdirSync(dir, { recursive: true });

const docsRepo = path.join(dir, 'repo');
fs.rmSync(docsRepo, { recursive: true, force: true });
const fixtures = path.join(__dirname, 'fixtures', 'agent-work');
const keys = fs.existsSync(fixtures) ? fs.readdirSync(fixtures) : [];
const ts = new Date().toISOString();
const lines = keys.map((key) => {
  fs.cpSync(path.join(fixtures, key), path.join(docsRepo, '.agent-work', key), { recursive: true });
  return JSON.stringify({ source: 'runner', event: 'run-end', task: key, ts, cwd: docsRepo });
});
// ABC-101 is in Self test (step P10): its phase then has ABC-114 `new` and ABC-109 still In Progress, so the board
// proposes Implement → Done and Self test → In Progress. Only a status line carries a step to the board. It is the
// newest event of the card, so it replaces the run-end above (same ts: the later line wins).
lines.push(
  JSON.stringify({
    source: 'runner',
    event: 'run-end',
    task: 'ABC-101',
    ts,
    cwd: docsRepo,
    status: { status: 'done', step: 'P10', next: 'Self test SSO login' },
  }),
);
// ABC-103 has a failed run in its newest run-end (progress.spec): the reason and hint show on the card and in the
// Tiến độ tab. A failed run-end moves the card to "Chờ bạn", a WIP column: the move back to To Do keeps the WIP count
// the other specs expect.
const failStart = new Date(Date.now() - 8 * 60e3).toISOString();
const failEnd = new Date(Date.now() - 5 * 60e3).toISOString();
const failMove = new Date(Date.now() - 4 * 60e3).toISOString();
lines.push(
  JSON.stringify({
    source: 'runner',
    event: 'run-start',
    task: 'ABC-103',
    ts: failStart,
    cwd: docsRepo,
    action: 'implement',
    harness: 'claude',
  }),
  JSON.stringify({
    source: 'runner',
    event: 'run-end',
    task: 'ABC-103',
    ts: failEnd,
    cwd: docsRepo,
    action: 'implement',
    harness: 'claude',
    exitCode: 1,
    steps: [{ step: 1, of: 7, label: 'Đọc PLAN.md', at: failEnd }],
    failReason: 'claude chưa đăng nhập',
    failHint: 'Đăng nhập lại CLI claude rồi chạy lại',
  }),
  JSON.stringify({ source: 'board', event: 'move', task: 'ABC-103', column: 'todo', ts: failMove, cwd: docsRepo }),
);
fs.writeFileSync(path.join(dir, 'events.jsonl'), lines.map((l) => `${l}\n`).join(''));

const root = path.join(dir, 'runner');
fs.rmSync(root, { recursive: true, force: true });
const repo = path.join(root, 'repo');
fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
git(repo, 'init', '-q', '-b', 'main');
git(repo, 'config', 'user.email', 'e2e@example.invalid');
git(repo, 'config', 'user.name', 'e2e');
fs.writeFileSync(path.join(repo, 'package-lock.json'), '{\n  "lockfileVersion": 3\n}\n');
fs.writeFileSync(path.join(repo, 'src', 'app.ts'), 'export const greet = (name: string) => "Hello " + name;\n');
git(repo, 'add', '-A');
git(repo, 'commit', '-q', '-m', 'init');
const wt = path.join(root, 'repo-worktrees', 'ABC-102');
git(repo, 'worktree', 'add', '-q', '-b', 'feature/ABC-102', wt, 'main');
const packages = Array.from({ length: 3000 }, (_, i) => `    "node_modules/pkg-${i}": { "version": "1.0.${i}" }`).join(',\n');
fs.writeFileSync(path.join(wt, 'package-lock.json'), `{\n  "lockfileVersion": 3,\n  "packages": {\n${packages}\n  }\n}\n`);
fs.writeFileSync(path.join(wt, 'src', 'app.ts'), 'export const greet = (name: string) => "Xin chào " + name;\n');
fs.writeFileSync(path.join(wt, 'src', 'filter.ts'), 'export const active = (xs: { done: boolean }[]) => xs.filter((x) => !x.done);\n');

// ABC-112's review work dir under the runner's worktree root: its diff.patch wins over the repo's (review-flow.spec writes
// that one too, with the same theme hunk). It holds the PR tour (docs/13 §5.4 A) and the suggested comments (§5.1b).
const reviewWork = path.join(root, 'repo-worktrees', 'review-ABC-112', '.agent-work', 'ABC-112');
fs.mkdirSync(reviewWork, { recursive: true });
fs.writeFileSync(
  path.join(reviewWork, 'diff.patch'),
  [
    'diff --git a/src/app.ts b/src/app.ts',
    '--- a/src/app.ts',
    '+++ b/src/app.ts',
    '@@ -1 +1 @@',
    "-export const theme = 'light';",
    "+export const theme = 'dark';",
    'diff --git a/src/filter.ts b/src/filter.ts',
    '--- a/src/filter.ts',
    '+++ b/src/filter.ts',
    '@@ -1 +1 @@',
    '-export const active = (xs) => xs;',
    '+export const active = (xs: { done: boolean }[]) => xs.filter((x) => !x.done);',
    '',
  ].join('\n'),
);
fs.writeFileSync(
  path.join(reviewWork, 'tour.json'),
  JSON.stringify({
    purpose: 'Thêm theme tối và lọc việc chưa xong',
    groups: [
      {
        id: 'theme',
        title: 'Đổi theme',
        order: 1,
        why: 'Theme được đặt cứng thành dark',
        hunks: [{ file: 'src/app.ts', newStart: 1, label: 'red', reason: 'Giá trị theme đổi cho cả app' }],
      },
      {
        id: 'filter',
        title: 'Lọc việc chưa xong',
        order: 2,
        why: 'Chỉ đổi kiểu tham số',
        hunks: [{ file: 'src/filter.ts', newStart: 1, label: 'green', reason: 'Đổi kiểu, không đổi logic' }],
      },
    ],
  }),
);
fs.writeFileSync(
  path.join(reviewWork, 'suggested-comments.json'),
  JSON.stringify({
    event: 'COMMENT',
    summary: 'Hai điểm cần xem',
    comments: [
      { id: 'c1', path: 'src/app.ts', line: 1, severity: 'Major', body: 'Theme đang cố định dark, người dùng không đổi được.' },
      { id: 'c2', path: 'src/filter.ts', line: 1, severity: 'Nit', body: 'Có thể đặt tên kiểu tham số.' },
    ],
  }),
);

const bin = path.join(dir, 'fakebin');
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\necho "fake claude: run accepted"\nexit 0\n', { mode: 0o755 });
fs.writeFileSync(path.join(bin, 'claude.cmd'), '@echo fake claude: run accepted\r\n@exit /b 0\r\n');
// Fake gh for CODE_HOST=gh: `pr view` answers the PR of the mock review card ABC-112; no call reaches GitHub.
const fakeGh = path.join(bin, 'fake-gh.js');
fs.writeFileSync(
  fakeGh,
  [
    'const args = process.argv.slice(2);',
    "if (args[0] === 'pr' && args[1] === 'view') {",
    "  process.stdout.write(JSON.stringify({ number: 95, title: 'Dark mode', headRefName: 'feature/ABC-095-dark-mode', baseRefName: 'main', url: 'https://github.com/acme/app/pull/95', author: { login: 'alice' }, isDraft: false, headRefOid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }));",
    "} else if (args[0] === 'auth') { process.exit(0); }",
    "else { process.stderr.write('fake gh: unsupported ' + args.join(' ') + '\\n'); process.exit(1); }",
  ].join('\n'),
);
fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nexec node "${fakeGh}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(bin, 'gh.cmd'), `@node "${fakeGh}" %*\r\n@exit /b %ERRORLEVEL%\r\n`);

// .tmp/jira-failures.json: seeded failed outbox lines for JIRA_MOCK_FAILURES_FILE, so the e2e run can open the
// failure banner. The retry/dismiss spec consumes them; the other specs only see the banner while they exist.
fs.writeFileSync(
  path.join(dir, 'jira-failures.json'),
  JSON.stringify([
    { id: 'e2e-fail-worklog', key: 'ABC-101', type: 'worklog', minutes: 90, error: 'Mất mạng khi gọi Jira', at: ts },
    { id: 'e2e-fail-transition', key: 'ABC-110', type: 'transition', to: 'done', error: 'Bị khoá quyền', at: ts },
  ]),
);

// .tmp/docs-page.js: the DOCS_SCRIPT_PAGE fixture. Mock Jira links pages 101 and 102; 102 cannot be read.
fs.writeFileSync(
  path.join(dir, 'docs-page.js'),
  [
    "let s = '';",
    "process.stdin.on('data', (d) => (s += d));",
    "process.stdin.on('end', () => {",
    '  const { url } = JSON.parse(s);',
    "  if (url.includes('/pages/102/')) { process.stderr.write('Không có quyền đọc\\n'); process.exit(1); }",
    "  const ok = url.includes('/pages/101/');",
    "  const markdown = ok ? '## Đặc tả luồng đăng nhập\\n\\nCONTEXT_PAGE_MARKER\\n\\n```mermaid\\nflowchart TD\\n  A --> B\\n```' : '';",
    "  process.stdout.write(JSON.stringify({ title: ok ? 'Đặc tả luồng đăng nhập' : url, markdown }));",
    '});',
  ].join('\n'),
);
