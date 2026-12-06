# Agent Runner — chạy agent từ board

Bấm nút trên thẻ → board chạy agent CLI ở chế độ headless cho đúng bước đó. **Một cú bấm = một bước**; board không tự nối bước. Cú bấm chính là quyết định duyệt của bạn.

| Quyết định | Giá trị |
|---|---|
| Repo | Một repo FE duy nhất (`RUNNER_REPO`) |
| Nhánh | Board tạo `feature/<KEY>-<slug>` khi bắt đầu task |
| Thư mục làm việc | **git worktree riêng cho mỗi task** (xem dưới) |
| Harness | **Claude Code** mặc định (ở nhà). Laptop công ty: `RUNNER_HARNESS=gemini`. Chỉnh riêng từng agent trong **⚙ Agents** (mục 2b) |
| Review chéo | `review`. Mặc định **cùng harness, phiên headless mới**; đặt `RUNNER_REVIEW_HARNESS` nếu muốn agent khác hẳn |
| Quyền headless | Theo nhóm (Claude, xem mục 3 "Quyền của agent"): mọi hành động đọc được git (`status`, `diff`, `log`, `show`) và `ls`; `implement` thêm `npm run *`, `npx tsc / vitest / eslint / prettier`; `review` được `npm run verify`; `analyze` / `options` / `design` / `plan` / `review` đọc tracker theo `agentAccess()` của tracker (context file, hoặc tool được cấp — ví dụ MCP Atlassian chỉ đọc). Luôn chặn `git push`, `git reset --hard`, `rm`, `curl`, `wget`, `npm install`, `npm publish`. Prompt của các hành động đọc tài liệu chỉ nhắc tracker khi lần chạy thật sự có quyền đó |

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
| `design` | solution-designer `write` | P3 · P4 khi review design không sạch | mặc định |
| `plan` | plan-writer `write` | P2 khi `size` = S (làn nhanh) · P4 khi review design sạch · P7 khi review plan không sạch | mặc định |
| `implement` | code-implementer `implement` | P7 khi review plan sạch · P8 khi review code không sạch | mặc định |
| `test-checklist` | test-assistant `checklist` | P8 khi review code sạch · P9 · P10 | mặc định |
| `review` | reviewer `self` (target `design` / `plan` / `code`) | P4 / P7 / P8 sau skill "làm" tương ứng | `RUNNER_REVIEW_HARNESS` (phiên mới) |

Gợi ý ▶ dựa vào **skill + target** trong dòng status cuối, không chỉ `step`:
- Cột Todo → `analyze`. P2: `size` = S → `plan`, còn lại → `options`. P3 → `design`. P9, P10 → `test-checklist`.
- P4 / P7 / P8 sau skill "làm" (solution-designer / plan-writer / code-implementer) → `review`.
- P4 / P7 / P8 sau `reviewer`: sạch → bước kế (design → `plan`, plan → `implement`, code → `test-checklist`); không sạch → hành động "làm" của target (`design` / `plan` / `implement`).
- Sạch: design và plan có blocker = major = 0; code có blocker = major = minor = 0.

Target của `review` (server tính khi bấm): skill vừa chạy solution-designer → `design`, plan-writer → `plan`, code-implementer → `code`, reviewer → target của lần đó. Không có → theo pha: `design` → `design`, còn lại → `code`. Chỉ target `code` đưa `git diff` vào prompt.

Trên **thẻ Review** (sub-task Review), `review` là reviewer `peer` với target `design` hoặc `code` theo tên sub-task. Chạy trong repo chính, **không tạo worktree**, ghi `.agent-work/<KEY>/` ở repo chính. Review code cần nhánh PR (ô **Nhánh PR** trên board): runner chạy `git fetch origin <nhánh>` rồi ghi `git diff <base>...FETCH_HEAD` vào `.agent-work/<KEY>/diff.patch`. Tên nhánh được kiểm tra trước khi vào lệnh git; lỗi fetch thì dừng với lý do.

