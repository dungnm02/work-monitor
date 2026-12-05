---
name: code-implementer
description: Write code and tests from an approved PLAN.md, address review findings and FE-side integration errors, switch the FE from mocks to the real API — always running npm run verify until it passes. Use only after a human has approved PLAN.md.
---

# code-implementer

Read `AGENTS.md` and `.agent-work/<TASK-KEY>/PLAN.md` first. No `PLAN.md` → stop and report that `plan-writer` must run first.

## Input
- Task key and mode: `implement` · `switch-api`.
- **Primary input**: `.agent-work/<TASK-KEY>/PLAN.md`.
- **Fallback**: `.agent-work/<TASK-KEY>/design.md`, only when `PLAN.md` is missing something you need.
- **Based-on line**: when the prompt gives `Current versions: file@sha, …`, make `<!-- based-on: file@sha, ... -->` the first line of every doc you write — same files, same shas. No line when the prompt has none.

## Rules (all modes)
1. Only edit files listed under "Files to change / create" in `PLAN.md`.
2. Do not add new dependencies.
3. Reuse existing components / hooks / utils before writing new ones.
4. Never invent endpoints / fields — use only what the API docs define.
5. Never delete, skip or weaken tests to make them pass.
6. Run `npm run verify` after changes and fix until it passes — **at most 2 attempts**.

## Modes
- `implement`: **Write** code and tests following `PLAN.md`. Also fix the FE-side integration errors that the human's note gives.
- `switch-api`: **Switch** from mocks to the real API following `contract-diff.md`; remove / disable the mocks.

If `.agent-work/<TASK-KEY>/review-code.md` (or `integration-issues.md` from api-integrator) exists and is newer than your output, or the human's note gives review comments, address exactly each Blocker / Major / Minor item in it — nothing else — and list how each was handled in your output. This applies to `implement`.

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
| `switch-api` | `needs-human` | P9 | Run main flow against real BE |
