# Tích hợp agent vào setup hiện có

Setup hiện tại của bạn dùng **`npx skills`** (gói `skills` v1.9): skill gốc nằm ở `~/.agents/skills`, Claude Code được nối bằng junction (`~/.claude/skills/caveman → ~/.agents/skills/caveman`). 8 skill được cài **theo đúng cách đó**, không cần script riêng.

## 1. Cài 8 skill (global, giống `caveman`)

```bash
DISABLE_TELEMETRY=1 npx skills add c:/Users/admin/Documents/Projects/work-monitor -g \
  -a claude-code -a codex -a gemini-cli -a antigravity -y
```

- `npx skills` tự tìm skill trong thư mục `.agents/skills/` của work-monitor. (Trong chính workspace work-monitor, skill đã dùng được sẵn: `.agents/skills` + junction `.claude/skills`.)
- Bản gốc vào `~/.agents/skills/<tên>` (Codex đọc trực tiếp). Claude Code, Gemini CLI, Antigravity được nối bằng symlink / junction.
- Kiểm tra: `npx skills list -g`. Gỡ: `npx skills remove <tên> -g`.
- Sửa skill → sửa trong `work-monitor/.agents/skills/`, rồi chạy lại lệnh `add` ở trên (chỉ cần nếu đã cài global).
- Repo FE phải chạy lại `npx skills add` khi skill thay đổi (đổi tên, thêm hoặc bỏ skill), nếu không sẽ còn bản cũ.

> Muốn `npx skills update` / `check` hoạt động như với `caveman`: đẩy work-monitor lên một repo git (private cũng được) rồi cài bằng `npx skills add <owner>/<repo> -g ...`.

## 2. Thêm vào từng repo FE (chỉ phần riêng của dự án)

Copy các file sau vào thư mục gốc repo FE:

| File | Vì sao cần |
|---|---|
| `AGENTS.md` | Quy ước dự án. Codex đọc trực tiếp. **Điền các phần `<...>`** |
| `CLAUDE.md` | 1 dòng `@AGENTS.md` để Claude Code đọc `AGENTS.md`. Repo đã có `CLAUDE.md` → chỉ thêm dòng này |
| `.gemini/settings.json` | Trỏ Gemini CLI tới `AGENTS.md`. Repo đã có file này → chỉ gộp khoá `context.fileName` |
| `scripts/run-agent.sh` | *(tuỳ chọn)* chạy skill headless trong CI / n8n |

Thêm vào `.gitignore`:

```
.agent-work/
```

## 3. Gọi skill

| Harness | Cách gọi |
|---|---|
| Claude Code | `/plan-writer ABC-123 mode=write scope=full` |
| Codex | `$plan-writer ABC-123 mode=write scope=full` (hoặc `/skills`) |
| Gemini CLI / Antigravity | `Use the plan-writer skill: ABC-123 mode=write scope=full` |

Harness cũng tự chọn skill khi yêu cầu khớp `description`. Skill viết bằng tiếng Anh; bạn vẫn ra lệnh bằng tiếng Việt được.

Headless (CI / n8n):

```bash
scripts/run-agent.sh reviewer gemini "ABC-123 mode=self target=code"
```

Peer review code cần tên nhánh PR: trên board nhập ở ô **Nhánh PR**; chạy tay, đưa nhánh hoặc diff cho agent.

Quyền mặc định hẹp (chỉ sửa file + `npm run verify` với Claude). Skill cần `git` / `gh` → đặt `AGENT_FLAGS`, **chỉ trong CI / container**.

## 4. Luồng file giữa các agent

Tất cả nằm trong `.agent-work/<MÃ-TASK>/` của repo FE:

| File | Tạo bởi | Đọc bởi |
|---|---|---|
| `analysis.md` | requirement-analyzer | solution-designer, plan-writer, test-assistant |
| `design-options.md`, `design.md` | solution-designer | reviewer, plan-writer |
| `review-design.md`, `review-plan.md`, `review-code.md` | reviewer | author, solution-designer, plan-writer, code-implementer |
| `PLAN.md` | plan-writer | code-implementer, reviewer |
| `implement-report.md` | code-implementer | author, pr-manager |
| `api-ready.md`, `contract-diff.md`, `integration-issues.md`, `bug-report-*.md` | api-integrator | code-implementer, author |
| `test-checklist.md` | test-assistant | author, pr-manager |
| `pr-comments.md`, `pr-triage.md`, `pr-replies.md` | pr-manager | author, plan-writer, code-implementer |

## 5. Cổng tự động `npm run verify`

Nếu repo FE **đã có** lint / typecheck / test / husky thì chỉ cần gom thành một lệnh:

```json
"scripts": {
  "verify": "npm run lint && npm run typecheck && npm run test -- --run"
}
```

Chưa có pre-commit hook mới cần thêm:

```bash
npm i -D husky lint-staged
npx husky init
echo "npx lint-staged" > .husky/pre-commit
```