Mọi hành động khác vẫn có trong menu "⋯". Mỗi lần bấm có thể kèm **ghi chú** (link tài liệu BA, phương án đã chọn...) — ghi chú đi vào prompt, không bao giờ vào dòng lệnh.

Chưa làm: `pr-manager` (commit / push / mở PR) — khó hoàn tác, giữ làm tay.

## 2b. Agent = skill: cấu hình và sửa trên board

Một **agent** là một skill (`.agents/skills/<name>/SKILL.md`). Một **hành động** là skill + mode, nên một agent có thể có nhiều nút (solution-designer có 2). Menu "⋯ Chạy agent" nhóm hành động theo agent; rê chuột lên nút ▶ thấy tên agent.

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

Bị từ chối: thêm / xoá / đổi mục, dòng `#` / `##` ngoài khối code, khối ``` chưa đóng, file đã đổi từ lúc mở form (409 — chữ đang gõ vẫn giữ). Ghi thẳng vào file trong repo (giữ CRLF), lần chạy sau dùng bản mới; xem / hoàn tác bằng git. Form **không** kiểm tra tên file output trong nội dung (đổi `PLAN.md` thì board không thấy file). Thêm agent / mode mới vẫn làm bằng code (`ACTIONS` trong `monitor/server/src/runner/actions.ts`).

## 2c. Context gọn và lịch sử tài liệu

Chi tiết ở [09 — Context gọn và lịch sử phiên bản tài liệu](09-context-and-versioning.md). Phần liên quan tới runner:

- Prompt chỉ trỏ tới `SKILL.md` (`Follow the skill instructions in …`), không dán cả file; phiên tiếp tục chỉ nhận ghi chú và file thay đổi.
- `.agent-work/<KEY>/` là **repo git riêng**: mỗi lần chạy là một phiên bản của `analysis.md`, `design.md`, `PLAN.md`…; DocDialog trên board mở lại bản cũ và so diff với bản trước.
- Dòng đầu `<!-- based-on: analysis.md@<sha> -->` (agent chép từ prompt) cho biết tài liệu dựa trên bản nào; board so với bản mới nhất và gắn ⚠ khi lỗi thời.
- Chạy lại bước bị lỗi thời: runner ghi diff của đầu vào vào `changes/` và nhắc agent đọc trước khi sửa.

## 3. Cách chạy

- **Prompt trỏ tới file SKILL.md** (`Follow the skill instructions in <thư mục skill>/SKILL.md. Read it first.`) → không cần cài skill vào repo FE hay global; harness nào đọc được file ngoài worktree cũng chạy được. Harness không đọc được thì adapter khai báo `inlineSkill` (docs/09 §2.2).
- Prompt đi qua **stdin**; tham số dòng lệnh chỉ là hằng số → không có chèn lệnh.
  - Gemini: `gemini --approval-mode auto_edit -p "<hằng số>"`, kèm biến môi trường `GEMINI_CLI_TRUST_WORKSPACE=true` **chỉ cho tiến trình agent** (Gemini headless từ chối thư mục chưa trust — exit 55, phát hiện khi chạy thử) (+ `--allowed-tools run_shell_command(npm run verify)` cho `implement` — cờ này đã **deprecated**, chưa thử).
  - Claude: `claude -p "<hằng số>" --permission-mode acceptEdits` (+ `--session-id <uuid>` / `--resume <uuid>` — id đã kiểm tra dạng UUID, xem "Phiên" bên dưới) `--add-dir <thư mục skill>` `--disallowedTools <danh sách chặn>` `--allowedTools <theo nhóm>`.
- `review` với target `code`: board tự tạo `git diff <base>...HEAD` vào `.agent-work/<KEY>/diff.patch` (thẻ Review: diff của nhánh PR, xem trên) → agent không cần quyền shell.
- Mỗi task **chỉ một lượt chạy cùng lúc**; luật WIP kiểm tra trước khi chạy.
- Log: `.agent-work/<KEY>/runs/<thời-điểm>-<hành-động>.log` trong worktree, xem được trên board. Có nút **Huỷ**.
- **Rule / skill local** (`AGENTS.md`, `.gemini/`, `.agents/skills/`… chưa commit hoặc bị gitignore) **không có** trong worktree, vì worktree chỉ có file đã commit. Đặt `RUNNER_LOCAL_FILES` (đường dẫn tương đối với repo, cách nhau bằng dấu cách) để board chép chúng vào worktree **trước mỗi lần chạy** (luôn là bản mới nhất). File đã track không bị ghi đè (báo cảnh báo trong log). Bản chép được thêm vào `info/exclude` nên agent không commit nhầm. Gemini chỉ đọc `AGENTS.md` khi `.gemini/settings.json` có `"context": {"fileName": "AGENTS.md"}` (chưa kiểm chứng).

### Quyền của agent (Claude)

Agent chạy headless nên tool ngoài danh sách bị từ chối thẳng, agent phải tự tìm đường vòng. Vì vậy board cấp quyền theo nhóm (`monitor/lib/harnesses/claude.js`):

| Nhóm | Hành động | Quyền |
|---|---|---|
| Git chỉ đọc | mọi hành động | `git status`, `git diff`, `git log`, `git show`, `ls` |
| Dev | `implement` | `npm run *`, `npx tsc *`, `npx vitest *`, `npx eslint *`, `npx prettier *` |
| Verify | `implement`, `review` | `npm run verify` |
| Tài liệu | `analyze`, `options`, `design`, `plan`, `review` | 7 tool **đọc** MCP Atlassian (issue, comment, JQL, Confluence, search) |
| Thư mục skill | mọi hành động | `--add-dir`: đọc file đi kèm skill (nằm ngoài worktree) |
| **Luôn chặn** | mọi hành động | `git push`, `git reset --hard`, `rm`, `curl`, `wget`, `npm install` / `npm i`, `npm publish` — chặn thắng mọi quyền cho phép (đã thử trên claude 2.1.334) |

Máy nào cần thêm quyền: `RUNNER_EXTRA_TOOLS` (cách nhau bằng dấu phẩy, vì pattern có dấu cách), ví dụ `RUNNER_EXTRA_TOOLS=Bash(npm test *),WebFetch`. Gemini / Codex / OpenCode không nhận quyền từng lượt: config riêng của harness quyết định (xem [07](07-harness-adapters.md)).

### Phiên (session) — chỉ Claude
- Mỗi cặp (task, hành động) **không phải review** giữ một phiên headless; id lưu ở `.agent-work/<KEY>/sessions.json` (lưu **trước** khi chạy → lượt bị huỷ / hết quota vẫn tiếp tục được).
- Chạy lại mặc định **tiếp tục phiên trước** (`--resume <id>`); lần đầu dùng `--session-id <uuid mới>`. Đầu log có dòng `# session: <id> (new|resumed)`.
- Board: hành động đã có phiên hiện **↻** (trên nút ▶ và trong menu ⋯); menu có thêm **"<hành động> · phiên mới"** để bắt đầu lại từ đầu.
- Hành động `review` **luôn phiên mới** — để soát không thiên vị.
- Phiên cũ không còn (Claude in `No conversation found with session ID: <id>`) → runner tự chạy lại **một lần** với phiên mới, log ghi dòng `[runner] resume failed …`. Câu báo lỗi này ứng với claude 2.1.332; nếu đổi chữ thì lượt chạy chỉ báo lỗi bình thường — chọn "· phiên mới".
- Mỗi lần tiếp tục chỉ gửi phần mới (ghi chú, file thay đổi), không dán lại SKILL.md → phiên không phình thêm (docs/09 §2.2). Muốn bắt đầu lại hoàn toàn → "· phiên mới".
- Gemini: chưa làm — luôn phiên mới (cờ resume của Gemini **chưa kiểm chứng**).

