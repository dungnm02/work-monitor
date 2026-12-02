# Plan — OpenCode: setup to 100% and self-test with Playwright (opencode)

Run by: `opencode run --agent coder --auto` in the main checkout, branch `main`. Goal: prove, with evidence, that every OpenCode feature built on 2026-12-02 works on this machine, and leave a repeatable check (`npm run demo:check`). Report facts only: a step is "pass" only if you ran it and saw the expected output.

## Hard rules
- Never read, print or change `monitor/.env` values except: you may check that `RUNNER_OPENCODE_AUTO=1` is present (grep the key only). Never print `JIRA_TOKEN`.
- Never touch the board on port **4317** (the human's live board) except read-only `curl http://127.0.0.1:4317/api/state` status code. Use the demo board on **4318** (`npm run demo`) for everything else.
- Never leave a background job running when you finish: this CLI waits for them and hangs. Every server you start: start it, use it, stop it by its own PID, confirm the port is free.
- Do not edit `~/.config/opencode/opencode.jsonc`, `monitor/profiles/*.env`, or code under `monitor/lib`, `monitor/server.js`, `monitor/web/app/src`. If something there is broken, record it as a finding (file:line, observed vs expected) — do not fix it.
- You may create/edit only: `monitor/demo/playwright.config.ts`, `monitor/demo/*.spec.ts`, root `package.json` (one script), `monitor/AGENT-SETUP.md` (only the OpenCode notes in phase A4), `docs/07-harness-adapters.md` (only marking items verified/unverified per your evidence), and the report file `monitor/demo/.tmp/selftest-report.md` (git-ignored).
- Do not commit or push. Do not install packages (Playwright and Chromium are already installed for `npm run e2e`).
- Real OpenCode runs cost quota: at most **4** real `opencode run` calls in phases B and D together, each with a tiny prompt.

## Phase A — setup check (follow `monitor/AGENT-SETUP.md`, headless rules)
Answers to the guide's questions: profile `home`; harnesses `claude`, `opencode`; keep `monitor/.env` and the home profile as they are; hooks: opencode (re-install), claude (check only).
1. `node --version`, `git --version`, `opencode --version`, `npm test` → expect node tests `# fail 0` and vitest all passed. Record counts.
2. `npm run doctor:home` → record the summary line.
3. `node monitor/install-hooks.js opencode` (idempotent) → plugin at `~/.config/opencode/plugins/work-monitor/index.js` and `config.json` whose `hookEvent` path exists.
4. Permission declaration `~/.work-monitor/harnesses.json` (guide step 5b): the opencode entry must reflect the effective headless behavior with `RUNNER_OPENCODE_AUTO=1`: shell/verify are approved by `--auto` unless denied; the deny rules in the OpenCode config still win. Write that, and add one short note to the OpenCode part of `AGENT-SETUP.md` telling future agents to account for `RUNNER_OPENCODE_AUTO` in step 5b.
5. `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:4317/` → 200 (read only).

## Phase B — plugin live check (≤ 2 real runs)
Events file: the demo board's events file (find it in `monitor/demo/start.cjs` / `seed.cjs`), or the default `~/.work-monitor/events.jsonl` — the plugin writes where `hook-event.js` resolves; find out which and record it.
1. Seed the demo (`node monitor/demo/seed.cjs`). In the demo ABC-102 worktree, run `opencode run "Reply with the word ok."`. Then check the events file for new lines with `source` from the plugin: expect `prompt` and `stop` (from `session.idle`) with `cwd` = that worktree. Record the exact lines (no secrets in them).
2. Waiting/permission: in the same worktree run `opencode run "Run the shell command: git push --dry-run"` (denied by config). Record whether a `waiting` / permission event appears. If not, record "permission.asked not emitted for a config deny" — that is a finding, not a failure of yours.
3. Restore: nothing to restore (the demo sandbox is rebuilt on each seed).

## Phase C — Playwright self-test of the UI on the demo board
Create `monitor/demo/playwright.config.ts` (copy the style of `monitor/e2e/playwright.config.ts`): `webServer` = `node monitor/demo/start.cjs` on port 4318, `reuseExistingServer: false`, testDir `monitor/demo`, screenshots to `monitor/demo/.tmp/shots/`, chromium only. Root script: `"demo:check": "playwright test -c monitor/demo"`. Make sure `▶` / Run is never clicked in these specs (no agent runs here).

`monitor/demo/ui.spec.ts`, one test per item, each ends with a full-page screenshot named after the test:
1. **Doc wide + TOC** — open ABC-101 → tab "Tài liệu" → click "Mở rộng" (`aria-pressed` becomes true) → `nav[aria-label="Mục lục"]` visible with ≥ 6 entries → click the last entry → its heading is in the viewport. Reload → still wide.
2. **Zoom** — in `design.md` (open via the doc links if the drawer shows only the first doc): click the first "Phóng to" on a mermaid diagram → zoom dialog visible → click `+` twice → the transform scale is 1.5 → Escape closes only the zoom dialog (drawer still open). Same for a table: sticky header present.
3. **Diff ignore** — ABC-102 → tab Diff → file list contains `src/` files and no `.agent-work`, `dist/`, `coverage/`.
4. **Review patch** — ABC-112 → tab Diff visible and shows the patch's file names.
5. **PR branch suggestions** — ABC-112 → open the run note dialog for Review (the same way `monitor/e2e/review-flow.spec.ts` does, without submitting) → "Nhánh PR" has a datalist with `feature/ABC-095-dark-mode` and `fix/ABC-095-contrast`; the Run button stays disabled until a branch is entered; close the dialog without running.
6. **Agents UI** — open ⚙ Agents → the "Agent của harness (tuỳ chọn)" input exists for a skill → type `coder`, blur → reload → value persisted (demo agents file only). Then clear it back.
7. **Review design card** — ABC-111 shows `review-design.md` in its docs.
Run `npm run demo:check` until green; a failing test that reveals a product bug stays failing, marked `test.fail()` with a comment pointing to the finding, so the suite documents it.

## Phase D — real runner run with OpenCode on the demo board (≤ 2 real runs)
Start the demo board yourself (`node monitor/demo/start.cjs`, foreground child), find its POST auth the way the web app does (read `monitor/web/app/src/api/client.ts` for the `wm-token` header/meta), then:
1. ⚙ agent for `code-implementer` (or the skill behind a cheap action on ABC-102): set `agent` = `coder` via `POST /api/agents`.
2. `POST /api/run` for ABC-102 with the cheapest action available on that card (prefer `test-checklist`; else `review`) and a note "Keep it very short." Poll `/api/state` until the card is no longer running (timeout 10 min).
3. Check and record: the run log under the worktree's `.agent-work/ABC-102/runs/` is readable text (not raw JSON); the process args (from the log head or events) include `--format json`, `--auto`, `--agent coder`; a `ses_…` id saved in the sessions file; `run-end` event with exit code; status line parsed if the skill printed one.
4. Run the same action again with session "continue" → the args include `-s ses_…` (resume). Record.
5. Stop the demo server by PID; port 4318 free.

## Phase E — report
Write `monitor/demo/.tmp/selftest-report.md` and print it at the end:
- Table: phase/step · pass / fail / not run · evidence (command + short output).
- Findings: each with file:line if known, observed vs expected, severity (blocker / major / minor).
- "OpenCode ready 100%": yes only if A1–A5, B1, C1–C7 and D1–D4 all pass; otherwise list what blocks it.
- Files you created or changed.
