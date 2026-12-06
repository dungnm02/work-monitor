'use strict';
// Builds monitor/demo/.tmp for `npm run demo`: a sandbox repo with worktrees and agent docs, a bare origin with PR
// branches, and the demo events. Rebuilt from scratch on every run; nothing outside .tmp is written.
// CommonJS-format TS: monitor/demo has no package.json "type", and its playwright.config.ts needs __dirname.
const { execFileSync } = require('node:child_process') as typeof import('node:child_process');
const fs = require('node:fs') as typeof import('node:fs');
const path = require('node:path') as typeof import('node:path');

const ROOT = path.join(__dirname, '.tmp');
const REPO = path.join(ROOT, 'runner', 'repo');
const WORKTREE = path.join(ROOT, 'runner', 'repo-worktrees', 'ABC-102');
const ORIGIN = path.join(ROOT, 'origin.git');
const TASK = path.join(REPO, '.agent-work', 'ABC-101');

fs.rmSync(ROOT, { recursive: true, force: true });
fs.mkdirSync(ROOT, { recursive: true });

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function commit(message: string): void {
  git(REPO, 'add', '-A');
  git(REPO, 'commit', '-q', '-m', message);
}

function taskCommit(message: string): void {
  git(TASK, 'add', '-A');
  git(TASK, 'commit', '-q', '-m', message);
}

// Long appendix: keeps the doc past the viewer's lazy-render threshold, so wide mode / TOC / zoom have real content.
function appendix(count: number): string {
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    return `### A9.${n} Edge case ${n}
When the identity provider returns an error at step ${n}, the login page must keep the entered email, show a
non-blocking error and offer a retry without a full page reload. The retry reuses the same request id, so the
provider can drop a duplicated attempt. Audit trail: \`sso.login.error\`, request id, provider status and a
redacted email. This case is covered by acceptance test AT-${String(n).padStart(2, '0')}.`;
  }).join('\n\n');
}

