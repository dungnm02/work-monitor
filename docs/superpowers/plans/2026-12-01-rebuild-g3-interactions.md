# Rebuild G3 — Forms and Interactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every interactive feature of the old board works in `/next`, so the spec's feature checklist is fully ticked.

**Architecture:** Four tracks in parallel worktrees (max 3 at once: wave 1 = A, B, C; wave 2 = D). Each track owns its feature folders. All writes go through `postJson` with the token; server API unchanged.

**Spec:** spec section "Danh sách tính năng phải giữ" · **Depends on:** G2 merged.

## Global Constraints

- G0–G2 constraints, Parallel rules as in G2 (one worktree + `npm ci` each, own folders only, no lockfile changes, stop and report if something outside is needed).
- **Jira writes need explicit user confirmation** exactly as today: worklog submit button, transition confirm dialog. Never auto-submit.
- Agent mode (`state.jira.adapter === 'agent'`): show "queued" outcomes like the old board (`Xếp hàng gửi lên Jira`, pending counts).
- Behaviour reference = old `monitor/web/index.html`; line numbers given per track. Copy Vietnamese strings verbatim.
- E2E ports: A 4394, B 4395, C 4396, D 4397.

## Shared e2e fixtures (lead-owned, on main — do not edit)

- `monitor/e2e/prepare-fixtures.cjs` runs before the e2e server: card ABC-101 lists 📄 analysis.md / review-findings.md / implement-report.md; the runner is ON with repo `.tmp/runner/repo`, ABC-102 has a worktree (🔀 Diff: big package-lock.json change + src/app.ts + untracked src/filter.ts); `claude` on PATH is a fake that prints a line and exits 0; agents file is `.tmp/agents.json`; editor command is `echo`.
- Dialog contract: dialogs receive `{ request }: DialogProps<'<kind>'>` (see `app/dialog.tsx`); dialogs are lazy-loaded, so tests use `findBy…`.
- Track C also adds `monitor/e2e/diff.spec.ts` (open 🔀 Diff on ABC-102: src files expanded, lockfile collapsed, mode toggle persists) and a diff case in `perf.spec.ts` (click 🔀 → first diff line visible < 1000 ms at CPU x6, cold and warm — the spec target; if it fails, report the timings, never loosen it) — both files are Track C's for this wave.

## Review Focus

- Double submit: double-click on worklog submit / transition confirm sends one request (button disabled while pending), and a failure re-enables it with the server `reason`.
- Worklog partial success (`warning` in response) shows the warning, not an error.
- Drag-drop to a column then SSE update arriving mid-drag: no card jump/duplicate; failed move reverts.
- Notifications: permission denied → no errors; same `tag` dedupes repeated alerts (old behaviour).
- Skill editor: locked name/headings/Report status section cannot be edited (server also checks; UI must not offer it).

---

### Track A: Worklog + end-of-day reminder (old lines 779–900, 987–1001)

**Files:** `features/worklog/**`, `monitor/e2e/worklog.spec.ts`.
**Interfaces:** `WorklogDialog({key,date?})`: loads `/api/worklog-draft?key=&date=` (query `['worklog-draft',key,date]`); fields date, hours, remaining, comment (≤ 4000), sub-task target select (default current phase, labels via old `targetText`); 1.5×OE warning (`updateOver`); submit `postJson('/api/worklog', body)`; result toast; agent mode queued text. Reminder toast (`maybePrompt`, `promptToast`) lives here as `WorklogReminder` mounted by `App` (exported from `features/worklog`), dismissals per `key|date` in memory like old.
- [ ] Vitest: payload shape equals old `sendWorklog` body for the same inputs; over-warning threshold; disabled while pending; error reason shown.
- [ ] e2e (mock adapter): log 1.5 h on ABC-101 → success toast; worklog event appears (card time badge updates after SSE).
- [ ] Commit `feat(monitor): worklog dialog and reminder`.

### Track B: Transitions + drag-drop move + days off (old 903–986, 1052+, `/api/move`, `/api/days-off`)

