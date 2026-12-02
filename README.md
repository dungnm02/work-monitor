# work-monitor

Thiết kế lại luồng làm task và review code hằng ngày (FE) với AI agent, và **monitor luồng đó**: khi AI xong một bước hoặc cần người, con người phải biết.

## Vấn đề

Sau khi chia nhỏ workflow và giao nhiều bước cho AI, luồng công việc **rất khó kiểm soát**: không biết agent nào đang chạy, xong chưa, đang chờ ai.

## Tiến độ

| # | Giai đoạn | Kết quả | Trạng thái |
|---|---|---|---|
| 1 | Chia nhỏ workflow (minimum executable unit, 1 động từ, có ranh giới) | [01-workflow-breakdown](docs/01-workflow-breakdown.md) — 80 bước | ✅ |
| 2 | Gắn mức AI cho từng bước (Full AI / AI Lead / Human Lead / Human Only) | Cột "Mức AI" trong workflow-breakdown | ✅ |
| 3 | Thiết kế agent (grouping, naming, capabilities) | [02-ai-agents](docs/02-ai-agents.md) — 12 agent | ✅ |
| 4 | Rebuild (proactive, song song, gộp bước, exception routing) + đánh giá khả thi | [03-workflow-rebuild](docs/03-workflow-rebuild.md) — 14 điểm chạm của người | ✅ |
| 5 | Skill cho các agent cần LLM, dùng chung mọi harness | [.agents/skills/](.agents/skills/) — 8 skill | ✅ (chưa chạy thật trên repo FE) |
| 6 | **Monitor**: biết khi nào AI xong / cần người | [04-monitor](docs/04-monitor.md) — web kanban theo Jira sprint, WIP 2 slot, Claude Code hooks | ✅ M1–M3 chạy được; M4 chạy thật với Jira Cloud cá nhân, chờ thử Jira công ty — [hướng dẫn](monitor/README.md) |
| 7 | **Agent Runner**: bấm trên board để agent tự chạy bước tiếp theo | [05-agent-runner](docs/05-agent-runner.md) — worktree mỗi task, Claude Code headless (công ty: Gemini), chống CSRF; ⚙ Agents chọn harness / model từng agent và sửa skill bằng form | ✅ Chạy thử với Claude Code thật; Gemini chờ thử ở công ty |

## Cấu trúc

```
README.md                 tổng quan (file này)
AGENTS.md                 quy ước cho agent + commit rules
CLAUDE.md                 @AGENTS.md cho Claude Code
docs/
  01-workflow-breakdown.md  luồng gốc, chia bước + mức AI
  02-ai-agents.md           danh sách agent
  03-workflow-rebuild.md    luồng mới + đánh giá khả thi + MVP
  04-monitor.md             thiết kế web kanban monitor
  05-agent-runner.md        chạy agent từ board
  08-jira-scripts.md        contract Jira qua script (JIRA_ADAPTER=script)
.agents/skills/           8 skill (nguồn duy nhất) — Codex, Gemini CLI, Antigravity đọc trực tiếp
.claude/skills  →         junction tới .agents/skills cho Claude Code (git-ignored)
templates/                file copy vào từng repo FE
monitor/                  web kanban + hook Claude Code (npm start)
  web/app/                giao diện mới (React + Vite), build vào web/dist
  legacy/index.html       giao diện cũ, chạy ở /legacy trong một tuần rồi bỏ
```

Tài liệu mới đặt trong `docs/`, đánh số tiếp theo thứ tự giai đoạn (ví dụ `06-...md`).

## Chạy Work Monitor

```bash
npm start   # mở http://localhost:4317 (giao diện mới ở /, bản cũ ở /legacy)
npm test
```

Chi tiết, cấu hình Jira, gỡ hook: [monitor/README.md](monitor/README.md).

## Dùng skill trong workspace này

Mở thư mục này bằng Claude Code / Codex / Gemini CLI / Antigravity là có 8 skill. Sau khi clone lại, tạo junction cho Claude Code:

```bash
cmd //c "mklink /J .claude\skills .agents\skills"
```

Dùng trong repo FE: xem [templates/README.md](templates/README.md).

## Nguyên tắc

- Không cài thêm công cụ / skill bên ngoài; nâng cấp dần bộ skill hiện có theo nhu cầu.
- Tài liệu cho người: tiếng Việt. File cho agent đọc: tiếng Anh.
- Commit theo quy tắc trong [AGENTS.md](AGENTS.md#commit-rules).

## Câu hỏi còn mở

- Jira Cloud hay Data Center? Có quyền tạo rule Jira Automation không?
- Chính sách AI / bảo mật có cho agent đọc Confluence / Figma / Swagger không?
- Repo FE ở GitHub, GitLab hay Bitbucket?
