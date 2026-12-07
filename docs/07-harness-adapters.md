# Harness adapter — tích hợp agent CLI vào Work Monitor

Bản đầu của monitor được dựng cho riêng Claude Code. Các harness khác (Gemini, Codex…) được thêm bằng cách chèn `if (harness === 'gemini')` vào từng chỗ, nên muốn thêm một harness mới phải sửa 5 file. Tài liệu này mô tả cách tách phần đó ra: **mỗi harness là một file adapter**, phần còn lại của monitor chỉ làm việc với một giao diện chung.

## 1. Vấn đề trước khi tách

| Chỗ | Phụ thuộc Claude Code |
|---|---|
| `runner.js` `harnessCommand` | Chuỗi `if claude / if gemini`; tên tool MCP kiểu Claude (`mcp__atlassian__*`), cú pháp `Bash(npm run verify)` |
| `runner.js` phiên | `harness === 'claude'` viết cứng; nhận diện "phiên không còn" bằng câu chữ của Claude |
| `runner.js` hết quota | Regex câu chữ Claude + Gemini chung một hàm |
| `agents.js`, `doctor.js`, `legacy/index.html` (bản cũ) | Mỗi nơi tự giữ danh sách `['claude', 'gemini']` |
| Hook + board | Tên sự kiện của board **chính là** tên hook Claude (`UserPromptSubmit` / `Notification` / `Stop`); đoán "xin quyền" bằng regex trên message của Claude ngay trong board |
| `doctor.js` hook | Chỉ biết `~/.claude/settings.json` |

## 2. Hai đường tích hợp

Một harness nói chuyện với monitor qua **hai đường độc lập**. Harness chỉ có đường 1 vẫn dùng được đầy đủ từ board.

```mermaid
flowchart LR
  B[Board / runner] -->|"1. chạy headless<br/>adapter.command()"| H[Harness CLI]
  H -->|ghi| S[(.agent-work/KEY/status.jsonl)]
  S -->|runner đọc khi xong| E[(events.jsonl)]
  M[Bạn gõ tay trong harness] -->|"2. hook (tuỳ chọn)<br/>prompt / waiting / stop"| E
  E --> B
```

1. **Chạy headless (bắt buộc):** board gọi adapter để dựng dòng lệnh. Runner tự ghi `run-start` / `run-end`, nên board biết trạng thái mà không cần hook.
2. **Hook (tuỳ chọn):** chỉ cần khi bạn **gõ tay** trong harness và muốn thẻ tự nhảy cột. Hook đổi sự kiện riêng của harness sang 3 sự kiện trung tính.

Giao thức skill → board (`status.jsonl`, mục "Report status" trong SKILL.md) **không đổi** và không gắn với harness nào.

## 3. Hợp đồng adapter (`monitor/lib/harnesses/<tên>.js`)

