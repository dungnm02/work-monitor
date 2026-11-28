# Work Monitor — hướng dẫn dùng

Web kanban cá nhân: task trong Jira sprint tự lên board, thẻ **tự chuyển cột khi Claude Code chạy / dừng / xin quyền**, trình duyệt báo khi có việc **chờ bạn**. Thiết kế: [docs/04-monitor.md](../docs/04-monitor.md).

## Chạy

```bash
npm start            # từ thư mục gốc work-monitor
```

Mở <http://localhost:4317> → bấm **🔔 Bật thông báo** một lần.

Không cần `npm install` — chỉ dùng Node có sẵn (đã thử với Node 22).

## Thẻ di chuyển thế nào

| Khi | Thẻ sang |
|---|---|
| Bạn gửi prompt cho Claude Code | 🤖 AI đang chạy |
| Claude dừng | 🙋 Chờ bạn — kèm bước tiếp theo nếu skill có ghi (ví dụ `P10 · Run the self-test checklist`) |
| Claude xin quyền | 🙋 Chờ bạn + 🔥, thông báo ngay |
| Skill báo `blocked` / `failed` | 🙋 Chờ bạn + ⛔ |
| Skill báo `waiting-others` (ví dụ đã mở PR) | ⏳ Chờ người khác |
| Bạn kéo thả | Cột bạn chọn |
| Jira chuyển Done | ✅ Xong |

**Điều kiện:** làm việc trên nhánh có mã task, ví dụ `feature/ABC-123-login`. Nhánh không có mã task (như `main`) thì bỏ qua.

**WIP:** tối đa 2 thẻ trong 🤖 + 🙋 + 👤, tối đa 1 review. Kéo thẻ thứ 3 vào → bị chặn kèm lý do. Thẻ tự nhảy vào do Claude chạy thì không chặn được, nhưng đồng hồ slot sẽ chuyển đỏ.

## Hook Claude Code (đã cài global)

Hook nằm trong `~/.claude/settings.json` (`UserPromptSubmit`, `Stop`, `Notification`), gọi `monitor/hooks/claude-hook.js`. Mỗi sự kiện ghi 1 dòng vào `~/.work-monitor/events.jsonl`.

```bash
node monitor/install-hooks.js               # cài lại (an toàn khi chạy nhiều lần)
node monitor/install-hooks.js --uninstall   # gỡ, giữ nguyên các hook khác
```

Trước khi ghi, script sao lưu `~/.claude/settings.json.bak-work-monitor`.

> Hook trỏ tới **đường dẫn tuyệt đối** của thư mục work-monitor. Đổi chỗ thư mục → chạy lại `install-hooks.js`.

## Chuyển sang Jira thật (laptop công ty)

1. Tạo API token: <https://id.atlassian.com/manage-profile/security/api-tokens>
2. Copy `monitor/.env.example` → `monitor/.env` (đã git-ignore), điền:
   ```
   JIRA_ADAPTER=rest
   JIRA_BASE_URL=https://<company>.atlassian.net
   JIRA_EMAIL=<email>
   JIRA_TOKEN=<token>
   JIRA_BOARD_ID=<số trong URL board: .../boards/<id>>
   ```
3. `npm start`. Lỗi Jira hiện thành banner đỏ trên board; board giữ dữ liệu lần tải được gần nhất.

Board lấy: sprint **active** của board đó · issue **giao cho bạn** · task cha = thẻ task · sub-task có chữ "review" (trừ "fix") **đã In Progress** = thẻ review. Đổi quy tắc bằng `JIRA_REVIEW_REGEX` / `JIRA_EXCLUDE_REGEX`.

> ⚠️ **Chưa thử với Jira thật** — mới kiểm tra bằng dữ liệu giả lập theo tài liệu Jira Cloud API. Nếu công ty chặn API token, xem phương án cookie trong [docs/04-monitor.md](../docs/04-monitor.md#6-jira-adapter).

## Cấu trúc

```
monitor/
  server.js            web server + SSE + API (/api/state, /api/stream, /api/move, /api/refresh)
  web/index.html       giao diện kanban (1 file, không framework)
  lib/board.js         logic thuần: cột, WIP, ưu tiên — có test
  lib/events.js        đọc / ghi events.jsonl
  lib/jira.js          adapter mock + Jira Cloud REST
  hooks/claude-hook.js hook Claude Code
  install-hooks.js     cài / gỡ hook global
  mock/sprint.json     sprint giả lập
  test/                npm test
```

## Xử lý sự cố

| Triệu chứng | Kiểm tra |
|---|---|
| Thẻ không nhảy cột | Nhánh có mã task không? `~/.work-monitor/events.jsonl` có dòng mới không? Mở phiên Claude Code **mới** sau khi cài hook |
| Không có thông báo | Đã bấm 🔔 chưa? Windows Focus Assist / trình duyệt có chặn không? Tab board phải đang mở |
| Thẻ hiện "AI đã dừng" mà không có bước | Skill không ghi `status.jsonl`, hoặc bạn không dùng skill trong lượt đó — bình thường |
| Banner đỏ Jira | Sai token / board id / mạng công ty |

## Chưa có

- Hook cho Codex / Gemini CLI / Antigravity (thẻ vẫn chuyển nếu skill ghi status, nhưng không có sự kiện "AI đang chạy").
- Tự khởi động server cùng Windows (tạm thời chạy `npm start` thủ công).
- Thẻ review đến từ PR GitHub; ghi ngược trạng thái lên Jira.
