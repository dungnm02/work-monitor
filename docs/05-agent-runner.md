# Agent Runner — chạy agent từ board

Bấm nút trên thẻ → board chạy agent CLI ở chế độ headless cho đúng bước đó. **Một cú bấm = một bước**; board không tự nối bước. Cú bấm chính là quyết định duyệt của bạn.

| Quyết định | Giá trị |
|---|---|
| Repo | Một repo FE duy nhất (`RUNNER_REPO`) |
| Nhánh | Board tạo `feature/<KEY>-<slug>` khi bắt đầu task |
| Thư mục làm việc | **git worktree riêng cho mỗi task** (xem dưới) |
| Harness | **Claude Code** mặc định (ở nhà). Laptop công ty: `RUNNER_HARNESS=gemini`. Chỉnh riêng từng agent trong **⚙ Agents** (mục 2b) |
| Review chéo | `self-review`, `design-check`, `plan-critique`. Mặc định **cùng harness, phiên headless mới**; đặt `RUNNER_REVIEW_HARNESS` nếu muốn agent khác hẳn |
| Quyền headless | Sửa file + `npm run verify` (chỉ với `implement` và `fix`) + 5 tool **đọc** MCP Atlassian `getJiraIssue` / `listJiraIssueComments` / `getConfluenceContent` / `searchConfluence` / `getAccessibleAtlassianResources` (với `analyze` và các bước design / plan: `options`, `design`, `design-check`, `revise-design`, `plan-ui`, `plan-full`, `plan-critique` — để đọc câu trả lời của BA trong comment Jira; Claude — đã thử headless đọc được Jira). Prompt của các hành động này ghi sẵn site Jira (host của `JIRA_BASE_URL`, dùng làm cloudId) + link issue, để agent mở issue mà không cần ghi chú. Không commit, không push |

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
| `revise-design` | solution-designer `revise`, nguồn `design-review.md` | P4 sau design-reviewer `pre-check` có lỗi Blocker / Major (hoặc thiếu `findings`) | mặc định |
| `plan-ui` | plan-writer `write`, scope `ui` | — (chỉ trong menu "⋯") | mặc định |
| `plan-full` | plan-writer `write`, scope `full` | P2 khi dòng status của requirement-analyzer có `size` = S (làn nhanh, bỏ qua P3–P4) · P4 sau design-reviewer `pre-check` sạch (Blocker = Major = 0) · sau `revise-design` | mặc định |
| `plan-critique` | plan-writer `critique` | P5 · P7 sau plan-writer `write` (hoặc không rõ mode) | `RUNNER_REVIEW_HARNESS` |
| `implement` | code-implementer `implement` | P5 · P7 sau plan-writer `critique` | mặc định |
| `self-review` | code-reviewer `self` | P8 sau code-implementer (`implement` / `fix` / không rõ mode) | `RUNNER_REVIEW_HARNESS` (mặc định = harness chính, phiên mới) |
| `fix` | code-implementer `fix`, nguồn `review-findings.md` | P8 sau code-reviewer `self` có lỗi Blocker / Major / Minor (hoặc thiếu `findings`) | mặc định |
| `test-checklist` | test-assistant `checklist` | P9 · P10 · P8 sau code-reviewer `self` sạch (chỉ có Nit hoặc không có lỗi) | mặc định |

Ở P4 · P5 · P7 · P8 gợi ý dựa vào **skill + từ đầu tiên của `mode`** trong dòng status cuối, không chỉ `step`. Mode lạ hoặc thiếu → gợi ý bước kiểm tra sớm nhất còn thiếu (`design-check` / `plan-critique` / `self-review`).
Sau `self-review`, nút ▶ gợi ý `test-checklist` nếu dòng status có `findings` với blocker = major = minor = 0, ngược lại gợi ý `fix`.
Sau `design-check`, nút ▶ gợi ý `plan-full` nếu `findings` có blocker = major = 0 (Minor / Nit không chặn), ngược lại gợi ý `revise-design`. Sau `revise-design` gợi ý `plan-full`; muốn soát lại thì chọn `design-check` trong menu "⋯".
Ở P2, nếu requirement-analyzer chấm mọi phần Complexity là S (`"size":"S"`), nút ▶ gợi ý `plan-full`; các bước design vẫn chọn được trong menu "⋯".

Mọi hành động khác vẫn có trong menu "⋯". Mỗi lần bấm có thể kèm **ghi chú** (link tài liệu BA, phương án đã chọn...) — ghi chú đi vào prompt, không bao giờ vào dòng lệnh.

Chưa làm: `pr-manager` (commit / push / mở PR) — khó hoàn tác, giữ làm tay.

## 2b. Agent = skill: cấu hình và sửa trên board

