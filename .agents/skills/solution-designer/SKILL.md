---
name: solution-designer
description: Design the solution for a task — propose 2–3 options with trade-offs, then write the design page for the chosen option, applying reviewer findings. Use after the requirement analysis (analysis.md) exists, or when a design gets change requests.
---

# solution-designer

Read `AGENTS.md` and `.agent-work/<TASK-KEY>/analysis.md` first.

## Input
- Task key and mode: `options` · `write`. Mode `write` also gets the chosen option.
- **Primary input**: `.agent-work/<TASK-KEY>/analysis.md` — FR / AC ids, screens, current flow.
- **Fallback**: `.agent-work/<TASK-KEY>/context/`, only when `analysis.md` is missing or does not answer something.
- **Based-on line**: when the prompt gives `Current versions: file@sha, …`, make `<!-- based-on: file@sha, ... -->` the first line of every doc you write — same files, same shas. No line when the prompt has none.
- **Decisions**: when `.agent-work/<TASK-KEY>/decisions.json` exists, follow the human's answers to open questions: `keep` = keep the assumption, `change` = use the note, `ask-ba` = still open.

## Mode `options`
**Propose** 2–3 options. Read the real code to evaluate them; never propose something the repo cannot support.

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

Output `design-options.md` in this layout; headings and prose are Vietnamese:

```markdown
# Phương án <TASK-KEY>

<Tóm tắt ≤ 120 từ: phương án đề xuất và lý do trong 1 câu; số phương án; điều cần bạn chọn.>

> [!IMPORTANT]
> Chọn Option <A/B/C>? Giả định: <…>. Sai thì: <…>.

## Đề xuất: Option <A/B/C> — <tên>
| Phương án | Công sức | Rủi ro | Ảnh hưởng | Estimate |
|---|---|---|---|---|
| A | | | | |
| B | | | | |
| C | | | | |

## Chi tiết
### Option A: <tên>
- Cách làm: ...
- File / module ảnh hưởng: ...
- Chạm code dùng chung / API / state?: ...
- Ưu: ...
- Nhược / rủi ro: ...

### Option B: <tên>
...
```
Estimate is S / M / L; a human sets the hours. A human makes the choice; you only write the recommendation.

## Mode `write`
Extra input: the chosen option. **Write** the design page. Apply `### Write for the human (docs/14)` above.

If the FE repo's `AGENTS.md` links a team Confluence template, that template wins for the published page. Otherwise use this layout for both the page and `design.md`. **Never publish to Confluence on your own** — only when a human explicitly asks.

For a task with UI, `design.md` has these sections in order:
- Title + 3-sentence summary; `> [!IMPORTANT]` decision; `> [!WARNING]` risk.
- `## Cây component`: mermaid `flowchart TD`; `classDef new` / `changed` / `reused` differ by border style (thick / dashed / thin), not colour only.
- `## Cây thư mục`: `tree` block, changed branches only; each line `+ mới`, `~ sửa` or `= dùng lại`.
- `## Type và hàm chính`: `ts` block with props, DTO and key signatures; an AC note beside each.
- `## Contract API`: `http` block from Swagger or BE docs. If none, label **nháp** and add `> [!WARNING]`; never guess. One block per request; it starts with the request line (`GET /path HTTP/1.1`), then headers, a blank line and the body. Responses go in their own `http` block starting `HTTP/1.1 200 OK`. Notes go outside the block, so the board can highlight it.
- `## State`: table state · where (local / context / store / URL / server cache) · source of truth · when reset.
- `## Trạng thái UI`: table component × đang tải / rỗng / lỗi / không có quyền / dữ liệu dài.
- `## Luồng chính`: mermaid `sequenceDiagram`.
- `## Chi tiết`: rejected options; `AGENTS.md` check table; test → AC table.

Add a section only when the task touches it: `## Routing`, `## Form và validate`, `## Hiệu năng`, `## Dependency mới`, `## A11y`, `## i18n`, `## Feature flag`. Stack (store, fetch library, router) comes from the FE repo's `AGENTS.md`, never guessed.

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
