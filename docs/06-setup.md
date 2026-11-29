# 06 — Setup máy mới & đổi profile nhà / công ty

Tài liệu này dành cho việc dựng work-monitor trên một máy mới, và chuyển nhanh giữa máy nhà (Jira REST, Claude Code) và máy công ty (Jira qua skill, Claude / Codex / Gemini). Hướng dẫn chi tiết từng phần: [monitor/README.md](../monitor/README.md).

## Yêu cầu

- **Node 22.9+** (cần cờ `--env-file-if-exists`).
- **git**.
- **Harness CLI** đã cài và đăng nhập: `claude` hoặc `gemini` (khớp `RUNNER_HARNESS`).
- **gh** nếu dùng skill `pr-manager`.

## Các bước trên máy mới

1. Clone repo.
2. Copy `monitor/.env.example` → `monitor/.env`, điền secret (`JIRA_EMAIL`, `JIRA_TOKEN`) và đường dẫn máy (`RUNNER_REPO`, ...).
3. Kiểm tra máy: `npm run doctor:company` (hoặc `npm run doctor:home`). Sửa từng dòng ❌ theo gợi ý `→`.
4. Cài hook Claude Code: `node monitor/install-hooks.js`.
5. Cài skill cho repo FE theo [templates/README.md](../templates/README.md).
6. Chạy board: `npm run start:company` (hoặc `npm run start:home`).

## Profile và `monitor/.env`

| Đặt trong profile (`monitor/profiles/*.env`, commit được) | Đặt trong `monitor/.env` (git-ignored) |
|---|---|
| `WORK_MONITOR_PROFILE` — tên profile, chỉ để hiển thị | Secret: `JIRA_EMAIL`, `JIRA_TOKEN` |
| `JIRA_ADAPTER` — `rest` hoặc `mock` | Đường dẫn máy: `RUNNER_REPO`, `RUNNER_WORKTREE_ROOT`, `RUNNER_SKILLS_DIR`, `WORK_MONITOR_EVENTS` |
| `RUNNER_HARNESS` — `claude` hoặc `gemini` | Thông tin site / board: `JIRA_BASE_URL`, `JIRA_BOARD_ID` |
| | Tùy chỉnh chung: `WIP_LIMIT`, `RUNNER_EDITOR`, regex review... |

Quy tắc đơn giản: **không bao giờ** để secret hay đường dẫn máy trong `profiles/`.

**Thứ tự nạp:** `monitor/.env` nạp trước, `monitor/profiles/<tên>.env` nạp sau, nên giá trị trong profile **thắng**. Biến môi trường thật của shell thắng cả hai. `npm start` chỉ nạp `monitor/.env` (như trước đây).

| Lệnh | Nạp |
|---|---|
| `npm start` | `monitor/.env` |
| `npm run start:home` | `monitor/.env` + `monitor/profiles/home.env` |
| `npm run start:company` | `monitor/.env` + `monitor/profiles/company.env` |
| `npm run doctor` / `:home` / `:company` | Giống lệnh chạy tương ứng, rồi kiểm tra |

## Chưa có

- **Jira công ty qua skill (browser):** profile công ty đang dùng `JIRA_ADAPTER=mock`, board chạy dữ liệu giả cho tới khi có cầu nối file.
- **Harness Codex:** `RUNNER_HARNESS` chưa nhận `codex`.
- **Hook cho Gemini / Codex:** board chỉ thấy lần chạy từ runner, không thấy phiên gõ tay. Hook Gemini chưa được xác minh.