const analysis = `# ABC-101 — Analysis: SSO login

- Task: ABC-101 · Login with SSO
- Mode: analyze · Size: M · Confidence: medium
- Sources: Jira description, Confluence "Đặc tả luồng đăng nhập", design review R1

## 1. Context

The current login form asks for a password. The company now requires SSO through the identity provider for
every employee account. Users with an active provider session must enter the main screen without seeing the
form again.

### 1.1 Current flow

1. User opens the login page.
2. Browser loads the form and restores the last email from local storage.
3. Submit posts to the authentication service.
4. On success the service returns a session cookie and the app navigates to the main screen.

### 1.2 Constraints

- The provider redirect URI is fixed per environment and is configured outside this repository.
- The current session cookie format cannot change in this phase.
- The existing password login stays for external contractor accounts.

## 2. Goals and non-goals

### Goals

- Let every employee sign in through the provider with one click.
- Reuse an active provider session without showing the login form.
- Keep the password login available for contractor accounts.
- Return clear errors for a locked account, a cancelled consent screen and an expired code.

### Non-goals

- Changing the session cookie format.
- Adding multi-factor enrollment inside the app.
- Migrating contractor accounts to SSO in this phase.

## 3. User stories

### US-1 — One-click employee login

**Given** I am an employee with no active provider session
**When** I open the login page and press "Sign in with SSO"
**Then** I am sent to the provider and returned to the main screen after a successful sign-in.

### US-2 — Reuse an active provider session

**Given** I already signed in to the provider in this browser
**When** I open the login page
**Then** the app checks the provider session and goes straight to the main screen without showing the form.

### US-3 — Locked account

**Given** my provider account is locked
**When** I finish the provider step
**Then** the login page shows a locked-account message and a link to the support desk, and no session is created.

### US-4 — Contractor fallback

**Given** I am a contractor with a local account
**When** I open the login page
**Then** I can expand "Use password" and sign in with the existing form.

## 4. Functional requirements

| ID | Priority | Area | Requirement | Trigger | Expected result | Data | Owner | Notes |
|---|---|---|---|---|---|---|---|---|
| FR-001 | Must | Login page | Show "Sign in with SSO" above the password form and make it the primary button | Page load, no active provider session | Button visible, keyboard focusable, label from i18n bundle | Provider display name | FE | Keep the password form collapsed by default |
| FR-002 | Must | Session check | Check the provider session before rendering the password form | Page load | Active session skips the form and enters the main screen | Session probe result | FE + Auth | Probe timeout 3 s, then fall back to the form |
| FR-003 | Must | Redirect | Build the authorization URL with state, nonce and the environment redirect URI | SSO button pressed | Browser navigates to the provider | state, nonce, redirect URI | Auth | state stored for 10 min only |
| FR-004 | Must | Callback | Validate state and nonce, then exchange the code for tokens | Provider redirects back | Tokens stored in the auth service, session cookie set | code, state, nonce | Auth | Reject a replayed state with a readable error |
| FR-005 | Must | Errors | Map provider errors to locked, cancelled, expired and unknown messages | Callback error | Human-readable message and a retry link; no session | provider error code | FE | Never show raw provider text |
| FR-006 | Should | Audit | Record login outcome without an email in clear text | Every attempt | Audit line with request id, outcome and redacted email | request id, outcome | BE | Retention follows the security policy |
| FR-007 | Should | Logout | Clear both the app session and the provider session | Logout pressed | User returns to the login page; the next visit asks the provider again | session ids | FE + Auth | Provider logout URL is configured per environment |
| FR-008 | Could | Remember | Restore the last email for the password form only | Page load | Password form is prefilled, SSO flow is unchanged | last email | FE | Never store tokens in local storage |
| FR-009 | Must | Accessibility | Keep focus order and announce login errors | Keyboard or screen reader use | Focus returns to the error summary; error is announced once | error message id | FE | Test with the desktop screen reader |
| FR-010 | Must | Security | Use the authorization code flow with PKCE and a strict redirect URI allow-list | Any login attempt | No implicit token in the URL; unknown redirect URI is refused | code verifier | Auth | Verify the allow-list per environment |

## 5. Non-functional requirements

- First meaningful paint of the login page stays under one second on the office network.
- The session probe must never block the password form for more than three seconds.
- No token, code or provider error body is written to the browser console or the audit log.
- The flow works in the current Chrome and Edge versions used by the company.

## 6. Data model

| Field | Type | Required | Source | Notes |
|---|---|---|---|---|
| requestId | string | yes | FE | Correlates the probe, redirect and callback |
| state | string | yes | FE | Random, single use, expires after 10 minutes |
| nonce | string | yes | FE | Checked against the id token |
| codeVerifier | string | yes | FE | PKCE, kept in session storage only |
| providerError | string | no | Provider | Mapped before it reaches the UI |
| lockedReason | string | no | Auth | Support desk link depends on it |

## 7. Acceptance criteria

- [ ] An employee with no provider session can sign in with one click and reaches the main screen.
- [ ] An employee with an active provider session never sees the password form.
- [ ] A locked account sees the locked message and no session cookie is created.
- [ ] A contractor can still sign in with the password form.
- [ ] Cancelling the consent screen returns to the login page with a retry link.
- [ ] Replaying the callback state is refused.
- [ ] Keyboard focus returns to the error summary after a failed attempt.

## 8. Open questions

- **[NEEDS CLARIFICATION: Q1]** Must the provider logout also end the app session for a contractor account that
  shares the same browser profile? The security team has not answered; assume yes for now.
- Q2: Which support desk URL is correct for the company domain? The current page links to the internal help desk.
- Q3: Is the provider session probe allowed on the public login page, or only after a user action?

## 9. Appendix — edge cases

${appendix(24)}
`;

const design = `# ABC-101 — Design: SSO login

## 1. Summary

The login page becomes a small state machine: probe, redirect, callback, session. The auth service owns token
exchange and cookie creation; the frontend only builds the request, validates the reply shape and renders errors.
The password form stays behind a disclosure control for contractor accounts.

## 2. Flow

${'```'}mermaid
flowchart LR
  A[Open login page] --> B{Provider session?}
  B -- Yes --> C[Main screen]
  B -- No --> D[Show SSO primary button]
  D --> E[Redirect to provider]
  E --> F{Consent result}
  F -- Cancelled --> G[Login page with retry]
  F -- Error --> H[Map provider error]
  F -- Code --> I[Auth service exchange]
  I --> J{Valid state and nonce?}
  J -- No --> H
  J -- Yes --> C