Một **agent** là một skill (`.agents/skills/<name>/SKILL.md`). Một **hành động** là skill + mode, nên một agent có thể có nhiều nút (plan-writer có 3). Menu "⋯ Chạy agent" nhóm hành động theo agent; rê chuột lên nút ▶ thấy tên agent.

Nút **⚙ Agents** trên header liệt kê mọi skill (mô tả, các hành động; `api-integrator`, `pr-manager` ghi "Chưa có nút trên board"):

| Cài đặt | Ý nghĩa |
|---|---|
| Harness | "Mặc định" = `RUNNER_HARNESS` (hoặc `RUNNER_REVIEW_HARNESS` cho agent review), hoặc chọn hẳn một harness |
| Model | Trống = mặc định của CLI. Claude `--model <m>`, Gemini `-m <m>` (**chưa kiểm chứng**). Chỉ nhận chữ, số, `. : [ ] / -` |
| Bật | Tắt → nút của agent biến mất khỏi menu và gợi ý ▶; runner từ chối nếu vẫn nhận lệnh |

Lưu theo máy ở `~/.work-monitor/agents.json` (`RUNNER_AGENTS_FILE`), nên nhà và công ty cấu hình độc lập. Phiên Claude chỉ tiếp tục khi agent đó đang dùng harness `claude`.

**✎ Sửa skill** mở form sửa SKILL.md mà giữ nguyên khuôn:

| Phần | Sửa được? | Lý do |
|---|---|---|
| `name`, tiêu đề `# name` | 🔒 | Tên thư mục; runner tìm skill theo tên |
| `description` | ✏️ một dòng, ≤ 1024 ký tự; có `: ` thì tự đặt trong nháy kép | |
| Đoạn dặn chung, nội dung từng mục `##` | ✏️ | |
| Tên / thứ tự mục | 🔒 | Tên mode gắn với nút trên board |
| `## Report status (Work Monitor)` | 🔒 cả mục | Board đọc `status.jsonl` theo mục này |

Bị từ chối: thêm / xoá / đổi mục, dòng `#` / `##` ngoài khối code, khối ``` chưa đóng, file đã đổi từ lúc mở form (409 — chữ đang gõ vẫn giữ). Ghi thẳng vào file trong repo (giữ CRLF), lần chạy sau dùng bản mới; xem / hoàn tác bằng git. Form **không** kiểm tra tên file output trong nội dung (đổi `PLAN.md` thì board không thấy file). Thêm agent / mode mới vẫn làm bằng code (`ACTIONS` trong `monitor/lib/runner.js`).

## 3. Cách chạy

- **Nội dung SKILL.md được đưa thẳng vào prompt** → không cần cài skill vào repo FE hay global; harness nào cũng chạy được.
- Prompt đi qua **stdin**; tham số dòng lệnh chỉ là hằng số → không có chèn lệnh.
  - Gemini: `gemini --approval-mode auto_edit -p "<hằng số>"`, kèm biến môi trường `GEMINI_CLI_TRUST_WORKSPACE=true` **chỉ cho tiến trình agent** (Gemini headless từ chối thư mục chưa trust — exit 55, phát hiện khi chạy thử) (+ `--allowed-tools run_shell_command(npm run verify)` cho `implement` / `fix` — cờ này đã **deprecated**, chưa thử).
  - Claude: `claude -p "<hằng số>" --permission-mode acceptEdits` (+ `--session-id <uuid>` / `--resume <uuid>` — id đã kiểm tra dạng UUID, xem "Phiên" bên dưới; + `--allowedTools "Bash(npm run verify)"` cho `implement` / `fix`; + `--allowedTools` 4 tool đọc MCP Atlassian cho `analyze`).
- `self-review`: board tự tạo `git diff <base>...HEAD` vào `.agent-work/<KEY>/diff.patch` → agent không cần quyền shell.
- Mỗi task **chỉ một lượt chạy cùng lúc**; luật WIP kiểm tra trước khi chạy.
- Log: `.agent-work/<KEY>/runs/<thời-điểm>-<hành-động>.log` trong worktree, xem được trên board. Có nút **Huỷ**.
- **Rule / skill local** (`AGENTS.md`, `.gemini/`, `.agents/skills/`… chưa commit hoặc bị gitignore) **không có** trong worktree, vì worktree chỉ có file đã commit. Đặt `RUNNER_LOCAL_FILES` (đường dẫn tương đối với repo, cách nhau bằng dấu cách) để board chép chúng vào worktree **trước mỗi lần chạy** (luôn là bản mới nhất). File đã track không bị ghi đè (báo cảnh báo trong log). Bản chép được thêm vào `info/exclude` nên agent không commit nhầm. Gemini chỉ đọc `AGENTS.md` khi `.gemini/settings.json` có `"context": {"fileName": "AGENTS.md"}` (chưa kiểm chứng).

### Phiên (session) — chỉ Claude
- Mỗi cặp (task, hành động) **không phải review** giữ một phiên headless; id lưu ở `.agent-work/<KEY>/sessions.json` (lưu **trước** khi chạy → lượt bị huỷ / hết quota vẫn tiếp tục được).
- Chạy lại mặc định **tiếp tục phiên trước** (`--resume <id>`); lần đầu dùng `--session-id <uuid mới>`. Đầu log có dòng `# session: <id> (new|resumed)`.
- Board: hành động đã có phiên hiện **↻** (trên nút ▶ và trong menu ⋯); menu có thêm **"<hành động> · phiên mới"** để bắt đầu lại từ đầu.
- Hành động review (`self-review`, `design-check`, `plan-critique`) **luôn phiên mới** — để soát không thiên vị.
- Phiên cũ không còn (Claude in `No conversation found with session ID: <id>`) → runner tự chạy lại **một lần** với phiên mới, log ghi dòng `[runner] resume failed …`. Câu báo lỗi này ứng với claude 2.1.332; nếu đổi chữ thì lượt chạy chỉ báo lỗi bình thường — chọn "· phiên mới".
- Mỗi lần tiếp tục, toàn bộ SKILL.md lại được gửi qua stdin → phiên dùng lâu sẽ dài dần (tốn token, có thể bị nén ngữ cảnh). Muốn gọn → "· phiên mới".
- Gemini: chưa làm — luôn phiên mới (cờ resume của Gemini **chưa kiểm chứng**).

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
- **Diff / Editor**: server chỉ đọc worktree của đúng mã task (tra từ `git worktree list`). `RUNNER_EDITOR` chỉ lấy từ `.env`, không bao giờ từ request; thư mục là một tham số riêng. Windows chạy qua `cmd.exe` (editor thường là shim `.cmd`), nên đường dẫn có `"` hoặc `%` bị từ chối. Đã thử: `node <script>` nhận đúng đường dẫn; Zed / Sublime Merge trên Windows **chưa kiểm chứng**.
- Mã task phải khớp `^[A-Z][A-Z0-9]+-\d+$`, hành động phải nằm trong danh sách cho phép, git chạy bằng `execFile` (không qua shell).
- **⚙ Agents / ✎ Sửa skill**: tên agent phải là một thư mục skill có thật (không đi được ra ngoài `RUNNER_SKILLS_DIR`); harness là một trong các adapter ở `monitor/lib/harnesses/` (docs/07); model qua regex trước khi vào dòng lệnh; file ghi bằng tmp + rename.

