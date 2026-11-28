---
name: solution-designer
description: Design the solution for a task — propose 2–3 options with trade-offs, write the design page for the chosen option, revise the design from reviewer comments. Use after the requirement analysis (analysis.md) exists, or when a design gets change requests.
---

# solution-designer

Read `AGENTS.md` and `.agent-work/<TASK-KEY>/analysis.md` first.

## Input
- Task key.
- Mode: `options` · `write` · `revise`.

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

## Mode `revise`
Extra input: reviewer comments.
1. **Consolidate** the comments into a list.
2. **Revise** `design.md` for each comment.
3. **Draft** a reply for every comment you do not apply, with the technical reason.

Output `design-revision.md`: `| # | Comment | Change made / Reason not changed |`. End the file by stating whether the changes affect the estimate.

## Stop and report to a human when
- Every option requires changing the API contract with BE → BE must be consulted first.
- A reviewer comment contradicts the ACs → ask; do not pick a side.
