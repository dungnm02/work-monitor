---
name: plan-writer
description: Write, critique or update PLAN.md — the detailed coding plan (files to change, approach, API, test plan) derived from the approved design (or an all-S analysis), before any agent writes code. Use before implementation, to critique a plan, or when review comments require a design change.
---

# plan-writer

Read `AGENTS.md` first. **Do not write code.**

## Input
- Task key + approved design (`.agent-work/<TASK-KEY>/design.md` or a link) + `analysis.md`. Fast lane: when `analysis.md` rates every Complexity row S and there is no design, plan from `analysis.md` alone (scope `full`).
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
- Shared code must be touched but the design (or, in the fast lane, `analysis.md`) does not mention it.
- No design and `analysis.md` is not all S.

## Report status (Work Monitor)
As your **last action**, append one JSON line to `.agent-work/<TASK-KEY>/status.jsonl` (create the folder if needed; never overwrite earlier lines). The Work Monitor board reads it to tell the human what to do next.

```json
{"skill":"plan-writer","mode":"<mode>","status":"<status>","step":"<step>","next":"<next>","output":"<main output file>","note":"<short reason, only when blocked/failed>"}
```

Use `step` from the table below (omit it when the table shows —). `status`: `needs-human` (a human must review / act) · `done` (finished, nothing to approve) · `blocked` (a "Stop and report" case) · `failed` (error you could not fix) · `waiting-others` (waiting for reviewer / BA / BE).

| Mode | status | step | next |
|---|---|---|---|
| `write (scope ui)` | `needs-human` | P5 | Review PLAN.md |
| `write (scope full)` | `needs-human` | P7 | Review PLAN.md |
| `critique` | `needs-human` | P5 (scope ui) or P7 (scope full) | Read plan-critique.md |
| `update` | `needs-human` | P11 | Approve updated PLAN.md |
