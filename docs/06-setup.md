# 06 — Setup máy mới & đổi profile nhà / công ty

Tài liệu này dành cho việc dựng work-monitor trên một máy mới, và chuyển nhanh giữa máy nhà (Jira REST, Claude Code) và máy công ty (Jira qua skill, Claude / Codex / Gemini). Hướng dẫn chi tiết từng phần: [monitor/README.md](../monitor/README.md).

## Yêu cầu

- **Node 22.12+** (`doctor` báo lỗi nếu thấp hơn). Server là TypeScript chạy bằng type stripping (cờ `--experimental-strip-types`). Các script `npm` đã thêm cờ; `node monitor/server.js` tay thì shim tự chạy lại với cờ.
- **git**.
- **Harness CLI** đã cài và đăng nhập: `claude`, `gemini`, `codex` hoặc `opencode` (khớp `RUNNER_HARNESS`).
- **gh** nếu chạy peer review code (`CODE_HOST=gh`).

## Các bước trên máy mới

> **Nhờ agent setup:** bảo agent làm theo [monitor/AGENT-SETUP.md](../monitor/AGENT-SETUP.md). Agent sẽ hỏi bạn các giá trị cần thiết trước, chạy kiểm tra từng bước, **không tự đoán, không tự sửa** khi gặp lỗi, và kết thúc bằng một báo cáo theo mẫu. Token Jira bạn tự điền vào `monitor/.env`; agent chỉ kiểm tra là đã có.

1. Clone repo.
2. Cài dependency và build giao diện ở thư mục gốc repo: `npm ci`, rồi `npm run build`. Sau mỗi lần `git pull`, chạy lại `npm ci && npm run build`. `npm start` tự build nếu chưa có bản build, và chỉ cảnh báo nếu bản build cũ hơn mã nguồn.
3. Copy `monitor/.env.example` → `monitor/.env`, điền secret (`JIRA_EMAIL`, `JIRA_TOKEN`) và đường dẫn máy (`RUNNER_REPO`, ...).
4. Kiểm tra máy: `npm run doctor:company` (hoặc `npm run doctor:home`). Sửa từng dòng ❌ theo gợi ý `→`.
5. Cài hook Claude Code: `node monitor/install-hooks.js`; máy công ty: `node monitor/install-hooks.js gemini` (hoặc `codex`, rồi duyệt bằng `/hooks`).
6. Cài skill cho repo FE theo [templates/README.md](../templates/README.md).
7. Chạy board: `npm run start:company` (hoặc `npm run start:home`), rồi mở http://localhost:4317/ (bản cũ ở `/legacy`).

## Profile và `monitor/.env`

| Đặt trong profile (`monitor/profiles/*.env`, commit được) | Đặt trong `monitor/.env` (git-ignored) |
|---|---|
| `WORK_MONITOR_PROFILE` — tên profile, chỉ để hiển thị | Secret: `JIRA_EMAIL`, `JIRA_TOKEN` |
| `TRACKER` — `rest`, `mock`, `agent` (công ty: agent đọc Jira qua skill), hoặc `script` (lệnh tự viết, xem [08-jira-scripts](08-jira-scripts.md)). MCP là `agent` + `TRACKER_AGENT_TOOLS=mcp:<server>` (cần `JIRA_BASE_URL` + `JIRA_BOARD_ID`, không cần token) | Thông tin site / board: `JIRA_BASE_URL`, `JIRA_BOARD_ID` |
| `RUNNER_HARNESS` — `claude` hoặc `gemini` | Tùy chỉnh chung: `WIP_LIMIT`, `EDITOR_KIND` / `EDITOR_COMMAND`, regex review... |

Quy tắc đơn giản: **không bao giờ** để secret hay đường dẫn máy trong `profiles/`.

**Thứ tự nạp:** `monitor/.env` nạp trước, `monitor/profiles/<tên>.env` nạp sau, nên giá trị trong profile **thắng**. Biến môi trường thật của shell thắng cả hai. `npm start` chỉ nạp `monitor/.env` (như trước đây).

| Lệnh | Nạp |
|---|---|
| `npm start` | `monitor/.env` |
| `npm run start:home` | `monitor/.env` + `monitor/profiles/home.env` |
| `npm run start:company` | `monitor/.env` + `monitor/profiles/company.env` |
| `npm run doctor` / `:home` / `:company` | Giống lệnh chạy tương ứng, rồi kiểm tra |

## Jira ở công ty: agent đọc qua skill

> **Chưa kiểm chứng** với skill Jira thật của công ty. Mô tả dưới đây là thiết kế; kiểm tra lại ở lần chạy đầu tiên.