## 4. Sự kiện

Board **tự ghi sự kiện** cho mỗi lượt chạy → không phụ thuộc hook của harness (Gemini chưa có hook):

| Sự kiện | Thẻ |
|---|---|
| `run-start` | 🤖 AI đang chạy (`▶ plan · gemini`) |
| `run-end`, có status mới | Theo status của skill (như `Stop`) |
| `run-end`, lỗi, không có status | 🙋 ⛔ "Agent lỗi (exit N) — xem log" |

## 5. Bảo mật

- Server chỉ nghe `127.0.0.1`.
- **Chống CSRF**: mọi POST phải có header `Origin` đúng của board **và** token ngẫu nhiên sinh lúc khởi động, nhúng trong trang. Trang web lạ không gọi được `/api/run`.
- **Diff / Editor**: server chỉ đọc worktree của đúng mã task (tra từ `git worktree list`). `EDITOR_KIND` / `EDITOR_COMMAND` / `EDITOR_TERMINAL` chỉ lấy từ `.env`, không bao giờ từ request; thư mục là một tham số riêng. Windows chạy qua `cmd.exe` (editor thường là shim `.cmd`), nên đường dẫn có `"` hoặc `%` bị từ chối. Đã thử: `node <script>` nhận đúng đường dẫn; Zed / Sublime Merge trên Windows **chưa kiểm chứng**.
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
# RUNNER_EXTRA_TOOLS=Bash(npm test *),WebFetch   # quyền thêm cho agent Claude, cách nhau bằng dấu phẩy (xem mục 3)
# DIFF_IGNORE=dist,coverage        # glob (git pathspec) ẩn khỏi mọi diff; .agent-work luôn bị ẩn
# RUNNER_AGENTS_FILE=...           # cài đặt ⚙ Agents; mặc định ~/.work-monitor/agents.json
# EDITOR_KIND=vscode             # nút 📝 Editor: vscode | nvim | command
# EDITOR_COMMAND=code --profile review  # chỉ khi EDITOR_KIND=command (smerge, zed… chưa kiểm chứng trên Windows)
# RUNNER_SILENT_MIN=10            # im lặng (không có output) bằng số phút này thì cảnh báo; không tự dừng
# RUNNER_TIMEOUT_MIN=60           # quá số phút này thì dừng cả cây process, thẻ về ⛔ Quá thời gian
```

Không có `RUNNER_REPO` → board ẩn các nút chạy, chỉ còn monitor như cũ.

**Diff sạch** (`DIFF_IGNORE`, mặc định rỗng): danh sách glob cách nhau bằng dấu phẩy (cú pháp git pathspec), ẩn khỏi **mọi** diff — tab Diff, `diff.patch` cho review, diff nhánh PR, dòng `--stat` và cả danh sách file untracked. Dùng cho thư mục sinh ra khi build/test (`dist`, `coverage`) để người review chỉ thấy thay đổi thật. `.agent-work/` luôn bị ẩn vì đó là sổ sách của runner, không phải code.

**Theo dõi treo** (`RUNNER_SILENT_MIN`, `RUNNER_TIMEOUT_MIN`, mặc định 10 và 60; giá trị ≤ 0, rỗng hoặc không phải số thì dùng mặc định):

- Run không có stdout/stderr trong `RUNNER_SILENT_MIN` phút: thẻ có dòng ⚠ "Có thể treo" kèm nút ⏹ Huỷ; tiến trình hiện ⚠ "im lặng N phút". Board **chỉ cảnh báo, không tự kill**.
- Quá `RUNNER_TIMEOUT_MIN` phút: board ghi `# board: quá … phút, đã dừng` vào log, kill cả cây process (Windows: `taskkill /T /F`), thẻ về cột 🙋 Chờ bạn và kẹt (⛔).
- Trên POSIX chỉ kill tiến trình con trực tiếp (hành vi có sẵn của Huỷ; chưa kiểm chứng với harness có tiến trình con).
