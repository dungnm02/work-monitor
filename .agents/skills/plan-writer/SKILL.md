---
name: plan-writer
description: Write PLAN.md — the detailed coding plan (files to change, approach, API, test plan) derived from the approved design (or an all-S analysis), before any agent writes code. Use before implementation.
---

# plan-writer

Read `AGENTS.md` first. **Do not write code.**

## Input
- Task key and mode: `write`.
- **Primary inputs**: `.agent-work/<TASK-KEY>/design.md` (approved; may be a link) + `analysis.md` for the FR / AC ids. Fast lane: when `analysis.md` rates every Complexity row S and there is no design, `analysis.md` alone.
- **Fallback**: `.agent-work/<TASK-KEY>/context/`, only when a primary input is missing or does not answer something.
- **Based-on line**: when the prompt gives `Current versions: file@sha, …`, make `<!-- based-on: file@sha, ... -->` the first line of every doc you write — same files, same shas. No line when the prompt has none.

## Mode `write`
Read the relevant code, then write `.agent-work/<TASK-KEY>/PLAN.md`:

```markdown
# PLAN <TASK-KEY>
## 1. Context — 3–5 lines, list the FR-xxx / AC-x the plan delivers
## 2. Files to change / create
| File | Change / Create | Reason |
## 3. Approach — ordered steps; existing components / hooks / utils to reuse
## 4. API — endpoints, request / response (from the docs, never guessed)
## 5. Open questions — anything the docs leave unclear; mark each as [NEEDS CLARIFICATION: ...]; do NOT assume
## 6. Test plan — unit tests to write + cases for manual self-test; each test / manual case names the AC id it proves
## 7. Out of scope — what will NOT be done
```

If `.agent-work/<TASK-KEY>/review-plan.md` exists and is newer than your output, or the human's note gives review comments, address exactly each Blocker / Major / Minor item in it — nothing else — and list how each was handled in your output.

When done, stop and wait for human approval.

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
| `write` | `needs-human` | P7 | Review PLAN.md |
