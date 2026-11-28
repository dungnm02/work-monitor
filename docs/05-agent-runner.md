# Agent Runner — chạy agent từ board

Bấm nút trên thẻ → board chạy agent CLI ở chế độ headless cho đúng bước đó. **Một cú bấm = một bước**; board không tự nối bước. Cú bấm chính là quyết định duyệt của bạn.

| Quyết định | Giá trị |
|---|---|
| Repo | Một repo FE duy nhất (`RUNNER_REPO`) |
| Nhánh | Board tạo `feature/<KEY>-<slug>` khi bắt đầu task |
| Thư mục làm việc | **git worktree riêng cho mỗi task** (xem dưới) |
| Harness | **Claude Code** mặc định (ở nhà). Laptop công ty: `RUNNER_HARNESS=gemini` |
| Review chéo | `self-review`, `design-check`, `plan-critique`. Mặc định **cùng harness, phiên headless mới**; đặt `RUNNER_REVIEW_HARNESS` nếu muốn agent khác hẳn |
| Quyền headless | Sửa file + `npm run verify` (chỉ với `implement` và `fix`) + 5 tool **đọc** MCP Atlassian `getJiraIssue` / `listJiraIssueComments` / `getConfluenceContent` / `searchConfluence` / `getAccessibleAtlassianResources` (chỉ với `analyze`, Claude — đã thử headless đọc được Jira). Prompt của `analyze` ghi sẵn site Jira (host của `JIRA_BASE_URL`, dùng làm cloudId) + link issue, để agent mở issue mà không cần ghi chú. Không commit, không push |

## 1. Vì sao worktree, không `git switch`

WIP cho phép **2 task song song trong cùng repo**. `git switch` trong repo chính sẽ đổi nhánh dưới chân task kia. Worktree cho mỗi task một thư mục riêng trên nhánh riêng, dùng chung lịch sử:

```
fe-app/                         repo chính (bạn làm như thường)
fe-app-worktrees/ABC-123/       nhánh feature/ABC-123-login  ← agent chạy ở đây
fe-app-worktrees/ABC-124/       nhánh feature/ABC-124-filter
```

- Tạo từ `RUNNER_BASE_BRANCH` (mặc định `main`). Nhánh đã tồn tại → dùng lại.
- Hook Claude Code nhận ra mã task trong worktree (đã hỗ trợ `.git` dạng file từ M2).
- ⚠️ Worktree mới **chưa có `node_modules`** → `implement` (chạy `npm run verify`) cần `npm install` trong worktree lần đầu.

## 2. Hành động (danh sách cho phép)

| Hành động | Skill | Gợi ý trên thẻ khi | Harness |
|---|---|---|---|
| `analyze` | requirement-analyzer `analyze` | 📋 Todo (tạo worktree trước) | mặc định |
| `options` | solution-designer `options` | P2 (trừ khi `size` = S) | mặc định |
| `design` | solution-designer `write` | P3 | mặc định |
| `design-check` | design-reviewer `pre-check` | P4 sau solution-designer `write` (hoặc không rõ mode) | `RUNNER_REVIEW_HARNESS` |
| `plan-ui` | plan-writer `write`, scope `ui` | P4 sau design-reviewer `pre-check` | mặc định |
| `plan-full` | plan-writer `write`, scope `full` | P6 · P2 khi dòng status của requirement-analyzer có `size` = S (làn nhanh, bỏ qua P3–P6) | mặc định |
| `plan-critique` | plan-writer `critique` | P5 · P7 sau plan-writer `write` (hoặc không rõ mode) | `RUNNER_REVIEW_HARNESS` |
| `implement` | code-implementer `implement` | P5 · P7 sau plan-writer `critique` | mặc định |
| `self-review` | code-reviewer `self` | P8 sau code-implementer (`implement` / `fix` / không rõ mode) | `RUNNER_REVIEW_HARNESS` (mặc định = harness chính, phiên mới) |
| `fix` | code-implementer `fix`, nguồn `review-findings.md` | P8 sau code-reviewer `self` có lỗi Blocker / Major / Minor (hoặc thiếu `findings`) | mặc định |
| `test-checklist` | test-assistant `checklist` | P9 · P10 · P8 sau code-reviewer `self` sạch (chỉ có Nit hoặc không có lỗi) | mặc định |

