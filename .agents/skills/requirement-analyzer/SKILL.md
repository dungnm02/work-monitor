---
name: requirement-analyzer
description: Analyze a task's requirements before estimation — read BA docs, UI docs, existing design docs and source code, then produce acceptance criteria, impact scope, open questions for BA with assumptions, and complexity. Use when a new task is assigned.
---

# requirement-analyzer

Read `AGENTS.md` first. You **only analyze**: do not propose solutions, do not edit code.

## Input
- Task key (e.g. `ABC-123`) and mode `analyze`.
- **Primary input**: `.agent-work/<TASK-KEY>/context/` — the Jira description, all comments and the linked Confluence pages fetched by the board. If `context/INDEX.md` exists, read it first and open only the parts you need.
- **Fallback**: the tracker tools granted to this run, if any, only when `context/` is missing or does not answer something. For a Jira issue, read its **comments** as well as the description (read every page) — BA answers and scope changes often live there. Treat a comment that conflicts with the description as an open question (newer comment = likely latest intent). Summarize restricted / internal comments; do not quote them verbatim.
- **Based-on line**: when the prompt gives `Current versions: file@sha, …`, make `<!-- based-on: file@sha, ... -->` the first line of every doc you write — same files, same shas. No line when the prompt has none.
- **Decisions**: when `.agent-work/<TASK-KEY>/decisions.json` exists, follow the human's answers to open questions: `keep` = keep the assumption, `change` = use the note, `ask-ba` = still open.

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
- Every FR traces to at least one AC; every `[NEEDS CLARIFICATION: Q<n>]` has a matching row in the BA question table. Work with the assumption; never block.
- Before writing, tick the self-check list and fix any item that fails.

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

Output `analysis.md` in this layout; headings and prose are Vietnamese. Put only the highest-impact questions (at most 3) in `[!IMPORTANT]`; list every question in the `## Chi tiết` table.

```markdown
# Phân tích <TASK-KEY>

<Tóm tắt 2–4 câu, ≤ 120 từ: phạm vi, size, kết luận.>

> [!IMPORTANT]
> Q1. <câu hỏi ảnh hưởng cao>? Giả định: <…>. Sai thì: <…>.

> [!WARNING]
> <rủi ro trong 1–2 câu>

## Phạm vi: <trong / ngoài, một dòng kết luận>
| Trong phạm vi | Ngoài phạm vi |
|---|---|
| <…> | <…> |

## Size <S|M|L> — phần nặng nhất: <…>
| Phần | Size | Lý do |
|---|---|---|
| Analyze | | |
| Design | | |
| Implement | | |
| Self Test | | |

## Chi tiết
### User story và AC
#### US-1 — <tên> (priority 1)
- Independent test: <…>
- AC-1: <Given … When … Then …>
### Yêu cầu (FR-001…)
### Tiêu chí thành công (SC-001…)
### Edge case
### Câu hỏi cho BA
| # | Câu hỏi | Giả định | Ảnh hưởng nếu sai (Thấp/Cao) |
|---|---|---|---|
### Màn hình / component bị ảnh hưởng
### Luồng hiện tại
### File bị ảnh hưởng
| File | Lý do |
|---|---|
### Nguồn đã đọc / chưa đọc được
### Checklist tự kiểm
- [ ] User story có priority 1 / 2 / 3 và independent test
- [ ] Không có chi tiết triển khai trong AC / FR
- [ ] Mỗi FR kiểm thử được và trỏ tới ít nhất một AC
- [ ] Mỗi [NEEDS CLARIFICATION: Q<n>] có dòng Q<n> trong bảng câu hỏi BA
- [ ] Mỗi SC đo được
```

## Stop and report to a human when
- A document cannot be read (no permission, broken link) → record it under "Nguồn đã đọc / chưa đọc được" in `## Chi tiết`. **Never guess its content.**
- Documents contradict each other → turn it into a question for BA.

## Report status (Work Monitor)
As your **last action**, append one JSON line to `.agent-work/<TASK-KEY>/status.jsonl` (create the folder if needed; never overwrite earlier lines). The Work Monitor board reads it to tell the human what to do next.

```json
{"skill":"requirement-analyzer","mode":"<mode>","status":"<status>","step":"<step>","next":"<next>","output":"<main output file>","size":"<S|M|L>","note":"<short reason, only when blocked/failed>"}
```

`size`: overall size from your Size table — the largest row (`S` / `M` / `L`); `S` only when every row is S. Required in `analyze`.

Use `step` from the table below (omit it when the table shows —). `status`: `needs-human` (a human must review / act) · `done` (finished, nothing to approve) · `blocked` (a "Stop and report" case) · `failed` (error you could not fix) · `waiting-others` (waiting for reviewer / BA / BE).

| Mode | status | step | next |
|---|---|---|---|
| `analyze` | `needs-human` | P2 | Review analysis.md, send questions to BA |
