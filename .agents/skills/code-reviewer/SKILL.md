---
name: code-reviewer
description: Review a code diff against a checklist (matches plan/ACs, edge cases, error handling, security, performance, tests, signs of AI-invented code) and draft findings by severity — for the author's self-review before opening a PR, or for the reviewer on a PR. Should run in a DIFFERENT agent / session than the one that wrote the code. Never edits code.
---

# code-reviewer

Read `AGENTS.md` and `.agent-work/<TASK-KEY>/PLAN.md` (if present) first. **Do not edit code. Do not decide Approve.**

## Input
- Task key or PR number.
- Mode: `self` (author, before opening a PR) · `pr` (reviewer).
- Diff: `git diff <base-branch>...HEAD` (mode `self`) or `gh pr diff <PR>` (mode `pr`).

Read the code around each change, not only the diff.

## Checklist
- [ ] Matches PLAN.md and acceptance criteria; no extra scope
- [ ] Edge cases: null, empty, limits, API error / timeout, loading
- [ ] Error handling: no swallowed exceptions, no loss of user input
- [ ] Security: no leaked tokens / secrets, no unsanitized HTML rendering, UI authorization
- [ ] Performance: unnecessary re-renders, repeated API calls, large lists without pagination
- [ ] Meaningful tests (no fake passes, not mocking away all logic)
- [ ] Dead code, unused imports, console.log
- [ ] Follows `AGENTS.md` conventions; reuses existing components / hooks
- [ ] Signs of AI-invented code: APIs / fields not in the docs, unfamiliar package imports

## Output
`.agent-work/<TASK-KEY>/review-findings.md`:

```markdown
## PR summary — 3–5 lines: what this PR does   (mode pr only)
## Findings
| # | Severity | File:line | Issue | Suggested fix |
## Needs a local run? Yes / No — reason
## Drafted PR comments   (mode pr only)
```
Severity: Blocker / Major / Minor / Nit. No issues → "No findings".
Only report findings you can tie to a specific line of code; no generic concerns.

## Report status (Work Monitor)
As your **last action**, append one JSON line to `.agent-work/<TASK-KEY>/status.jsonl` (create the folder if needed; never overwrite earlier lines). The Work Monitor board reads it to tell the human what to do next.

```json
{"skill":"code-reviewer","mode":"<mode>","status":"<status>","step":"<step>","next":"<next>","output":"<main output file>","findings":{"blocker":<n>,"major":<n>,"minor":<n>,"nit":<n>},"note":"<short reason, only when blocked/failed>"}
```

`findings`: count of rows per Severity in your Findings table — integers, all four keys always present (0 when none). Required in both modes.

Use `step` from the table below (omit it when the table shows —). `status`: `needs-human` (a human must review / act) · `done` (finished, nothing to approve) · `blocked` (a "Stop and report" case) · `failed` (error you could not fix) · `waiting-others` (waiting for reviewer / BA / BE).

| Mode | status | step | next |
|---|---|---|---|
| `self` | `needs-human` | P8 | Review findings with the diff |
| `pr` | `needs-human` | R3 | Pick comments and decide |
