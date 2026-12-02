# Plan — Tách luồng Review khỏi luồng Implement (multi-agent, Haiku)

Đã chốt với người dùng 2026-12-02: thẻ review là một luồng riêng, không có các bước của author (analyze / design / plan…). Thẻ implement giữ nguyên 7 hành động.

Base: nhánh `feat/lean-actions`. Mỗi agent chạy `git merge --ff-only feat/lean-actions` trong worktree trước khi sửa.

## Hợp đồng chung

### Thẻ review (`monitor/lib/board.js`)
- Sub-task khớp `reviewRegex` (và không khớp `excludeRegex`) **luôn** là thẻ `type: 'review'`, kể cả khi còn To Do (cột `todo`). Bỏ điều kiện "chỉ khi đã rời To Do".
- Card có thêm `reviewKind`: `'design'` nếu summary khớp `/design/i`, ngược lại `'code'`. Thẻ task: `reviewKind: null`.
- Card review có `parentKey` (Task Review cha) để đề xuất chuyển status.
- Đề xuất chuyển Jira cho thẻ review (cùng format `proposals` hiện có, `{ issue, label, to }`):
  - cột khác `todo` và khác `done`, sub-task còn `new` → sub-task → `indeterminate` (RD2 / RI2); Task Review cha còn `new` → `indeterminate` (label `Task Review (cha)`).
  - cột `done` → sub-task chưa Done → `done` (RD9b / RI11b); nếu mọi sub-task review khác cùng cha đã Done → cha → `done` (RI12).
- WIP: giữ luật tối đa 1 review trong cột làm việc; thẻ review ở `todo` không tính.

### Hành động trên thẻ review (`monitor/lib/runner.js`, `monitor/server.js`)
- Server gắn `card.actions` cho mọi thẻ: thẻ task = 7 id hiện có; thẻ review = `['review']`. `/api/run` từ chối (400, lý do tiếng Việt) action không nằm trong `card.actions`.
- `review` trên thẻ review = `reviewer` mode `peer`, `target = card.reviewKind`. Input: `mode=peer target=<design|code>`.
- `reviewRun(target, mode)`; diff chỉ khi `target === 'code'`.
- Peer review **không tạo worktree**: chạy trong `config.repo`, ghi `.agent-work/<KEY>/` ở đó.
- Peer review code: body `/api/run` có `branch` (bắt buộc với review code; regex `^[A-Za-z0-9._/-]{1,200}$`, không bắt đầu bằng `-`, không chứa `..`). Runner chạy `git fetch origin <branch>` rồi ghi `git diff <config.base>...FETCH_HEAD` vào `.agent-work/<KEY>/diff.patch`. Lỗi fetch → throw với lý do đọc được.
- `suggestAction`: thẻ review → `null` nếu `skill === 'reviewer'` và step là `R1`/`R3` (người quyết), ngược lại `'review'`.
- Validation `/api/transition`: thẻ review chấp nhận issue = `card.key` và `card.parentKey`.

### Web (`monitor/web/app/src`)
- Menu hành động của thẻ chỉ hiện các id trong `card.actions` (fallback: tất cả, khi thiếu).
- Hộp ghi chú khi chạy `review` trên thẻ review `reviewKind: 'code'`: thêm ô **Nhánh PR** (bắt buộc), gửi `branch`.
- Pill trên thẻ: `Review design` / `Review code` thay cho `Review`.

### Skill `reviewer` (mode `peer`)
- Code: đọc `.agent-work/<KEY>/diff.patch` do runner tạo (không gọi `gh`).
- Design: đọc trang design (Confluence) từ Task Implement liên kết "relates to" với Task Review cha (dùng Jira/Confluence tool hoặc `context/`).
- Re-review: nếu `review-<target>.md` đã có, chỉ xem phần thay đổi mới và kiểm từng comment cũ (resolved / chưa), ghi vào một mục `## Re-review`.

## Phân việc — 4 agent `implementer` (Haiku), song song, worktree riêng

| # | File sở hữu | Xong khi |
|---|---|---|
| K1 | `monitor/lib/board.js`, `monitor/test/board.test.js`, `monitor/mock/sprint.json` | Thẻ review hiện ở todo, `reviewKind`, `parentKey`, đề xuất chuyển status theo hợp đồng; mock có 1 Task Review cha + Review Design (To Do) + Review Implementation (In Progress); test cho từng luật. `node --test monitor/test/*.test.js` không thêm fail (baseline 3 fail Windows) |
| K2 | `monitor/lib/runner.js`, `monitor/server.js`, `monitor/test/runner.test.js`, `monitor/test/server.test.js` | `card.actions`, chặn action sai loại thẻ, peer review không worktree, `branch` + diff qua `git fetch`, validation transition cho thẻ review, `suggestAction` cho thẻ review; test cho từng luật (repo git tạm như các test runner hiện có) |
| K3 | `monitor/web/app/src/**` (kể cả test), `monitor/e2e/*.spec.ts` | Menu lọc theo `card.actions`, ô Nhánh PR, pill; vitest xanh; viết e2e cho thẻ review (chạy ở bước tích hợp) |
| K4 | `.agents/skills/reviewer/SKILL.md`, `docs/01…05`, `templates/README.md` | Skill theo mục trên (giữ heading + `## Report status (Work Monitor)`); docs 04/05 mô tả luồng review; bỏ ghi chú "review sub-task chỉ hiện khi rời To Do" |

## Tích hợp (main model)
1. Merge 4 nhánh vào `feat/lean-actions`.
2. `node --test`, vitest, `npm run e2e`.
3. Đọc kỹ phần `git fetch` / `branch` (K2): đầu vào từ người dùng đi vào lệnh git.
4. Commit sửa lỗi tích hợp nếu có. Chưa push.

## Chưa làm
- Lấy nhánh PR tự động từ Jira / GitHub (hiện người dán vào ô Nhánh PR).
- Nút Approve / Request changes trên board (người làm trên GitHub / Confluence).
