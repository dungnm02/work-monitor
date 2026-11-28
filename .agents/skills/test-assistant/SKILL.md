---
name: test-assistant
description: Generate a self-test checklist from acceptance criteria (main flow + edge cases) and narrow down what must be retested from a fix-round diff. A human still runs the tests and records the results.
---

# test-assistant

Read `AGENTS.md` first. You **write the checklist**; a human **runs the tests and fills in the results**.

## Input
- Task key + `.agent-work/<TASK-KEY>/analysis.md` (ACs) + `PLAN.md`.
- Mode: `checklist` · `retest-scope`.

## Mode `checklist`
1. **Generate** cases for each AC: steps + expected result.
2. **Add** edge cases from the fixed catalog below — only the ones that apply to the task.

Edge-case catalog:
- Loading · empty data · very long / very many items
- API error 4xx / 5xx · timeout · offline
- Authorization: user without permission sees / acts
- Form validation: blank, wrong format, boundary values
- Repeated actions: double click, back / refresh mid-flow
- Responsive · supported browsers (per `AGENTS.md`)

Output `test-checklist.md`:
```markdown
| # | AC / Type | Steps | Expected result | Result (Pass/Fail) | Evidence |
```
Leave the last two columns **empty** for the human.

## Mode `retest-scope`
Extra input: the fix-round diff. **Select** the cases in `test-checklist.md` affected by the changed files, with reasons.
Output `retest-scope.md`.

## Report status (Work Monitor)
As your **last action**, append one JSON line to `.agent-work/<TASK-KEY>/status.jsonl` (create the folder if needed; never overwrite earlier lines). The Work Monitor board reads it to tell the human what to do next.

```json
{"skill":"test-assistant","mode":"<mode>","status":"<status>","step":"<step>","next":"<next>","output":"<main output file>","note":"<short reason, only when blocked/failed>"}
```

Use `step` from the table below (omit it when the table shows —). `status`: `needs-human` (a human must review / act) · `done` (finished, nothing to approve) · `blocked` (a "Stop and report" case) · `failed` (error you could not fix) · `waiting-others` (waiting for reviewer / BA / BE).

| Mode | status | step | next |
|---|---|---|---|
| `checklist` | `needs-human` | P10 | Run the self-test checklist |
| `retest-scope` | `needs-human` | P13 | Retest affected cases |