**Files:** `features/transition/**`, `board/dnd/**` (new folder owned by B), `features/days-off/**`, `monitor/e2e/transition-move.spec.ts`.
**Interfaces:** `TransitionDialog({key})`: proposals + queued list from the card; checkboxes; confirm → `postJson('/api/transition',{key,items})`; per-item results (`đã đúng trạng thái`, `đã xếp hàng`, errors). Drag-drop with `@dnd-kit/core` wrapping `Board` columns (B may edit `board/Board.tsx` and `board/Column.tsx` only to add the DnD wrappers — the single allowed shared-file edit; keep the diff minimal); optimistic move with revert on error; `postJson('/api/move',…)` same body as old. Days off control same as old (`data-act="day-off"`).
- [ ] Vitest: confirm sends only checked items; results rendering; move revert on 4xx.
- [ ] e2e: transition a mock sub-task → status reflected; drag ABC-101 to another column → persisted after reload.
- [ ] Commit `feat(monitor): transitions, drag and drop, days off`.

### Track C: Run agent, cancel, editor, activity panel, notifications (old 297–411, 548–569, 655–663, 1002–1035)

**Files:** `features/run/**`, `features/activity/**`, `features/notify/**`, `monitor/e2e/run.spec.ts`.
**Interfaces:** `CardActions({card})`: ▶ suggested action, ⋯ menu (Radix DropdownMenu) grouped by agent with ↻ resume / "· phiên mới", ⏹ Huỷ, 📜 Log (`open({kind:'log'})`), 🔀 Diff, 📝 Editor (`/api/open-editor`); note prompt before run (Radix dialog with textarea, not `window.prompt`); `postJson('/api/run',{key,action,note,session})`. `ActivityPanel` + header ⏳ button: tracked requests list (old `track`, `trimActivity`, `renderActivity`, timers), "Xoá mục đã xong". `useNotifications(state)`: same three notification kinds and tags as old `notifyChanges`; 🔔 button requests permission.
- [ ] Vitest: menu groups/labels from fixture `state.runner.actions`; run payload; activity add/finish/clear; notification tags (mock `Notification`).
- [ ] e2e with temp `RUNNER_REPO` and a fake harness command that exits 0 after writing a log line (set `RUNNER_HARNESS` to a script path if the runner supports it; else cover with Vitest and say so).
- [ ] Commit `feat(monitor): run actions, activity panel and notifications`.

### Track D (wave 2): ⚙ Agents + ✎ Skill editor (old 570–654)

**Files:** `features/agents/**`, `features/skill-editor/**`, `monitor/e2e/agents.spec.ts`.
**Interfaces:** `AgentsDialog()`: rows per `state.runner.agents` (harness select, model input, enabled toggle, ⚠️ permission line from `harnessInfo`), save per row `postJson('/api/agents', …)` same body as old `saveAgentRow`. `SkillDialog({name})`: `GET /api/skill?name=` → sections; locked fields read-only; save `postJson('/api/skill', …)` same body as old `saveSkill`; error box `skillErr` behaviour.
- [ ] Vitest: payloads equal old ones for same edits; locked sections not editable.
- [ ] e2e: change a model and reopen → persisted (temp `RUNNER_AGENTS_FILE`).
- [ ] Commit `feat(monitor): agents settings and skill editor`.

### Task Z: Checklist pass (after all tracks merged)

- [ ] Walk the spec checklist on `/next` with the mock adapter and a temp runner repo; e2e `checklist.spec.ts` touching each item once. Tick items in the spec file (`- [x]` added next to each bullet). Commit `test(monitor): cover the feature checklist on next`.

### Task Y: visual parity fixes found after G1 (any wave-2 slot, lead-owned files)
- Header: action buttons right-aligned in one row with the connection dot, like the old board.
- Overdue / "không kịp hạn" badge: light red background + red text (old `.badge` danger style), not solid red.
- Days-off row under the header (Track B adds the control; place it where the old board had it).
- Compare `/` and `/next/` screenshots at 1600×900 before closing G3.

### Task X: follow-ups from the wave reports (lead, before Task Z)
- One shared toast (`app/toast.tsx`, used by worklog, agents save "Đã lưu <name>", move errors, transition results) replacing the per-feature banners/toasts added in tracks A, B, D.
- Transition e2e: add a step event to `prepare-fixtures.cjs` so ABC-101 gets a proposal (Self test sub-task ABC-114 `new` → confirm button shows), then cover confirm → result in `transition-move.spec.ts`.
- `monitor/test/server.test.js` "agent docs" flaked under parallel load (5 s startup wait): wait for the port instead of a fixed delay.
- ✎ Sửa skill from ⚙ Agents replaces the agents dialog (old board stacked them): closing the skill dialog should return to ⚙ Agents.