${'```'}

## 3. Sequence

${'```'}mermaid
sequenceDiagram
  participant U as User
  participant P as Login page
  participant A as Auth service
  participant I as Identity provider
  U->>P: Open login page
  P->>A: POST /sso/probe
  A->>I: Check session
  I-->>A: active or none
  A-->>P: session state
  alt active
    P->>U: Main screen
  else none
    U->>P: Sign in with SSO
    P->>I: Authorization request (state, nonce, PKCE)
    I-->>P: Redirect with code
    P->>A: POST /sso/callback
    A->>I: Exchange code
    I-->>A: Tokens
    A-->>P: Session cookie
    P->>U: Main screen
  end
${'```'}

## 4. Data model

| Entity | Field | Type | Required | Source | Consumed by | Retention | Sensitive | Notes |
|---|---|---|---|---|---|---|---|---|
| LoginRequest | requestId | string | yes | FE | Auth, audit | one day | no | Random UUID per page load |
| LoginRequest | state | string | yes | FE | Auth | ten minutes | yes | Single use, session storage |
| LoginRequest | nonce | string | yes | FE | Auth | ten minutes | yes | Checked against the id token |
| LoginRequest | codeVerifier | string | yes | FE | Auth | ten minutes | yes | PKCE verifier, never logged |
| LoginResult | outcome | enum | yes | Auth | FE, audit | one day | no | ok, locked, cancelled, expired, error |
| LoginResult | providerCode | string | no | Provider | Auth | one day | yes | Mapped before display |
| Session | cookie | string | yes | Auth | Browser | eight hours | yes | HttpOnly, SameSite=Lax |
| Session | userId | string | yes | Auth | App | eight hours | no | Internal id only |

## 5. Interface

${'```'}ts
export interface SsoProbe {
  active: boolean;
  displayName?: string;
}

export interface SsoCallback {
  code: string;
  state: string;
}

export type LoginError = 'locked' | 'cancelled' | 'expired' | 'unknown';

export interface LoginPageState {
  phase: 'probe' | 'form' | 'redirect' | 'callback' | 'error';
  error?: LoginError;
  requestId: string;
}
${'```'}

## 6. Failure handling

- Probe timeout: show the password form and the SSO button; do not retry automatically.
- Callback state mismatch: clear the stored state, show "Phiên đăng nhập đã hết hạn", keep the email.
- Provider cancelled: return to the form with a retry link, no audit warning.
- Locked account: show the support desk link and do not create a session.
- Token exchange error: log the request id only; the user sees a generic message.

## 7. Rollout

1. Ship behind the feature flag \`sso-login\` for the pilot group.
2. Enable for one department, watch the audit outcomes for a day.
3. Enable for all employees; keep the password form for contractors.
4. Remove the flag after two clean weeks.

## 8. Appendix — review notes

${appendix(18)}
`;

const designV1 = `# ABC-101 — Design: SSO login

## 1. Summary

The login page probes the auth service for an active provider session before it renders the form. With no active
session it shows "Sign in with SSO" as the primary button and keeps the password form behind a disclosure.

## 2. Flow

1. Open the login page.
2. Ask the auth service for the provider session.
3. Active session: go to the main screen.
4. Otherwise: show the SSO button; a press redirects to the provider.
5. Callback: the auth service checks state and nonce, exchanges the code and sets the session cookie.

## 3. Failure handling

- Probe timeout after 5 s: show the password form and the SSO button.
- Provider cancelled: return to the form with a retry link.
- Token exchange error: show a generic message and log the request id.

## 4. Rollout

1. Ship behind the feature flag \`sso-login\` for the pilot group.
2. Enable for all employees; keep the password form for contractors.
`;

