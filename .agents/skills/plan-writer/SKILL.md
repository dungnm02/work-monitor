---
name: plan-writer
description: Write, critique or update PLAN.md — the detailed coding plan (files to change, approach, API, test plan) derived from the approved design, before any agent writes code. Use before implementation, to critique a plan, or when review comments require a design change.
---

# plan-writer

Read `AGENTS.md` first. **Do not write code.**

## Input
- Task key + approved design (`.agent-work/<TASK-KEY>/design.md` or a link) + `analysis.md`.
- Mode: `write` · `critique` · `update`.
- Scope (for `write`): `ui` (layout, components, styling, mock data only — design not yet approved) · `full`.

## Mode `write`
Read the relevant code, then write `.agent-work/<TASK-KEY>/PLAN.md`:

```markdown
# PLAN <TASK-KEY> — scope: ui | full
## 1. Context — 3–5 lines, list the applicable AC-x
## 2. Files to change / create
| File | Change / Create | Reason |
## 3. Approach — ordered steps; existing components / hooks / utils to reuse
## 4. API — endpoints, request / response (from the docs, never guessed)
## 5. Open questions — anything the docs leave unclear; do NOT assume
## 6. Test plan — unit tests to write + cases for manual self-test
## 7. Out of scope — what will NOT be done
```
Scope `ui`: section 4 says "uses mocks"; do not touch state management / API / shared code.
When done, stop and wait for human approval.

## Mode `critique`
Read `PLAN.md` as a tough reviewer. **Do not edit the plan.** List: missed ACs · missing / extra files · risky steps · extra scope · missing tests.
Output `plan-critique.md`.

## Mode `update`
Extra input: review comments of type **Design** (from `pr-triage.md`). **Update** `PLAN.md`, marking changed parts with `> [Updated in review round N]`. Stop and wait for human approval.

## Stop and report to a human when
- The design and the ACs contradict each other.
- Shared code must be touched but the design does not mention it.
