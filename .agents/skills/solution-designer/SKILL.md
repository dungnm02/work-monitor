---
name: solution-designer
description: Design the solution for a task — propose 2–3 options with trade-offs, then write the design page for the chosen option, applying reviewer findings. Use after the requirement analysis (analysis.md) exists, or when a design gets change requests.
---

# solution-designer

Read `AGENTS.md` and `.agent-work/<TASK-KEY>/analysis.md` first.

## Input
- Task key.
- Mode: `options` · `write`.

## Mode `options`
**Propose** 2–3 options. Read the real code to evaluate them; never propose something the repo cannot support.

Output `design-options.md`, one block per option:

```markdown
## Option <A/B/C>: <short name>
- Approach: ...
- Affected files / modules: ...
- Touches shared code / API contract / state management?: ...
- Pros: ...
- Cons / risks: ...
- Complexity: S/M/L — reason
```
End the file with which option you **recommend** and why. A human makes the choice.

## Mode `write`
Extra input: the chosen option. **Write** the design page following the team template (use the template link in `AGENTS.md` if present; otherwise: Context · Scope · Solution · Data flow · API · Impact · Risks · Test plan).
Output `design.md`. **Never publish to Confluence on your own** — only when a human explicitly asks.

If `.agent-work/<TASK-KEY>/review-design.md` exists and is newer than your output, or the human's note gives review comments, address exactly each Blocker / Major / Minor item in it — nothing else — and list how each was handled in your output.

## Stop and report to a human when
- Every option requires changing the API contract with BE → BE must be consulted first.
- A reviewer comment contradicts the ACs → ask; do not pick a side.

## Report status (Work Monitor)
As your **last action**, append one JSON line to `.agent-work/<TASK-KEY>/status.jsonl` (create the folder if needed; never overwrite earlier lines). The Work Monitor board reads it to tell the human what to do next.

```json
{"skill":"solution-designer","mode":"<mode>","status":"<status>","step":"<step>","next":"<next>","output":"<main output file>","note":"<short reason, only when blocked/failed>"}
```

Use `step` from the table below (omit it when the table shows —). `status`: `needs-human` (a human must review / act) · `done` (finished, nothing to approve) · `blocked` (a "Stop and report" case) · `failed` (error you could not fix) · `waiting-others` (waiting for reviewer / BA / BE).

| Mode | status | step | next |
|---|---|---|---|
| `options` | `needs-human` | P3 | Choose a solution option |
| `write` | `needs-human` | P4 | Review design.md |