const designV2 = `# ABC-101 — Design: SSO login

## 1. Summary

The login page becomes a small state machine: probe, redirect, callback, session. The auth service owns token
exchange and cookie creation; the frontend builds the request, checks the reply shape and renders errors.

## 2. Flow

1. Open the login page.
2. Ask the auth service for the provider session.
3. Active session: go to the main screen.
4. Otherwise: show the SSO button; a press redirects to the provider.
5. Callback: the auth service checks state and nonce, exchanges the code and sets the session cookie.

## 3. Sequence

${'```'}mermaid
sequenceDiagram
  participant U as User
  participant P as Login page
  participant A as Auth service
  participant I as Identity provider
  U->>P: Open login page
  P->>A: POST /sso/probe
  A->>I: Check session
  I-->>A: active or none
  A-->>P: session state
  P->>I: Authorization request (state, nonce, PKCE)
  I-->>P: Redirect with code
  P->>A: POST /sso/callback
  A->>I: Exchange code
  I-->>A: Tokens
  A-->>P: Session cookie
  P->>U: Main screen
${'```'}

## 4. Failure handling

- Probe timeout after 5 s: show the password form and the SSO button.
- Callback state mismatch: clear the stored state, show "Phiên đăng nhập đã hết hạn", keep the email.
- Provider cancelled: return to the form with a retry link.
- Locked account: show the support desk link and do not create a session.
- Token exchange error: show a generic message and log the request id.

## 5. Rollout

1. Ship behind the feature flag \`sso-login\` for the pilot group.
2. Enable for all employees; keep the password form for contractors.
`;

const plan = `# ABC-101 — PLAN

1. Add the provider probe to the login page state machine.
2. Build the authorization URL with state, nonce and PKCE.
3. Handle the callback and map provider errors to the four messages.
4. Keep the password form behind "Use password" for contractor accounts.
5. Add tests for US-1…US-4 and the cancelled consent screen.

## Files

- src/login/LoginPage.tsx
- src/login/sso.ts
- src/login/sso.test.ts
`;

const reviewDesign = `# ABC-111 — Design review: Upload avatar

- Target: design · Mode: peer · Reviewed at: 2026-12-02
- Source: ABC-110 / ABC-111 design package

## Summary

| Severity | Count | Blocks release |
|---|---|---|
| Blocker | 1 | yes |
| Major | 2 | yes |
| Minor | 3 | no |
| Nit | 2 | no |

## Blocker

### B1 — No limit on the uploaded file size

The design accepts any file and reads it into memory before resizing. A 200 MB upload would block the browser
tab and can exhaust the server memory. Add a 5 MB client check, a server-side limit, and a readable error.

## Major

### M1 — Accepted formats are not enforced on the server

The picker filters images, but the upload endpoint trusts the content type. Validate the magic bytes and reject
SVG with embedded script; store the file outside the web root.

### M2 — No EXIF stripping step

Camera photos carry GPS coordinates. The resize step must strip metadata and the design must say which fields
survive (orientation only).

## Minor

### m1 — Progress state has no cancel action

A slow connection leaves the dialog with a spinner and no way out. Add a cancel button that aborts the request.

### m2 — Error text is not translatable

The copy is hard-coded in the mock. Move it to the i18n bundle and add the Vietnamese and English strings.

### m3 — Avatar crop is not keyboard accessible

The crop handles only support pointer drag. Provide arrow-key movement and a reset control.

## Nit

### n1 — Preview uses a square for every source ratio

Document that the preview is intentionally square and that the stored file keeps the original ratio.

### n2 — Loading skeleton has three bars

One bar matches the final layout better; the extra bars shift the content when the avatar arrives.

## Next step

Fix B1 and both Major findings, then update the design page. Minor and Nit findings can ship later.
`;

// Sandbox repo: main is the baseline, two PR branches match ABC-095 for the peer review card.
write(path.join(REPO, 'package.json'), JSON.stringify({ name: 'demo-fe-app', version: '1.0.0', private: true }, null, 2) + '\n');
write(path.join(REPO, 'README.md'), '# Demo FE app\n\nSandbox repo for the Work Monitor demo. Nothing here is deployed.\n');
write(path.join(REPO, 'src', 'app.ts'), "export const greet = (name: string): string => 'Hello ' + name;\n");
write(path.join(REPO, 'src', 'theme.ts'), "export const colors = { background: '#ffffff', text: '#111827', accent: '#2563eb' };\n");

