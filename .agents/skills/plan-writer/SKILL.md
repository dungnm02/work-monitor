---
name: plan-writer
description: Write PLAN.md — the detailed coding plan (files to change, approach, API, test plan) derived from the approved design (or an all-S analysis), before any agent writes code. Use before implementation.
---

# plan-writer

Read `AGENTS.md` first. **Do not write code.**

## Input
- Task key and mode: `write`.
- **Primary inputs**: `.agent-work/<TASK-KEY>/design.md` (approved; may be a link) + `analysis.md` for the FR / AC ids. Fast lane: when `analysis.md` rates every Size row S and there is no design, `analysis.md` alone.
- **Fallback**: `.agent-work/<TASK-KEY>/context/`, only when a primary input is missing or does not answer something.
- **Based-on line**: when the prompt gives `Current versions: file@sha, …`, make `<!-- based-on: file@sha, ... -->` the first line of every doc you write — same files, same shas. No line when the prompt has none.
- **Decisions**: when `.agent-work/<TASK-KEY>/decisions.json` exists, follow the human's answers to open questions: `keep` = keep the assumption, `change` = use the note, `ask-ba` = still open.

## Mode `write`
Read the relevant code, then write `.agent-work/<TASK-KEY>/PLAN.md`:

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
# PLAN <TASK-KEY>

<Tóm tắt ≤ 120 từ: thay đổi gì, bao nhiêu file, có câu hỏi mở hay không.>

> [!IMPORTANT]
> <câu hỏi mở>? Giả định: <…>. Sai thì: <…>.

## Cây thư mục: <N> file
```tree
src/features/foo/
+ mới  List.tsx
~ sửa  index.tsx
= dùng lại  useFoo.ts
```

## Các bước
1. <bước> — file, FR / AC
2. ...

## Test → AC
| Test | AC |
|---|---|
| Unit: <tên> | AC-2 |

## Chi tiết
### Hợp đồng API
```http
GET /api/items
200 { items: Item[] }
```
### Ngoài phạm vi
### Ghi chú cho người implement
```

Mark unclear points as `[NEEDS CLARIFICATION: ...]`; do not assume. API comes from the docs, never guessed.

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