- Board **không gọi Jira**. Jira công ty chỉ truy cập được qua skill chạy trên trình duyệt, nên agent đọc thay board.
- Bấm **↻ Tải lại sprint** → board chạy agent headless (harness `TRACKER_AGENT_HARNESS`, **bắt buộc** khi `TRACKER=agent`, không lấy theo `RUNNER_HARNESS`) với skill Jira. Agent ghi sprint vào `TRACKER_AGENT_FILE` (mặc định `~/.work-monitor/sprint.json`) theo đúng format `SPRINT_SHAPE` trong [monitor/server/src/jira/agent.ts](../monitor/server/src/jira/agent.ts).
- Board đọc lại file đó mỗi 10 giây. Chưa có file → banner báo "Chưa đồng bộ".
- Log giờ (nút ⏱ Giờ): board ghi vào hàng chờ `worklog-outbox.jsonl` (cùng thư mục với file sprint) và báo "Đã xếp hàng". Lần đồng bộ tới, agent gửi lên Jira và ghi kết quả vào `worklog-done.jsonl` (`ok` hoặc lý do lỗi). Nút "Tải lại sprint" hiện số log đang chờ, ví dụ `(2)`.
- Đổi trạng thái sub-task (sau khi bạn xác nhận đề xuất trên thẻ) cũng đi qua hàng chờ này: dòng có `"type":"transition"`. Lần đồng bộ tới, agent chuyển sub-task sang In Progress hoặc Done rồi ghi kết quả vào `worklog-done.jsonl` giống log giờ.
- Log của lần đồng bộ: `sync.log` (cùng thư mục). Banner đỏ hiện khi agent lỗi (exit khác 0) hoặc chạy quá 10 phút.
- **Không tự đồng bộ định kỳ** — mỗi lần chạy tốn token. Chỉ chạy khi bạn bấm nút.
- Agent chạy headless, không ai trả lời câu hỏi. Nếu nó bị chặn quyền (ví dụ không được chạy lệnh shell hay gọi tool), thêm quyền vào `TRACKER_AGENT_NATIVE_TOOLS` trong `monitor/.env`, cách nhau bằng dấu cách. Skill công ty cần quyền nào thì **chưa biết**; xem `sync.log` để tìm.
- Skill nằm ngoài thư mục đồng bộ (ví dụ thư mục skill global) thì đặt `TRACKER_AGENT_SKILL_DIR` = đường dẫn thư mục skill; Gemini nhận `--include-directories`, Claude nhận `--add-dir` (chạy headless chưa kiểm chứng).
- Đi qua MCP thay vì skill: đặt `TRACKER_AGENT_TOOLS=mcp:<tên server>`, ví dụ `mcp:atlassian`. Agent chỉ được cấp tool của server đó; không cần `JIRA_TOKEN`.

### Gemini: cấp quyền bằng policy file

`--allowed-tools` (thứ `TRACKER_AGENT_NATIVE_TOOLS` truyền cho Gemini) đã deprecated; bản Gemini mới có thể bỏ qua nó. Chạy headless, lệnh nào Gemini cần hỏi duyệt (`ask_user`) đều bị coi là **từ chối**. Cách chắc chắn: tạo policy file cấp user `%USERPROFILE%\.gemini\policies\work-monitor.toml` (Linux / macOS: `~/.gemini/policies/`):

```toml
# Headless runs only (board sync / runner). Interactive sessions keep asking.
[[rule]]
toolName = "run_shell_command"
commandPrefix = ["py -3", "python"]
decision = "allow"
priority = 100
interactive = false

[[rule]]
toolName = "activate_skill"
decision = "allow"
priority = 100
interactive = false
```

- `commandPrefix` so khớp **đầu lệnh**: agent gọi `py -3 ...` thì `python` không khớp. Lấy đúng lệnh bị từ chối trong `sync.log`.
- `interactive = false` áp cho **mọi** lượt Gemini headless (cả agent làm task của Runner), không chỉ lượt đồng bộ. Phiên Gemini tương tác vẫn hỏi như cũ.
- Lệnh có redirect (`>`, `<`…) vẫn bị hỏi dù khớp rule; thêm `allowRedirection = true` vào rule nếu cần.
- Policy đặt trong `.gemini/policies` của workspace hiện **không có tác dụng** (Gemini đang tắt tầng này) — phải đặt ở thư mục user.
- Nguồn: [Gemini CLI Policy engine](https://geminicli.com/docs/reference/policy-engine/). Đã thấy ở máy công ty: `run_shell_command(python)` trong `TRACKER_AGENT_NATIVE_TOOLS` không cho `py -3` chạy; policy file **chưa kiểm chứng** trên máy thật.

## Chọn harness / model cho từng agent

- Bấm **⚙ Agents** trên header để chọn harness (claude / gemini / codex / opencode), model và bật/tắt từng agent (skill). Mỗi thay đổi lưu ngay.
- Harness **codex** hoặc **opencode** tự quyết quyền của agent (board không giới hạn được): dòng ⚠️ hiện trong ⚙ Agents và trên header. Khai báo quyền theo [AGENT-SETUP bước 5b](../monitor/AGENT-SETUP.md) để board hiển thị; xem [docs/07 mục 6](07-harness-adapters.md#harness-board-không-giới-hạn-được-quyền).
- File lưu theo máy: `~/.work-monitor/agents.json` (đổi bằng `RUNNER_AGENTS_FILE`). Cài đặt ở đây ưu tiên hơn `RUNNER_HARNESS` / `RUNNER_REVIEW_HARNESS`.
- Model để trống = mặc định của CLI. Cờ `-m` của gemini **chưa kiểm chứng**.
- Bấm **✎ Sửa skill** trong từng dòng để sửa `.agents/skills/<name>/SKILL.md`: được sửa description, lời dặn chung và nội dung các mục; mục `## Report status` (🔒) và tên/thứ tự các mục thì khoá vì board đọc các phần đó.
- Lưu thẳng vào file trong repo, lần chạy sau dùng bản mới. Muốn xem hoặc hoàn tác thì dùng `git diff` / `git checkout` trên file đó.

## Chưa có

- **Jira công ty qua agent:** chưa thử với skill thật — xem mục "Jira ở công ty" ở trên.
- **Harness Codex:** đã có adapter nhưng **chưa kiểm chứng** (docs/07).
- **Hook cho Gemini / Codex:** đã có trong installer (`install-hooks.js gemini|codex`) nhưng **chưa kiểm chứng** trên máy thật. Nếu không có hook, board chỉ thấy lần chạy từ runner, không thấy phiên gõ tay.
