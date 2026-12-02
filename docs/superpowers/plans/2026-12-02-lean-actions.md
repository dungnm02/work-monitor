# Plan — Tinh gọn hành động & skill (multi-agent, Haiku)

Mục tiêu (đã chốt với người dùng 2026-12-02):
1. **Bỏ plan UI**: chỉ còn một plan (scope full). Bỏ bước P5. Board không chặn plan theo review design — người tự linh hoạt.
2. **Gộp "sửa" vào "làm"**: không còn hành động / mode sửa riêng. Skill "làm" tự xử lý findings nếu có.
3. **Gộp review**: một hành động **Review**, một skill `reviewer` (thay `design-reviewer`, `code-reviewer`, `plan-writer critique`).
4. Ba trường hợp ở review trước: (a) bỏ câu "comment review ưu tiên hơn task mới" trong `docs/03`; (b) không làm gì; (c) `templates/README.md` thêm dòng "cài lại skill sau khi cập nhật".

## Bước 0 — người dùng (trước khi chạy agent)

Commit thay đổi Jira restructure đang nằm trên `main` (chưa commit). Worktree của agent tạo từ HEAD, nếu không commit thì agent làm trên bản cũ.

## Hợp đồng chung (mọi agent làm theo đúng, không tự đổi)

### Hành động trên board (`ACTIONS` trong `monitor/lib/runner.js`) — 7 cái

| id | skill | input | label | cờ |
|---|---|---|---|---|
| `analyze` | requirement-analyzer | `mode=analyze` | Phân tích | docs |
| `options` | solution-designer | `mode=options` | Phương án | docs |
| `design` | solution-designer | `mode=write` | Design | docs |
| `plan` | plan-writer | `mode=write` | Plan | docs |
| `implement` | code-implementer | `mode=implement` | Code | verify |
| `test-checklist` | test-assistant | `mode=checklist` | Checklist test | — |
| `review` | reviewer | `mode=self target=<design\|plan\|code>` | Review | review, docs; `diff` chỉ khi target=code |

Bỏ: `design-check`, `revise-design`, `plan-ui`, `plan-full`, `plan-critique`, `self-review`, `fix`.

### Skill sau khi gộp (9 → 8)

| Skill | Modes | Ghi chú |
|---|---|---|
| requirement-analyzer | `analyze`, `diff-docs` | không đổi |
| solution-designer | `options`, `write` | bỏ `revise` — `write` xử lý findings |
| plan-writer | `write` | bỏ `scope`, `critique`, `update` |
| code-implementer | `implement`, `switch-api` | bỏ `fix`, `fix-integration` — `implement` xử lý findings / lỗi tích hợp |
| test-assistant | `checklist` | bỏ `retest-scope` — có diff vòng fix thì chỉ khoanh case bị ảnh hưởng |
| **reviewer** (mới) | `self`, `peer` + `target=design\|plan\|code` | gộp design-reviewer + code-reviewer + plan critique; giữ nguyên 3 checklist |
| pr-manager, api-integrator | không đổi | |

**Quy tắc findings** (chèn vào solution-designer, plan-writer, code-implementer, test-assistant, câu tiếng Anh):
> If `.agent-work/<TASK-KEY>/review-<target>.md` exists and is newer than your output, or the human's note gives review comments, address exactly each Blocker / Major / Minor item in it — nothing else — and list how each was handled in your output.

`target` của từng skill: solution-designer = `design`, plan-writer = `plan`, code-implementer / test-assistant = `code`.

**reviewer** ghi output vào `.agent-work/<TASK-KEY>/review-<target>.md` (thay `design-review.md`, `plan-critique.md`, `review-findings.md`). Mode `peer` = review việc của người khác (R1 với target=design, R3 với target=code; diff qua `gh pr diff <PR>`). Status line có thêm trường `"target"`:

```
{"skill":"reviewer","mode":"self","target":"code","status":"needs-human","step":"P8","next":"...","output":"review-code.md","findings":{"blocker":0,"major":0,"minor":0,"nit":0}}
```

### Bước (step) mỗi skill báo

| skill · mode | step |
|---|---|
| requirement-analyzer analyze | P2 |
| solution-designer options | P3 |
| solution-designer write | P4 |
| plan-writer write | P7 |
| code-implementer implement | P8 |
| code-implementer switch-api | P9 |
| reviewer self · design / plan / code | P4 / P7 / P8 |
| reviewer peer · design / code | R1 / R3 |
| test-assistant checklist | P10 |

P5 bị bỏ. Bước còn lại của author: P1–P4, P7–P10, P14 (9 điểm chạm). Không đánh số lại.

### Gợi ý ▶ (`suggestAction`)