## 6. Cấu hình (`monitor/.env`)

```
RUNNER_REPO=C:/work/fe-app
RUNNER_BASE_BRANCH=main
# RUNNER_WORKTREE_ROOT=C:/work/fe-app-worktrees
RUNNER_HARNESS=claude            # công ty: gemini
# RUNNER_REVIEW_HARNESS=claude    # mặc định = RUNNER_HARNESS
# RUNNER_LOCAL_FILES=AGENTS.md .gemini .agents/skills   # file local chép vào worktree trước mỗi lần chạy (xem mục 3)
# RUNNER_AGENTS_FILE=...           # cài đặt ⚙ Agents; mặc định ~/.work-monitor/agents.json
# RUNNER_EDITOR=code --profile review   # nút 📝 Editor; mặc định: code (smerge, zed… chưa kiểm chứng trên Windows)
# RUNNER_SILENT_MIN=10            # im lặng (không có output) bằng số phút này thì cảnh báo; không tự dừng
# RUNNER_TIMEOUT_MIN=60           # quá số phút này thì dừng cả cây process, thẻ về ⛔ Quá thời gian
```

Không có `RUNNER_REPO` → board ẩn các nút chạy, chỉ còn monitor như cũ.

**Theo dõi treo** (`RUNNER_SILENT_MIN`, `RUNNER_TIMEOUT_MIN`, mặc định 10 và 60; giá trị ≤ 0, rỗng hoặc không phải số thì dùng mặc định):

- Run không có stdout/stderr trong `RUNNER_SILENT_MIN` phút: thẻ có dòng ⚠ "Có thể treo" kèm nút ⏹ Huỷ; tiến trình hiện ⚠ "im lặng N phút". Board **chỉ cảnh báo, không tự kill**.
- Quá `RUNNER_TIMEOUT_MIN` phút: board ghi `# board: quá … phút, đã dừng` vào log, kill cả cây process (Windows: `taskkill /T /F`), thẻ về cột 🙋 Chờ bạn và kẹt (⛔).
- Trên POSIX chỉ kill tiến trình con trực tiếp (hành vi có sẵn của Huỷ; chưa kiểm chứng với harness có tiến trình con).