| Trường | Bắt buộc | Ý nghĩa |
|---|---|---|
| `name` | ✅ | Tên dùng trong `RUNNER_HARNESS`, `TRACKER_AGENT_HARNESS`, ⚙ Agents, `agents.json` |
| `bin` | ✅ | Tên lệnh CLI; doctor chạy `<bin> --version` |
| `command(run, platform)` | ✅ | Trả `{ cmd, args, env?, verbatim? }`, hoặc `{ unsupported: "<lý do>" }` khi adapter không cấp được một grant |
| `permissions` | | `{ scoped, inspect? }`. `scoped: true` = quyền theo từng nút (`grants`: shell / mcp) được áp qua dòng lệnh. `scoped: false` = harness tự quyết, board chỉ cảnh báo và đọc khai báo (mục [Harness board không giới hạn được quyền](#harness-board-không-giới-hạn-được-quyền)). `inspect` = cách đọc config đó (chỉ đọc) |
| `capabilities` | ✅ | `{ mcp: 'by-name' \| 'own-config' \| 'none' }`. `by-name` = adapter dịch grant mcp sang tên tool của harness (claude); `own-config` = config của harness quyết định, grant được nhận và bỏ qua (codex, opencode); `none` = không cấp được MCP, grant mcp trả `{ unsupported }` (gemini) |
| `sessions` | | `true` = runner tạo UUID và truyền `session: { id, resume }`; `'harness'` = harness tự cấp id, runner đọc id đó từ output sau lượt chạy (qua `sessionId`) rồi lần sau truyền `{ id, resume: true }` |
| `sessionId(output)` | | với `sessions: 'harness'`: id phiên đọc từ output (chuỗi `ses…`), hoặc `null` |
| `sessionNotFound(text, id)` | | `true` khi resume thất bại vì phiên không còn → runner chạy lại một lần với phiên mới |
| `usageLimit(text)` | | `{ resets }` khi output là thông báo hết quota, ngược lại `null` |
| `usage(text)` | | `{ input, output, cacheRead }` token của lượt chạy, hoặc `null`. Claude: chạy `--output-format json`, đọc dòng `result` cuối (`input_tokens` / `output_tokens` / `cache_read_input_tokens`). OpenCode: cộng dồn `part.tokens` của mọi step event trong `--format json` (`cache.read`, output gồm cả `reasoning`). Tên trường **chưa kiểm chứng** bằng lượt chạy thật |
| `logLine(line)` | | Dòng log cho một dòng output của lượt đồng bộ Jira: chuỗi để ghi, `null` để bỏ dòng. Không có → ghi nguyên output. Claude và OpenCode có (đọc JSON stream, giữ text của agent) |
| `inlineSkill` | | `true` = harness không đọc được thư mục skill ngoài worktree → prompt chứa nguyên văn `SKILL.md`; bỏ trống = prompt chỉ trỏ tới `<skillDir>/SKILL.md` |
| `hook` | | Harness có hệ thống hook dạng lệnh. Không có → doctor cảnh báo "board chỉ thấy lần chạy từ runner". Các trường ở mục 4 |

`run` là yêu cầu **trung tính**, adapter tự dịch sang cờ của CLI mình:

| Trường của `run` | Ý nghĩa | Claude dịch thành |
|---|---|---|
| `query` | Câu lệnh hằng số; prompt thật luôn đi qua **stdin** | `-p <query>` |
| `model` | Model của agent (đã kiểm tra ký tự) hoặc `null` | `--model` |
| `session` | `{ id, resume }` hoặc `null` (chỉ khi `sessions: true`) | `--session-id` / `--resume` |
| `grants` | Quyền trung tính: `{ kind: 'shell', command: 'verify' \| 'git-read' \| 'dev' }`, `{ kind: 'mcp', server, access: 'read' \| 'write' }`, `{ kind: 'skill-dir', path }` | xem bảng grant bên dưới |
| `nativeTools` | Tên tool **gốc của harness**, do người dùng tự ghi (`RUNNER_EXTRA_TOOLS` / `TRACKER_AGENT_NATIVE_TOOLS`) | `--allowedTools ...` |
| (luôn) | Danh sách chặn: `git push`, `git reset --hard`, `rm`, `curl`, `wget`, `npm install`, `npm publish` | `--disallowedTools` |
| `repo` | `false` khi thư mục chạy không phải git repo (lượt đồng bộ Jira) | — (Codex thêm `--skip-git-repo-check`) |
| `sync` | `true` cho lượt đồng bộ Jira: chỉ có `grants` / `nativeTools`, không session | Bỏ danh sách chặn `--disallowedTools` |

Grant của Claude (danh sách tool theo từng MCP server nằm trong `claude.js`):

| Grant | Claude |
|---|---|
| `shell.verify` | `Bash(npm run verify)` |
| `shell.git-read` | `Bash(git status)`, `Bash(git diff *)`, `Bash(git log *)`… (mọi lượt chạy) |
| `shell.dev` | `Bash(npm run *)`, `Bash(npx vitest *)`… (lượt code) |
| `mcp` server `atlassian`, `access: read` | 7 tool đọc `mcp__atlassian__*` |
| `mcp` server `atlassian`, `access: write` | 7 tool ghi (gồm `executeWrite`; không có `executeDestructive`) |
| `mcp` server khác | `{ unsupported: 'claude has no tool list for MCP server <tên>' }` |
| `skill-dir` | `--add-dir <path>` (Gemini: `--include-directories`, headless chưa kiểm chứng) |

Grant mcp mà adapter không cấp được → `command()` trả `{ unsupported }`; runner báo `Harness <tên> không dùng được: <lý do>` và **không spawn**. Gemini luôn từ chối grant mcp (`capabilities.mcp: none`); Codex / OpenCode nhận rồi bỏ qua vì config của chúng quyết định.

Hai trường riêng của OpenCode: `run.agent` (tên agent / profile bên harness, đã kiểm tra ký tự) → `--agent <tên>`; `run.opencodeAuto` (`RUNNER_OPENCODE_AUTO=1`, mặc định tắt) → `--auto`. Adapter khác bỏ qua hai trường này.

Quy tắc an toàn (giữ nguyên như trước):
- Tham số dòng lệnh chỉ là hằng số hoặc giá trị đã kiểm tra (UUID, model). **Không bao giờ** đưa prompt hay ghi chú của người dùng vào args.
- Harness là shim `.cmd` của npm trên Windows → dùng helper `shim()` trong `harnesses/shared.js` (đi qua `cmd.exe`, tự đặt nháy).
- Quyền mặc định hẹp: sửa file trong worktree. Không commit, không push.

## 4. Sự kiện trung tính (hook → board)

| Sự kiện | Cột | Trường thêm |
|---|---|---|
| `prompt` | 🤖 AI đang chạy | — |
| `waiting` | 🙋 Chờ bạn | `permission: true` → 🔥 thông báo ngay; `message` |
| `stop` | 🙋 / 👥 / ⛔ theo dòng status của skill | `status`, `statusMtime` (helper tự đọc) |

Mỗi dòng còn có `source`, `task`, `repo`, `root`, `cwd`, `session`. Helper `monitor/lib/hook-event.js` làm phần chung: tìm git root (hỗ trợ worktree), lấy mã task từ tên nhánh, đọc `status.jsonl` khi `stop`, ghi vào `events.jsonl`.

**Một script cho mọi harness:** `monitor/hooks/harness-hook.js <tên>`. Script đọc stdin JSON của harness (Claude, Codex, Gemini đều gửi `hook_event_name`, `cwd`, `session_id`), tra bảng đổi tên trong adapter rồi gọi helper. Adapter khai báo trong trường `hook`:

| Trường | Ý nghĩa |
|---|---|
| `file(env, home)` | File cấu hình mà `install-hooks.js` sửa |
| `events` | Tên sự kiện gốc → `prompt` / `waiting` / `stop` |
| `permission(input)` | Sự kiện `waiting` này có phải xin quyền không |
| `timeout` | Theo đơn vị của harness: Claude, Codex tính bằng giây; Gemini tính bằng mili-giây |
| `stdout` | Script in ra gì: `''` (Claude) hoặc `'{}'` (Codex, Gemini đọc stdout như JSON) |
| `extra`, `legacyMarks` | Trường thêm cho handler (Gemini cần `name`); chuỗi lệnh cũ vẫn tính là của mình (`claude-hook.js`) |

| Harness | Sự kiện gốc → trung tính | File cấu hình |
|---|---|---|
| Claude | `UserPromptSubmit` → prompt · `Notification` → waiting (message có "permission") · `Stop` → stop | `~/.claude/settings.json` (`CLAUDE_SETTINGS`) |
| Codex | `UserPromptSubmit` → prompt · `PermissionRequest` → waiting + xin quyền · `Stop` → stop | `~/.codex/hooks.json` (`CODEX_HOME`). Phải duyệt bằng `/hooks` trong codex rồi hook mới chạy |
| Gemini | `BeforeAgent` → prompt · `Notification` (`notification_type: ToolPermission`) → waiting + xin quyền · `AfterAgent` → stop | `~/.gemini/settings.json` (`GEMINI_SETTINGS`) |

Cài: `node monitor/install-hooks.js` (= claude) hoặc `node monitor/install-hooks.js codex gemini`; thêm `--uninstall` để gỡ. `hooks/claude-hook.js` được giữ lại cho các máy đã cài theo kiểu cũ.

Tương thích ngược: board vẫn đọc các dòng cũ mang tên Claude (`UserPromptSubmit` → `prompt`, `Notification` → `waiting`, `Stop` → `stop`), nên `events.jsonl` đang có không bị hỏng.

## 5. Thêm một harness mới — checklist

1. Tạo `monitor/lib/harnesses/<tên>.js` (chép `gemini.js` làm mẫu), điền `name`, `bin`, `command`.
2. Thêm một dòng `require('./<tên>')` vào `monitor/lib/harnesses/index.js`.
3. Thêm test trong `monitor/test/harnesses.test.js`: dòng lệnh dựng ra đúng, args không chứa prompt.
4. `npm test`, rồi `npm run doctor` trên máy có CLI đó.
5. Chạy thật một hành động từ board (ví dụ `analyze`), xem log của lượt chạy. Cờ nào chưa chạy thật → ghi **chưa kiểm chứng** trong code và trong bảng mục 6.
6. (Tuỳ chọn) Hook: nếu harness có hook dạng lệnh nhận stdin JSON, chỉ cần thêm trường `hook` vào adapter (mục 4), rồi `node monitor/install-hooks.js <tên>`. Harness chỉ có plugin (như OpenCode) thì viết plugin gọi `recordHookEvent`.

Không cần sửa `runner/`, `agents.js`, `doctor.js`, `server.js` hay `legacy/index.html`. ⚙ Agents và doctor tự nhận harness mới.

## 6. Trạng thái các harness

| Harness | Chạy headless | Model | Phiên (resume) | MCP đọc (`mcp: by-name`) | Hết quota | Hook gõ tay |
|---|---|---|---|---|---|---|
| `claude` | ✅ đã chạy thật | ✅ `--model` | ✅ | ✅ | ✅ câu chữ đã thấy | ✅ `claude-hook.js` |
| `gemini` | ✅ đã chạy thật (công ty) | ⚠️ `-m` chưa kiểm chứng | — | — chưa dịch tên tool MCP | ⚠️ 429 / quota, chưa kiểm chứng | ⚠️ theo docs, chưa chạy thật |
| `codex` | ⚠️ đúng theo docs nhưng chưa chạy thật: `codex exec --sandbox workspace-write -` (`-` = toàn bộ prompt từ stdin) | ⚠️ `-m` | — (id phiên do Codex tự sinh, chưa nối) | — | ⚠️ "usage limit", chưa kiểm chứng | ⚠️ theo docs, chưa chạy thật |
| `opencode` | ✅ đã chạy thật (2.4.2/2.4.3): `opencode run --archived --format json`, prompt qua stdin; `--auto` khi `RUNNER_OPENCODE_AUTO=1` (kiểm lại 2026-12-02) | ✅ `-m` (có `#variant`); `--agent coder` đã chạy thật (2026-12-02) | ✅ runner đọc `sessionID` từ output JSON (2.4.3), lưu `sessions.json`, lần sau resume bằng `-s ses_…` (kiểm lại 2026-12-02) | — (theo config OpenCode) | ✅ câu chữ đã thấy: `Free usage limit reached`, exit 1 | ✅ plugin đã cài: `prompt`, `permission.asked` (waiting) và `session.step.ended` với `finish: "stop"` (stop) chạy thật (2026-12-02, 2.4.3) |

`—` = adapter chưa khai báo; runner bỏ qua tính năng đó thay vì lỗi. Grant `mcp` mà adapter không cấp được thì lượt chạy **dừng trước khi spawn** (`{ unsupported }`), không chạy thiếu quyền; agent `analyze` / design / plan của harness đó không đọc được Jira headless — dán nội dung cần thiết vào ô ghi chú khi bấm chạy.

**Lưu ý khi tích hợp (rà lại 2026-11-29; OpenCode 2026-12-02):**
- **Codex — đồng bộ Jira:** lượt đồng bộ chạy trong thư mục file sprint, không phải git repo → adapter thêm `--skip-git-repo-check` (theo docs Codex). Sandbox `workspace-write` có chặn mạng hay không thì docs không nói; nếu skill Jira cần trình duyệt / mạng mà bị chặn thì `sync.log` sẽ cho thấy — **chưa kiểm chứng**.
- **Codex trên Windows:** sandbox của `codex exec` trên Windows **chưa kiểm chứng**.
- **OpenCode — huỷ lượt chạy:** `opencode run` mặc định nói chuyện với service chạy nền của OpenCode. Nút huỷ chỉ kill tiến trình `opencode run`; phiên bên trong service có dừng theo hay không **chưa kiểm chứng**.
- **OpenCode — `--auto` và danh sách `deny`:** `RUNNER_OPENCODE_AUTO=1` thêm `--auto`: OpenCode duyệt mọi thứ config **không** `deny`, nên phải giữ danh sách chặn trong `opencode.json` (V2 dùng `permissions`; V1 dùng `permission` — xem [docs quyền](https://opencode.ai/docs/permissions/)). Ví dụ tối thiểu:
  ```jsonc
  {
    "$schema": "https://opencode.ai/config.json",
    "permissions": [
      { "action": "shell", "resource": "git push *", "effect": "deny" },
      { "action": "shell", "resource": "git reset --hard *", "effect": "deny" },
      { "action": "shell", "resource": "rm *", "effect": "deny" },
      { "action": "read", "resource": "*.env", "effect": "deny" }
    ]
  }
  ```
- **OpenCode — log:** `--format json` in ra một sự kiện JSON mỗi dòng; runner chỉ ghi phần `part.text` (và dòng lỗi) vào log, nên log vẫn đọc được. `sessionID` lấy từ chính stream đó.
- **OpenCode — đọc SKILL.md ngoài worktree:** quan sát trên OpenCode 2.4.5 ở máy nhà: agent đọc được `<skillDir>/SKILL.md` nằm ngoài worktree, nên adapter không đặt `inlineSkill` và prompt chỉ trỏ tới file. Runner không khai báo `dirs` cho OpenCode, và quyền đọc do config OpenCode của người dùng quyết định. **Chưa kiểm chứng** khi `permission.read` bị giới hạn ngoài worktree: lúc đó agent không đọc được skill và prompt không có nội dung dự phòng. Cách xử lý: đặt `inlineSkill: true` trong `monitor/lib/harnesses/opencode.js` (prompt chứa nguyên văn SKILL.md, tốn token hơn).
- **OpenCode — plugin (kiểm 2026-12-02, 2.4.3):** sự kiện cuối lượt là `session.step.ended` với `data.finish: "stop"` → `stop`; các bước giữa lượt có `finish: "tool-calls"` nên plugin chỉ lấy `finish: "stop"`. `prompt` và `permission.asked` → `waiting` cũng chạy thật. `permission.asked` **không phát** khi lệnh bị config `deny` (ví dụ `git push --dry-run`). `session.idle` có trong types 2.4.3 nhưng **không phát** trong `opencode run`; plugin giữ nó làm alias. Event V2 có dạng `{ type, location, data }`; plugin lấy `cwd` từ `location.directory`, vì một instance nhận event của mọi project đang mở.
- **OpenCode — nơi ghi event:** plugin chạy **trong process service** của OpenCode, nên `WORK_MONITOR_EVENTS` lấy từ môi trường lúc service khởi động. Biến đặt trong shell bị bỏ qua khi service đã chạy sẵn; event vẫn vào `~/.work-monitor/events.jsonl` (đã kiểm chứng 2026-12-02). Muốn đổi file thì khởi động lại service với biến đó. OpenCode tự nạp lại plugin khi file `index.js` đổi (quan sát 2026-12-02); nếu vẫn chạy code cũ thì restart app / `opencode service restart`.
- **Gemini:** `--allowed-tools` đã deprecated (Policy Engine thay thế) nhưng vẫn là cờ đang dùng; nếu một bản Gemini mới bỏ hẳn cờ này, `implement` / `fix` sẽ không chạy được verify.
- **Gemini — `.gitignore`:** công cụ đọc file của Gemini tôn trọng `.gitignore` mặc định (chưa kiểm chứng), nên `.agent-work/` **không** được nằm trong `.gitignore` của repo FE khi chạy Gemini; dùng `.git/info/exclude` thay thế.

### Harness board không giới hạn được quyền

Adapter khai báo `permissions.scoped`:
- `true` (claude, gemini): board giới hạn quyền theo từng nút, qua dòng lệnh.
- `false` (codex, opencode): harness tự quyết agent được sửa file, chạy shell, gọi MCP. Board **không giới hạn được**.

Khi một agent đang dùng harness `scoped: false`, board hiện cảnh báo ở 3 chỗ:
- **⚙ Agents**: dòng ⚠️ dưới ô chọn harness, kèm khai báo (nếu có) hoặc "Chưa khai báo".
- **Header**: `▶ Runner: <harness> ⚠️` (tooltip giải thích).
- **Doctor**: dòng `Quyền <harness>` mức cảnh báo; chưa khai báo thì có gợi ý làm bước 5b.

**Khai báo quyền** (`~/.work-monitor/harnesses.json`, hoặc đường dẫn trong `WORK_MONITOR_HARNESSES`): agent setup đọc config của harness bằng cách đọc-only theo `permissions.inspect` của adapter, rồi ghi `edit`, `shell`, `verify`, `mcp` (mỗi cái `allow` / `ask` / `deny` / `unknown`), kèm `checkedAt` (ngày) và `note` (≤ 200 ký tự). Board chỉ hiển thị khai báo, không tự kiểm tra lại config. Quy trình đầy đủ: [monitor/AGENT-SETUP.md](../monitor/AGENT-SETUP.md) bước 5b.

Lưu ý: trong chế độ headless, `ask` bị từ chối tự động (đã quan sát trên OpenCode 2.4.2), nên `ask` nghĩa là agent không làm được việc đó.

## 7. Đối chiếu với tài liệu Codex, Gemini CLI, OpenCode (2026-11-29)

Đã đọc tài liệu chính thức. **Codex chưa chạy thật**. OpenCode 2.4.2 đã chạy thật trên máy nhà (các điểm đánh dấu "đã quan sát" bên dưới). Kết quả: hợp đồng ở mục 3 đủ cho cả 4 harness nếu mở rộng 4 điểm bên dưới.

| Điểm | Claude | Codex | Gemini | OpenCode |
|---|---|---|---|---|
| Prompt qua stdin | ✅ | ✅ `codex exec -` | ✅ `-p` được nối sau stdin | ✅ đã quan sát trên 2.4.2: stdin được đọc cùng một câu lệnh hằng số |
| Model | `--model` | `-m` | `-m` (alias `auto`, `pro`, `flash`…) | `-m provider/model` |
| Phiên | runner tự tạo id (`--session-id`) | Codex sinh id (`thread_id` trong `--json`), resume `codex exec resume <id>` | id trong event `init` (`-o stream-json`), resume `-r <id>` | id trong output `--format json` (đã quan sát 2.4.3), resume `-s <id>` (đã chạy thật); runner đã nối qua `sessions: 'harness'` |
| Quyền | cờ `--allowedTools` | chỉ sandbox (`read-only` mặc định / `workspace-write`), không có allowlist từng tool | `--allowed-tools` **deprecated** → Policy Engine (file) | file config `permissions` (action / resource / effect; MCP = `<server>_<tool>`); headless chỉ có `--auto` ("CI only"). Đã quan sát: `ask` headless bị từ chối tự động (exit 0); `OPENCODE_CONFIG_CONTENT` không ghi đè quy tắc chung; `OPENCODE_CONFIG` làm treo → **không có quyền theo từng lượt**, board chỉ cảnh báo (mục 6) |
| Hook gõ tay | `UserPromptSubmit` / `Notification` / `Stop` | `UserPromptSubmit` / `PermissionRequest` / `Stop` trong `~/.codex/hooks.json`; stdin có `session_id`, `cwd`, `hook_event_name` | `BeforeAgent` / `Notification` (`notification_type: ToolPermission`) / `AfterAgent` trong `~/.gemini/settings.json` → `hooks`; stdin có `session_id`, `cwd`, `hook_event_name` | không có hook dạng lệnh; plugin JS (`ctx.event.subscribe()`); `prompt`, `permission.asked` → `waiting`, `session.step.ended` (`finish: "stop"`) → `stop` đã chạy thật (2.4.3, 2026-12-02); `session.idle` có trong types nhưng không phát |
| Ghi chú | | MCP của project chỉ nạp khi project được trust (`--trust`) | Tài khoản miễn phí / Google One chuyển sang Antigravity CLI từ 18/06/2026. Exit code: 0 / 1 / 42 (input) / 53 (hết lượt) | `ask` trong chế độ headless: client tự quyết, `deny` luôn được giữ. Đã quan sát: `--archived` có trong `--help` 2.4.2, tác dụng chưa kiểm chứng |

**Mở rộng hợp đồng.** Điểm 4 đã làm (mục 4); điểm 2 đã làm cho OpenCode (2026-12-02). Điểm 1 và 3 chưa code, làm khi thêm harness thật sự cần:

1. **`run.promptFile`**: runner ghi prompt ra file trong `.agent-work/<KEY>/runs/`, adapter chọn stdin hay đính kèm file. **Không cần cho OpenCode 2.4.2**: stdin đã chạy (đã quan sát). Không bao giờ đưa SKILL.md vào args: cmd.exe giới hạn khoảng 8 KB và có nguy cơ chèn lệnh.
2. **`sessions: 'runner' | 'harness'`** + **`sessionId(output)`**: với harness tự cấp id (Codex, Gemini, OpenCode), runner lưu id **sau** lượt chạy thay vì tạo trước. ✅ **Đã làm cho OpenCode**; Codex / Gemini chưa nối.
3. **`run.workDir`**: thư mục của lượt chạy để adapter ghi file quyền riêng (Gemini Policy Engine, OpenCode `permissions`). Grant `shell` / `mcp` / `skill-dir` giữ nguyên ý nghĩa; cách CLI nạp file **chưa kiểm chứng**.
4. ✅ **Hook dùng chung**: Codex và Gemini nhận stdin JSON cùng dạng với Claude → bảng đổi tên sự kiện nằm trong adapter (`hook.events`), một script `hooks/harness-hook.js <tên>` dùng cho cả ba, `install-hooks.js` đọc vị trí file cấu hình từ adapter. OpenCode cần plugin riêng (chưa làm).

Nguồn: [Codex non-interactive](https://learn.chatgpt.com/docs/non-interactive-mode) · [Codex hooks](https://learn.chatgpt.com/docs/hooks) · [Gemini CLI reference](https://geminicli.com/docs/cli/cli-reference/) · [Gemini headless](https://geminicli.com/docs/cli/headless/) · [Gemini hooks reference](https://geminicli.com/docs/hooks/reference/) · [OpenCode CLI](https://opencode.ai/docs/cli/) · [OpenCode permissions](https://opencode.ai/docs/permissions/) · [OpenCode server plugins](https://opencode.ai/docs/build/plugins/server/)
