---
name: code-implementer
description: Write code and tests from an approved PLAN.md, fix issues from review findings, switch the FE from mocks to the real API, fix FE-side integration bugs — always running npm run verify until it passes. Use only after a human has approved PLAN.md.
---

# code-implementer

Read `AGENTS.md` and `.agent-work/<TASK-KEY>/PLAN.md` first. No `PLAN.md` → stop and report that `plan-writer` must run first.

## Input
- Task key.
- Mode: `implement` · `fix` · `switch-api` · `fix-integration`.

## Rules (all modes)
1. Only edit files listed under "Files to change / create" in `PLAN.md`.
2. Do not add new dependencies.
3. Reuse existing components / hooks / utils before writing new ones.
4. Never invent endpoints / fields — use only what the API docs define.
5. Never delete, skip or weaken tests to make them pass.
6. Run `npm run verify` after changes and fix until it passes — **at most 2 attempts**.

## Modes
- `implement`: **Write** code and tests following `PLAN.md`.
- `fix`: **Fix** the issues in `review-findings.md`, or the approved comments in `pr-triage.md` (types Minor + Design).
- `switch-api`: **Switch** from mocks to the real API following `contract-diff.md`; remove / disable the mocks.
- `fix-integration`: **Fix** the FE-side issues in `integration-issues.md`.

## Output
`.agent-work/<TASK-KEY>/implement-report.md`:
```markdown
## Files changed
## npm run verify result — pass / fail (paste the errors if fail)
## Deviations from PLAN.md (if any) + reason
## Uncertain points — a human should look closely
```

## Stop and report to a human when
- A file outside the plan must change or a dependency must be added → write the proposal, **do not do it**.
- `npm run verify` still fails after 2 attempts.
- The API docs lack something the code needs.

## Report status (Work Monitor)
As your **last action**, append one JSON line to `.agent-work/<TASK-KEY>/status.jsonl` (create the folder if needed; never overwrite earlier lines). The Work Monitor board reads it to tell the human what to do next.

```json
{"skill":"code-implementer","mode":"<mode>","status":"<status>","step":"<step>","next":"<next>","output":"<main output file>","note":"<short reason, only when blocked/failed>"}
```

Use `step` from the table below (omit it when the table shows —). `status`: `needs-human` (a human must review / act) · `done` (finished, nothing to approve) · `blocked` (a "Stop and report" case) · `failed` (error you could not fix) · `waiting-others` (waiting for reviewer / BA / BE).

| Mode | status | step | next |
|---|---|---|---|
| `implement` | `needs-human` | P8 | Review diff + findings |
| `fix (self-review round)` | `needs-human` | P8 | Review diff |
| `fix (PR review round)` | `needs-human` | P12 | Review fix diff + replies |
| `switch-api / fix-integration` | `needs-human` | P9 | Run main flow against real BE |
