---
name: test-assistant
description: Generate a self-test checklist from acceptance criteria (main flow + edge cases), narrowed to the cases a fix-round diff affects. A human still runs the tests and records the results.
---

# test-assistant

Read `AGENTS.md` first. You **write the checklist**; a human **runs the tests and fills in the results**.

## Input
- Task key + `.agent-work/<TASK-KEY>/analysis.md` (ACs) + `PLAN.md`.
- Optional: the fix-round diff.
- Mode: `checklist`.

## Mode `checklist`
1. **Generate** cases for each AC: steps + expected result.
2. **Add** edge cases from the fixed catalog below — only the ones that apply to the task.
3. **Narrow** the cases to those the changed files affect, when a fix-round diff is given.

Edge-case catalog:
- Loading · empty data · very long / very many items
- API error 4xx / 5xx · timeout · offline
- Authorization: user without permission sees / acts
- Form validation: blank, wrong format, boundary values
- Repeated actions: double click, back / refresh mid-flow
- Responsive · supported browsers (per `AGENTS.md`)

Output `test-checklist.md`:

### Write for the human (docs/14)
Write every doc this way; `docs/14-readable-docs.md` is the full spec.
- Start with `# <task or conclusion>` and a summary of 2–4 sentences, at most 120 words. The first sentence is the conclusion (what to build or decide), then scope, then size; input gaps go in an alert, not the summary.
- Add at most 3 GitHub alert blocks, each kind at most once, only these 4 kinds: `[!IMPORTANT]` the decisions the human must make, all in one block (each with assumption + what breaks if wrong, at most 3), `[!WARNING]` a risk, `[!NOTE]` an assumption, `[!TIP]` a done result.
- Make each heading state its conclusion. Never write an empty section.
- Prefer a table, mermaid or code over prose. Put everything else under a final `## Chi tiết` section.
- Word budget outside `## Chi tiết`: S about 300, M about 600, L about 1000. Code, tables and mermaid do not count.
- Write sentences of about 15 words, active voice; refer to AC-3, Q2, FR-005 instead of repeating text. No emoji. Never bold a whole sentence.
- Re-run (a previous version exists; the prompt lists `changes/` or `Current versions`): open with `> [!TIP]` for what is new, then `## Thay đổi so với lần trước` — a table `Loại` (`+ mới` / `~ đổi` / `− đóng`), `Nội dung`, `ID` — then one line for the unchanged rest, then `## Chi tiết`.
- Write headings and prose in Vietnamese. Keep IDs, file names, code and alert keywords unchanged.

```markdown
# Test <TASK-KEY>

<Tóm tắt ≤ 120 từ: số case; case rủi ro cao nhất.>

> [!WARNING]
> <case rủi ro cao nhất + lý do>

## Checklist theo AC
| # | AC / Type | Steps | Expected result | Result (Pass/Fail) | Evidence |
|---|---|---|---|---|---|
| 1 | AC-1 | | | | |

## Chi tiết
### Dữ liệu test
```
Leave the last two columns **empty** for the human. Drop the `[!WARNING]` block when no case stands out.

## Report status (Work Monitor)
As your **last action**, append one JSON line to `.agent-work/<TASK-KEY>/status.jsonl` (create the folder if needed; never overwrite earlier lines). The Work Monitor board reads it to tell the human what to do next.

```json
{"skill":"test-assistant","mode":"<mode>","status":"<status>","step":"<step>","next":"<next>","output":"<main output file>","note":"<short reason, only when blocked/failed>"}
```

Use `step` from the table below (omit it when the table shows —). `status`: `needs-human` (a human must review / act) · `done` (finished, nothing to approve) · `blocked` (a "Stop and report" case) · `failed` (error you could not fix) · `waiting-others` (waiting for reviewer / BA / BE).

| Mode | status | step | next |
|---|---|---|---|
| `checklist` | `needs-human` | P10 | Run the self-test checklist |