Ở P4 · P5 · P7 · P8 gợi ý dựa vào **skill + từ đầu tiên của `mode`** trong dòng status cuối, không chỉ `step`. Mode lạ hoặc thiếu → gợi ý bước kiểm tra sớm nhất còn thiếu (`design-check` / `plan-critique` / `self-review`).
Sau `self-review`, nút ▶ gợi ý `test-checklist` nếu dòng status có `findings` với blocker = major = minor = 0, ngược lại gợi ý `fix`.
Ở P2, nếu requirement-analyzer chấm mọi phần Complexity là S (`"size":"S"`), nút ▶ gợi ý `plan-full`; các bước design vẫn chọn được trong menu "⋯".

Mọi hành động khác vẫn có trong menu "⋯". Mỗi lần bấm có thể kèm **ghi chú** (link tài liệu BA, phương án đã chọn...) — ghi chú đi vào prompt, không bao giờ vào dòng lệnh.

Chưa làm: `pr-manager` (commit / push / mở PR) — khó hoàn tác, giữ làm tay.

## 3. Cách chạy

- **Nội dung SKILL.md được đưa thẳng vào prompt** → không cần cài skill vào repo FE hay global; harness nào cũng chạy được.
- Prompt đi qua **stdin**; tham số dòng lệnh chỉ là hằng số → không có chèn lệnh.
  - Gemini: `gemini --approval-mode auto_edit -p "<hằng số>"`, kèm biến môi trường `GEMINI_CLI_TRUST_WORKSPACE=true` **chỉ cho tiến trình agent** (Gemini headless từ chối thư mục chưa trust — exit 55, phát hiện khi chạy thử) (+ `--allowed-tools run_shell_command(npm run verify)` cho `implement` / `fix` — cờ này đã **deprecated**, chưa thử).
  - Claude: `claude -p "<hằng số>" --permission-mode acceptEdits` (+ `--allowedTools "Bash(npm run verify)"` cho `implement` / `fix`; + `--allowedTools` 4 tool đọc MCP Atlassian cho `analyze`).
- `self-review`: board tự tạo `git diff <base>...HEAD` vào `.agent-work/<KEY>/diff.patch` → agent không cần quyền shell.
- Mỗi task **chỉ một lượt chạy cùng lúc**; luật WIP kiểm tra trước khi chạy.
- Log: `.agent-work/<KEY>/runs/<thời-điểm>-<hành-động>.log` trong worktree, xem được trên board. Có nút **Huỷ**.

## 4. Sự kiện

Board **tự ghi sự kiện** cho mỗi lượt chạy → không phụ thuộc hook của harness (Gemini chưa có hook):

| Sự kiện | Thẻ |
|---|---|
| `run-start` | 🤖 AI đang chạy (`▶ plan-ui · gemini`) |
| `run-end`, có status mới | Theo status của skill (như `Stop`) |
| `run-end`, lỗi, không có status | 🙋 ⛔ "Agent lỗi (exit N) — xem log" |

## 5. Bảo mật

- Server chỉ nghe `127.0.0.1`.
- **Chống CSRF**: mọi POST phải có header `Origin` đúng của board **và** token ngẫu nhiên sinh lúc khởi động, nhúng trong trang. Trang web lạ không gọi được `/api/run`.
- Mã task phải khớp `^[A-Z][A-Z0-9]+-\d+$`, hành động phải nằm trong danh sách cho phép, git chạy bằng `execFile` (không qua shell).

## 6. Cấu hình (`monitor/.env`)

```
RUNNER_REPO=C:/work/fe-app
RUNNER_BASE_BRANCH=main
# RUNNER_WORKTREE_ROOT=C:/work/fe-app-worktrees
RUNNER_HARNESS=claude            # công ty: gemini
# RUNNER_REVIEW_HARNESS=claude    # mặc định = RUNNER_HARNESS
```

Không có `RUNNER_REPO` → board ẩn các nút chạy, chỉ còn monitor như cũ.