git(REPO, 'init', '-q', '-b', 'main');
git(REPO, 'config', 'user.email', 'demo@example.invalid');
git(REPO, 'config', 'user.name', 'Work Monitor demo');
commit('init');

execFileSync('git', ['init', '-q', '--bare', ORIGIN], { cwd: ROOT });
git(REPO, 'remote', 'add', 'origin', ORIGIN);
git(REPO, 'push', '-q', '-u', 'origin', 'main');

// Feature branch: the real diff the code review card points at.
git(REPO, 'checkout', '-q', '-b', 'feature/ABC-095-dark-mode');
write(path.join(REPO, 'src', 'theme.ts'), "export const colors = { background: '#0f172a', text: '#e2e8f0', accent: '#60a5fa' };\n");
write(path.join(REPO, 'src', 'dark-mode.ts'), "export const prefersDark = (): boolean => globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;\n");
commit('feat: add dark mode palette');
git(REPO, 'push', '-q', 'origin', 'feature/ABC-095-dark-mode');
git(REPO, 'checkout', '-q', 'main');

// Second matching branch: the review dialog shows a datalist instead of filling one branch.
git(REPO, 'checkout', '-q', '-b', 'fix/ABC-095-contrast');
write(path.join(REPO, 'src', 'theme.ts'), "export const colors = { background: '#ffffff', text: '#0b1220', accent: '#1d4ed8' };\n");
write(path.join(REPO, 'src', 'contrast.ts'), "export const contrastRatio = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);\n");
commit('fix: raise text contrast');
git(REPO, 'push', '-q', 'origin', 'fix/ABC-095-contrast');
git(REPO, 'checkout', '-q', 'main');

// The peer review card has no worktree: its Diff tab reads this patch before any run.
write(path.join(REPO, '.agent-work', 'ABC-112', 'diff.patch'), git(REPO, 'diff', 'main...feature/ABC-095-dark-mode') + '\n');

// ABC-102 worktree: real source changes plus agent/build noise that every diff must hide.
git(REPO, 'worktree', 'add', '-q', '-b', 'feature/ABC-102-order-filters', WORKTREE, 'main');
write(path.join(WORKTREE, 'src', 'app.ts'), "export const greet = (name: string): string => 'Xin chào ' + name;\n");
write(path.join(WORKTREE, 'src', 'order-filter.ts'), "export interface Order { id: string; status: 'new' | 'done'; total: number }\n\nexport const activeOrders = (orders: Order[]): Order[] => orders.filter((o) => o.status !== 'done');\n");
write(path.join(WORKTREE, 'src', 'filter.ts'), "export const byMinTotal = (min: number) => (order: { total: number }): boolean => order.total >= min;\n");
write(path.join(WORKTREE, '.agent-work', 'ABC-102', 'PLAN.md'), '# ABC-102 — Plan\n\n1. Add the order filter model.\n2. Wire the filter bar.\n3. Test the empty state.\n');
write(path.join(WORKTREE, 'dist', 'bundle.js'), '(()=>{console.log("built output, hidden from the diff")})();\n');
write(path.join(WORKTREE, 'coverage', 'lcov.info'), 'TN:\nSF:src/order-filter.ts\nDA:1,1\nend_of_record\n');

// Docs the board lists as ✦ on the cards; the events point each card at this repo.
write(path.join(REPO, '.agent-work', 'ABC-111', 'review-design.md'), reviewDesign);

