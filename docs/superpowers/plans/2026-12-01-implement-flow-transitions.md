# Implement Flow Transitions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Proposals for sub-task and parent status changes follow the workflow: they appear as soon as an action starts, the parent gets In Progress / Done, and Design → Done waits for the design review.

**Architecture:** All logic stays in `lib/board.js` (pure, tested). `server.js` accepts the parent key in `/api/transition`. The web dialog shows the parent's current status.

**Tech Stack:** plain Node (lib), node:test, React/Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-implement-flow-transitions-design.md`

## Global Constraints

- The board only proposes; nothing is written to Jira without the user's confirm (unchanged dialog flow).
- Only cards with `type === 'task'` get the new rules. Review cards keep today's behaviour (they have no phases).
- `lib/*` stays plain JS without dependencies. No package.json/lockfile changes.
- Transition targets stay `'done' | 'indeterminate'`.

## Review Focus

- A stale step from an earlier run (run-end without status merges the last status fields) must not beat a newer `run-start` (test: P2 status, then run-start `options` with no status after → phase design).
- `plan-ui` / `implement` while Design is In Progress must not propose Design → Done (test).
- A card in the done column proposes every open sub-task and the parent → done; a card already Done on Jira with all sub-tasks done proposes nothing (test).
- `/api/transition` with the parent key works; any other non-phase key is still refused with `Sub-task không thuộc thẻ này` (test).
- The parent item in agent mode becomes a queued transition like sub-tasks (server test, using `pendingTransitionsOf`).

---

### Task 1: Board logic

**Files:** `monitor/lib/board.js`, `monitor/test/board.test.js`.

**Interfaces:**
- `const ACTION_PHASE = { analyze: 'analyze', options: 'design', design: 'design', 'design-check': 'design', 'revise-design': 'design', 'plan-ui': 'implement', 'plan-full': 'implement', 'plan-critique': 'implement', implement: 'implement', 'self-review': 'implement', fix: 'implement', 'test-checklist': 'selftest' }`. Export it.
- In the `buildBoard` event loop, track per task:
  - `lastRun: { action, ts }` from `run-start`;
  - `ranPlanFull: boolean` (any `run-start` with `action === 'plan-full'`);
  - `stepAt`: the time of the status line that gave the current `step` (`statusMtime || ts` of the event whose status set it, including the fields merged from `lastStatus`).
- `pickPhase(step, phases, { action, actionNewer })`:
  - when `actionNewer` and `ACTION_PHASE[action]` has a sub-task, that phase wins;
  - otherwise today's rule (step phase, else the first In Progress).
  - `actionNewer = lastRun && (!step || lastRun.ts > stepAt)`.
- `proposalsFor(phases, phase, { column, parent, designReady })`, where `parent = { key, statusCategory }` (null for review cards):
  - `column === 'done'`: every phase not done → `{issue, label, to:'done'}`, plus the parent if not done → `{ issue: parent.key, label: 'Task (cha)', to: 'done' }`.
  - Otherwise, when there is no phase: `[]`.
  - Otherwise:
    - earlier phases not done → done, skipping the `design` phase unless `designReady`;
    - the current phase `new` → indeterminate;
    - parent `new` → indeterminate (parent item last).
- `designReady = phase === 'selftest' || step === 'P7' || ranPlanFull`.
- Card gains `statusCategory: issue.statusCategory`.
- `phaseHint` unchanged.

- [ ] **Step 1: Failing tests** (existing `buildBoard` test helpers):
  - Run-start `analyze` on a card whose Analyze sub-task is new and parent is new → phase analyze, proposals `[Analyze→indeterminate, parent→indeterminate]`.
  - Status P2, then run-start `options` (no newer status) → phase design, proposals include `Analyze→done` and `Design→indeterminate`.
  - Run-start `plan-ui` with Design indeterminate → no Design→done; Implement→indeterminate.
  - Run-start `plan-full` → Design→done proposed.
  - Status step P7 → Design→done proposed.
  - Run-start `test-checklist` → Implement→done, Self test→indeterminate.
  - Move event to `done` → all open phases + parent → done.
  - Parent already indeterminate → no parent item.
  - Review card → no parent item ever.
  - A status newer than the last run-start wins over its action.
- [ ] **Step 2:** `node --test monitor/test/board.test.js` → FAIL. **Step 3:** implement. **Step 4:** PASS, then `npm test`; fix the e2e expectations only if a test relies on the old behaviour (say which in the commit body).
- [ ] **Step 5:** Commit `feat(monitor): propose status changes from the started action and for the parent`.

### Task 2: Server + UI

**Files:** `monitor/server.js`, `monitor/test/server.test.js`, `monitor/shared/src/state.ts` (+ test), `monitor/web/app/src/features/transition/index.tsx` (+ test), `monitor/e2e/transition-move.spec.ts` (+ `prepare-fixtures.cjs` only if needed).

**Interfaces:**
- `transitionIssues`:
  - allowed keys = phase keys plus `card.key` when `card.type === 'task'`;
  - the "already in target" check uses the parent's `card.statusCategory` for the parent key.
- shared: `CardSchema.statusCategory: z.enum(['new','indeterminate','done']).optional()`.
- TransitionDialog: the `from` label for an item whose `issue === key` uses the card's `statusCategory` from the snapshot. Keep the order the server sends.
- e2e: on a card with a new parent and a new Analyze sub-task, start ▶ Phân tích through the existing run flow (fake harness) and check that `🔄 Đề xuất Jira` lists `Task (cha) → In Progress`. ABC-103 or ABC-105 have a new parent; add an Analyze sub-task for one of them in `monitor/mock/sprint.json` if needed, and keep the other tests green. Then confirm and see `đã cập nhật` for the parent row.

- [ ] **Step 1: Failing tests:**
  - server: transition with the parent key → 200 and mock status updated;
  - an unrelated key → 400;
  - agent-mode queue includes the parent;
  - shared schema accepts `statusCategory`;
  - dialog shows `Task (cha) · <KEY>: ○ To Do → In Progress`.
- [ ] **Step 2–4:** FAIL, implement, then `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run e2e` all PASS.
- [ ] **Step 5:** Commit `feat(monitor): let the parent task take part in confirmed transitions`.

### Task 3: Docs

- `docs/04-monitor.md`, the section on proposals:
  - what each action proposes (a short table from the spec);
  - the parent rule;
  - the Design exception.
- In the same doc, the 4 deferred items as a short "Chưa làm" list.
- Commit `docs(monitor): describe proposals along the implement flow`.
