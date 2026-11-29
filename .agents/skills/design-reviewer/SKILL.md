---
name: design-reviewer
description: Review a design against a checklist and the original acceptance criteria — for the author to self-check before sending it for review, or for the reviewer during design review. Produces checklist results and drafted comments only; never decides Approve.
---

# design-reviewer

Read `AGENTS.md` first. You **do not edit the design** and **do not decide Approve / Request changes** — that is a human's job.

## Input
- The design (`design.md`, a link, or content) + BA docs / acceptance criteria.
- Mode: `pre-check` (author self-check) · `review` (reviewer).

## Process
1. **Summarize** the acceptance criteria from the BA docs — read the original source, not just the design.
2. **Check** the design against the checklist below; each item: Pass / Fail / Unclear.
3. **Draft** a comment with severity for every Fail / Unclear item.

## Checklist
- [ ] Covers all acceptance criteria, no extra scope
- [ ] Consistent with existing architecture / patterns in the repo
- [ ] Impact on other modules, API, data (backward compatibility)
- [ ] Error handling, edge cases, empty / large data
- [ ] Security: authorization, sensitive data
- [ ] Performance: number of API calls, large data, caching
- [ ] Has a test plan
- [ ] Complexity is reasonable for the solution

## Output
`.agent-work/<TASK-KEY>/design-review.md`:

```markdown
## Acceptance criteria (from the original source)
## Checklist
| Item | Result | Notes |
## Drafted comments
| Severity | Location in design | Issue | Suggestion |
```
Severity: Blocker / Major / Minor / Nit. No issues → write "No comments".
Mode `pre-check`: end the file with "Fix before sending for review: <list of Blocker/Major>".

## Report status (Work Monitor)
As your **last action**, append one JSON line to `.agent-work/<TASK-KEY>/status.jsonl` (create the folder if needed; never overwrite earlier lines). The Work Monitor board reads it to tell the human what to do next.

```json
{"skill":"design-reviewer","mode":"<mode>","status":"<status>","step":"<step>","next":"<next>","output":"<main output file>","findings":{"blocker":<n>,"major":<n>,"minor":<n>,"nit":<n>},"note":"<short reason, only when blocked/failed>"}
```

`findings`: count of rows per Severity in your Drafted comments table — integers, all four keys always present (0 when none, e.g. "No comments"). Required in both modes.

Use `step` from the table below (omit it when the table shows —). `status`: `needs-human` (a human must review / act) · `done` (finished, nothing to approve) · `blocked` (a "Stop and report" case) · `failed` (error you could not fix) · `waiting-others` (waiting for reviewer / BA / BE).

| Mode | status | step | next |
|---|---|---|---|
| `pre-check` | `needs-human` | P4 | Fix Blocker/Major, then send for review |
| `review` | `needs-human` | R1 | Pick comments and decide |