// ABC-101's docs are a history repo (docs/09 §2.5): design.md has three versions, and PLAN.md was built
// on the first analysis.md, so the board marks it stale (§2.7).
write(path.join(TASK, '.gitignore'), 'runs/\ncontext/\ndiff.patch\nchanges/\n');
write(path.join(TASK, 'analysis.md'), analysis.replace('Confidence: medium', 'Confidence: low'));
git(TASK, 'init', '-q');
git(TASK, 'config', 'user.email', 'work-monitor');
git(TASK, 'config', 'user.name', 'work-monitor');
taskCommit('run 1 · analyze · done');
const analysisV1 = git(TASK, 'rev-parse', 'HEAD');
write(path.join(TASK, 'PLAN.md'), `<!-- based-on: analysis.md@${analysisV1} -->\n${plan}`);
taskCommit('run 2 · plan · done');
write(path.join(TASK, 'design.md'), designV1);
taskCommit('run 3 · design · needs-fix');
write(path.join(TASK, 'design.md'), designV2);
taskCommit('run 4 · design · needs-fix');
write(path.join(TASK, 'analysis.md'), analysis);
taskCommit('run 5 · analyze · done');
write(path.join(TASK, 'design.md'), design);
taskCommit('run 6 · design · done');

// ABC-101: the analyzer/reviewer finished, so the card sits in "Chờ bạn" with docs. ABC-111: marked "đang chờ"
// so the seed has one free WIP slot: a run on ABC-102 can start right away.
const now = new Date();
const ts = now.toISOString();