- cột todo → `analyze`
- P2: `size` = S → `plan`, ngược lại `options`
- P3 → `design`
- P4 / P7 / P8:
  - skill vừa chạy là skill "làm" (solution-designer / plan-writer / code-implementer) → `review`
  - skill = `reviewer`: sạch → bước kế (`design`→`plan`, `plan`→`implement`, `code`→`test-checklist`); không sạch → hành động "làm" của target (`design` / `plan` / `implement`)
  - "sạch": design và plan = blocker = major = 0; code = blocker = major = minor = 0 (giữ `noBlockers` / `cleanReview` hiện có)
- P9, P10 → `test-checklist`

### Target của Review lúc bấm ▶ (`reviewTarget(card)` trong runner.js, server gọi rồi truyền vào `runner.start`)

`card.skill`: solution-designer → `design`, plan-writer → `plan`, code-implementer → `code`, reviewer → `card.target`. Không có → theo pha: `design` → `design`, còn lại → `code`.

### Board (`monitor/lib/board.js`)

- `STEP_PHASE`: P1 P2 analyze · P3 P4 design · P7 P8 P9 implement · P10 selftest
- `ACTION_PHASE`: analyze→analyze, options/design→design, plan/implement→implement, test-checklist→selftest. `review` không có pha (dùng pha của bước).
- `STEP_LABELS`, `APPROVALS`: bỏ P5.
- `statusFields` giữ thêm `target`; card có `target`.
- `ranPlanFull` → chạy action `plan` (designReady).

Cấu hình ⚙ Agents lưu theo tên skill: `design-reviewer` / `code-reviewer` cũ không tự chuyển sang `reviewer` — đặt lại một lần bằng tay. Không viết code migrate.

## Phân việc — 6 agent `implementer` (Haiku), chạy song song, mỗi agent một worktree

File không chồng nhau giữa các agent.

| # | Agent | File sở hữu | Xong khi |
|---|---|---|---|
| H1 | Skill reviewer | tạo `.agents/skills/reviewer/SKILL.md`; xoá `.agents/skills/design-reviewer/`, `.agents/skills/code-reviewer/` | Gộp 2 skill + phần `critique` của plan-writer (copy checklist plan từ plan-writer). Giữ đúng heading và mục `## Report status (Work Monitor)`, `name: reviewer`. Bảng status theo hợp đồng |
| H2 | Skill "làm" | `.agents/skills/{solution-designer,plan-writer,code-implementer,test-assistant}/SKILL.md` | Bỏ mode theo hợp đồng, thêm quy tắc findings, bảng status theo hợp đồng. Không đổi heading |
| H3 | Runner + server | `monitor/lib/runner.js`, `monitor/server.js`, `monitor/test/runner.test.js`, `monitor/test/server.test.js` | ACTIONS, suggestAction, `reviewTarget` (export), server truyền target, `diff` chỉ khi code. Test bảng gợi ý viết lại theo hợp đồng + test `reviewTarget`. `npm test` không thêm fail mới (baseline: 3 fail Windows) |
| H4 | Board | `monitor/lib/board.js`, `monitor/test/board.test.js`, `monitor/mock/*` | Theo mục Board. Test đang dùng P5 làm bước mẫu → đổi sang P7. `npm test` như trên |
| H5 | Web + e2e | `monitor/web/app/src/**/*.test.tsx`, `monitor/e2e/*.spec.ts` | `code-reviewer` → `reviewer`, action id cũ → mới. `npm run test -w web` (vitest) xanh; e2e chạy ở bước tích hợp |
| H6 | Docs | `docs/01…05`, `docs/superpowers/specs/2026-12-01-implement-flow-transitions-design.md`, `README.md`, `AGENTS.md`, `templates/**` | Bỏ P5 và "song song phần UI khi chờ review design" (01 Phase E, 03); bảng hành động 05; 02: 13 → 12 agent (gộp reviewer); 9 → 8 skill ở mọi nơi; 4(a), 4(c). Tiếng Việt cho docs, tiếng Anh cho AGENTS.md / templates/AGENTS.md |

Prompt cho mỗi agent: đường dẫn plan này + số thứ tự của nó + "chỉ sửa file trong cột File sở hữu".

## Tích hợp (main model)

1. Merge 6 worktree vào một nhánh `feat/lean-actions`.
2. `grep` ID và tên cũ: `P5`, `plan-ui`, `plan-full`, `plan-critique`, `design-check`, `revise-design`, `self-review`, `design-reviewer`, `code-reviewer`, `retest-scope`, `scope ui` — chỉ được còn trong plan cũ / ghi chú "đã bỏ".
3. `npm test` + `npm run e2e`; đọc diff skills (H1, H2) kỹ nhất — đó là phần Haiku dễ sai nhất.
4. Commit theo phần: `feat(skills)`, `feat(monitor)`, `docs(workflow)`. Push chỉ khi người dùng bảo.
5. Sau merge: cài lại skill ở repo FE; đặt lại harness/model cho `reviewer` trong ⚙ Agents.
