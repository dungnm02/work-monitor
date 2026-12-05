---
name: requirement-analyzer
description: Analyze a task's requirements before estimation — read BA docs, UI docs, existing design docs and source code, then produce acceptance criteria, impact scope, open questions for BA with assumptions, and complexity. Use when a new task is assigned, when BA answers questions, or when requirement docs change.
---

# requirement-analyzer

Read `AGENTS.md` first. You **only analyze**: do not propose solutions, do not edit code.

## Input
- Task key (e.g. `ABC-123`) and mode (default `analyze`): `analyze` · `check-answers` · `diff-docs`.
- **Primary input**: `.agent-work/<TASK-KEY>/context/` — the Jira description, all comments and the linked Confluence pages fetched by the board. If `context/INDEX.md` exists, read it first and open only the parts you need.
- **Fallback**: Jira / Confluence tools (MCP), only when `context/` is missing or does not answer something. For a Jira issue, read its **comments** as well as the description (e.g. `listJiraIssueComments`; read every page) — BA answers and scope changes often live there. Treat a comment that conflicts with the description as an open question (newer comment = likely latest intent). Summarize restricted / internal comments; do not quote them verbatim.
- **Based-on line**: when the prompt gives `Current versions: file@sha, …`, make `<!-- based-on: file@sha, ... -->` the first line of every doc you write — same files, same shas. No line when the prompt has none.

Write every output file to `.agent-work/<TASK-KEY>/`.

## Mode `analyze`
1. **Extract** user scenarios from BA docs: one user story per journey, priority `1` (most important), `2` or `3`. Derive requirements `FR-001`… and success criteria `SC-001`… from them. Requirements describe WHAT and WHY, never HOW (no frameworks, APIs or code).
2. **List** affected screens / components from UI docs.
3. **Summarize** the current flow / architecture relevant to the task from design docs.
4. **Find** affected files by searching the repo. Only list paths you actually opened.
5. **Draft** open questions for BA. Each question has a **working assumption** and the impact if the assumption is wrong. Mark each unclear point inline as `[NEEDS CLARIFICATION: Q<n>]` on the requirement it affects. Never block on a question: write the working assumption and continue.
6. **Rate** complexity S / M / L for Analyze, Design, Implement, Self Test, with reasons. **Do not give hours** — a human estimates.

Rules for the output:
- Priority is `1` / `2` / `3`, never `P1`: P-codes are workflow step ids.
- Acceptance scenarios are numbered `AC-1`, `AC-2`… across all stories, not restarted per story. Downstream skills use these ids.
- Every FR traces to at least one AC; every `[NEEDS CLARIFICATION: Q<n>]` has a matching row in the BA question table.
- Before writing, tick the spec quality checklist and fix any item that fails.

Output `analysis.md` (spec-kit `spec.md` format):

```markdown
# Analysis <TASK-KEY>
## User scenarios
### US1 — <title> (Priority: 1)
<plain-language description of the user journey>
**Why this priority**: ...
**Independent test**: how this story can be tested on its own
**Acceptance scenarios**:
1. **Given** ..., **When** ..., **Then** ... (AC-1)
### Edge cases
## Requirements
- **FR-001**: System MUST ... (AC-1)
- **FR-002**: ... [NEEDS CLARIFICATION: Q1]
### Key entities   (only when the task involves data)
## Success criteria
- **SC-001**: measurable, technology-agnostic outcome
## Screens / components
## Current flow
## Affected files
| File | Reason |
## Questions for BA
| # | Question | Working assumption | Impact if wrong (Low/High) |
## Complexity
| Part | S/M/L | Reason |
## Could not read
## Spec quality checklist
- [ ] No implementation details (frameworks, APIs, code) in scenarios / requirements
- [ ] Every FR is testable and traces to at least one AC
- [ ] Every [NEEDS CLARIFICATION] has a matching question Q-n
- [ ] Success criteria are measurable
```

## Mode `check-answers`
Extra input: BA's answers. **Compare** each answer with the assumption in `analysis.md`.
Output `answers-check.md`: `| # | Assumption | Answer | Match? | Affected design/plan/code |`.
When an answer resolves a question, replace its `[NEEDS CLARIFICATION: Q<n>]` marker in `analysis.md` with the answered requirement.
If the answers change any complexity rating, **update** the Complexity table in `analysis.md` so it matches the `size` you report.

## Mode `diff-docs`
Extra input: old and new versions of a document. **List** the changes and the affected FR / AC ids and files.
Output `docs-diff.md`. This is always a scope change → end with the line "Author must confirm scope".

## Stop and report to a human when
- A document cannot be read (no permission, broken link) → record it under "Could not read". **Never guess its content.**
- Documents contradict each other → turn it into a question for BA.

## Report status (Work Monitor)
As your **last action**, append one JSON line to `.agent-work/<TASK-KEY>/status.jsonl` (create the folder if needed; never overwrite earlier lines). The Work Monitor board reads it to tell the human what to do next.

```json
{"skill":"requirement-analyzer","mode":"<mode>","status":"<status>","step":"<step>","next":"<next>","output":"<main output file>","size":"<S|M|L>","note":"<short reason, only when blocked/failed>"}
```

`size`: overall size from your Complexity table — the largest row (`S` / `M` / `L`); `S` only when every row is S. Required in `analyze` and `check-answers` (re-rate after BA answers); omit in `diff-docs`.

Use `step` from the table below (omit it when the table shows —). `status`: `needs-human` (a human must review / act) · `done` (finished, nothing to approve) · `blocked` (a "Stop and report" case) · `failed` (error you could not fix) · `waiting-others` (waiting for reviewer / BA / BE).

| Mode | status | step | next |
|---|---|---|---|
| `analyze` | `needs-human` | P2 | Review analysis.md, send questions to BA |
| `check-answers` | `needs-human` | P2 | Confirm BA answers vs assumptions |
| `diff-docs` | `needs-human` | X3 | Confirm scope change |