// Time-tracking demo (docs/superpowers/plans/2026-12-06-jira-safety-and-time.md), relative to now so it works any day.
// shortcut: run before 05:00 and the morning events fall on yesterday; fine for a demo.
const pad = (n: number): string => String(n).padStart(2, '0');
const minutesAgo = (m: number): Date => new Date(now.getTime() - m * 60e3);
// Jira worklog `started`: local time with a ±hhmm offset.
function jiraTime(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00.000${sign}${pad(Math.floor(Math.abs(off) / 60))}${pad(Math.abs(off) % 60)}`;
}
const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
const ymd = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Activity the hooks would have written: ABC-101 for 3 h (5 h → 2 h ago), then ABC-102 and ABC-105 interleaved every
// 10 min for 50 min (J5: each minute counts for one task only). `prompt` is what a harness hook sends.
const activity: { task: string; at: Date }[] = [];
for (let m = 300; m >= 120; m -= 10) activity.push({ task: 'ABC-101', at: minutesAgo(m) });
for (let m = 110, i = 0; m >= 60; m -= 10, i++) activity.push({ task: i % 2 ? 'ABC-105' : 'ABC-102', at: minutesAgo(m) });
const events = [
  ...activity.map(({ task, at }) => ({ source: 'claude', event: 'prompt', task, ts: at.toISOString(), cwd: REPO })),
  // The interleaved cards go back to "Cần làm", so the demo still has a free WIP slot.
  { source: 'board', event: 'move', task: 'ABC-102', column: 'todo', ts: minutesAgo(55).toISOString(), cwd: REPO },
  { source: 'board', event: 'move', task: 'ABC-105', column: 'todo', ts: minutesAgo(55).toISOString(), cwd: REPO },
  // Two newest runs for the progress views: a failed implement and a done plan. Each run-end moves its card to the WIP
  // column "Chờ bạn", so a move right after puts it back in To Do and keeps the free WIP slot.
  { source: 'runner', event: 'run-start', task: 'ABC-103', ts: minutesAgo(12).toISOString(), cwd: REPO, action: 'implement', harness: 'claude' },
  {
    source: 'runner',
    event: 'run-end',
    task: 'ABC-103',
    ts: minutesAgo(8).toISOString(),
    cwd: REPO,
    action: 'implement',
    harness: 'claude',
    exitCode: 1,
    steps: [{ step: 1, of: 7, label: 'Đọc PLAN.md', at: minutesAgo(8).toISOString() }],
    failReason: 'claude chưa đăng nhập',
    failHint: 'Đăng nhập lại CLI claude rồi chạy lại',
  },
  { source: 'board', event: 'move', task: 'ABC-103', column: 'todo', ts: minutesAgo(7).toISOString(), cwd: REPO },
  { source: 'runner', event: 'run-start', task: 'ABC-105', ts: minutesAgo(20).toISOString(), cwd: REPO, action: 'plan', harness: 'claude' },
  {
    source: 'runner',
    event: 'run-end',
    task: 'ABC-105',
    ts: minutesAgo(14).toISOString(),
    cwd: REPO,
    action: 'plan',
    harness: 'claude',
    exitCode: 0,
    steps: [{ step: 6, of: 6, label: 'Kiểm tra plan', at: minutesAgo(14).toISOString() }],
    status: { status: 'done', output: 'PLAN.md: 5 file cần sửa, 8 test case', next: 'Bạn duyệt plan' },
  },
  { source: 'board', event: 'move', task: 'ABC-105', column: 'todo', ts: minutesAgo(13).toISOString(), cwd: REPO },
  { source: 'runner', event: 'run-end', task: 'ABC-101', ts, cwd: REPO, status: { status: 'done', step: 'P10', next: 'Self test SSO login' } },
  { source: 'board', event: 'wait', task: 'ABC-111', on: true, reason: 'Chờ BA trả lời', ts: new Date(now.getTime() - 2 * 864e5).toISOString(), cwd: REPO },
];

// The demo's own sprint: mock/sprint.json (the e2e fixture, untouched) plus the time and review cases.
const mock = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'mock', 'sprint.json'), 'utf8')) as { sprint: Record<string, unknown>; issues: Record<string, unknown>[] };
mock.sprint = { ...mock.sprint, start: `${ymd(monday)}T00:00:00Z`, end: `${ymd(new Date(monday.getTime() + 11 * 864e5))}T23:59:59Z` };
for (const it of mock.issues) {
  // J4: 2 h logged by hand in Jira today on the Implement sub-task; the board's draft for ABC-101 drops by 2 h.
  if (it.key === 'ABC-109') it.myWorklogs = [{ started: jiraTime(minutesAgo(280)), minutes: 120, comment: 'Log tay trên Jira' }];
}
const desc = (what: string, why: string, extra = ''): string => `*What needs to be done:* ${what}\n*Why it must be done:* ${why}${extra}`;
mock.issues.push(
  // J6: the parent has no OE of its own; its hours come from the sub-tasks, so no "thiếu OE" on the parent.
  // "new" keeps a WIP slot free for trying a run; its sub-task in progress shows the parent proposal.
  { key: 'ABC-120', summary: 'Trang hồ sơ người dùng', subtask: false, statusCategory: 'new', due: ymd(new Date(monday.getTime() + 4 * 864e5)) },
  { key: 'ABC-121', summary: 'Analyze user profile', subtask: true, statusCategory: 'done', parentKey: 'ABC-120', oe: 3600, remaining: 0, logged: 3600,
    description: desc('Trang hồ sơ: ảnh, tên, số điện thoại.', 'Người dùng tự sửa thông tin.', '\n*Analyze:* Form 3 trường, lưu qua API profile.\n*Related documents:*\n- BA: N/A\n- UI: N/A') },
  { key: 'ABC-122', summary: 'Design user profile', subtask: true, statusCategory: 'indeterminate', parentKey: 'ABC-120', oe: 10800, remaining: 5400, logged: 5400,
    myWorklogs: [{ started: jiraTime(minutesAgo(100)), minutes: 90, comment: 'Vẽ màn hồ sơ' }],
    description: '*Related documents:*\n- Design: https://example.atlassian.net/wiki/spaces/ABC/pages/122/Profile-design' },
  // "Preview" in a title is not a review card (\breview\b).
  { key: 'ABC-123', summary: 'Preview ảnh trước khi upload', subtask: false, statusCategory: 'new', oe: 7200, remaining: 7200, logged: 0 },
);
write(path.join(ROOT, 'sprint.json'), JSON.stringify(mock, null, 2));
// J1: one worklog the Jira sync could not write: a banner with Thử lại / Bỏ qua and a danger flag on ABC-102.
write(path.join(ROOT, 'failures.json'), JSON.stringify([
  { id: 'demo-fail-1', key: 'ABC-116', type: 'worklog', minutes: 45, error: 'Jira 502 Bad Gateway', at: minutesAgo(30).toISOString() },
], null, 2));
fs.writeFileSync(path.join(ROOT, 'events.jsonl'), events.map((e) => JSON.stringify(e) + '\n').join(''));

console.log(`Demo data ready: ${ROOT}`);
