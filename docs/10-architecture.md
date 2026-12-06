# Work Monitor — kiến trúc tổng thể

Tài liệu này là bản đồ để hiểu toàn bộ hệ thống trong một lần đọc. Chi tiết từng phần nằm ở các tài liệu riêng, được dẫn ở cuối mỗi mục:
[04 Board](04-monitor.md) · [05 Runner](05-agent-runner.md) · [06 Setup](06-setup.md) · [07 Harness adapter](07-harness-adapters.md) · [08 Jira script](08-jira-scripts.md) · [09 Context và phiên bản](09-context-and-versioning.md).

Trạng thái theo code ở commit `2c2639e` (2026-12-06).

## 1. Hệ thống làm gì

Đây là một board kanban cá nhân chạy trên `localhost:4317`, phục vụ ba việc:

1. **Theo dõi:** task trong sprint Jira tự lên board. Thẻ tự đổi cột khi agent (Claude Code, Gemini, OpenCode…) chạy, dừng hoặc xin quyền, và trình duyệt báo khi có việc chờ bạn.
2. **Điều khiển:** từ thẻ bấm ▶ để chạy một skill (Phân tích → Phương án → Design → Plan → Code → Checklist → Review). Skill chạy headless trong git worktree riêng của task.
3. **Ghi Jira:** log giờ, chuyển trạng thái sub-task, xuất báo cáo estimate.

## 2. High level design

```mermaid
flowchart LR
  subgraph Browser["Trình duyệt"]
    UI["Web UI (React)<br/>monitor/web/app"]
  end

  subgraph Server["Board server — Node, 127.0.0.1:4317<br/>monitor/server/src"]
    HTTP["http/ + routes/<br/>REST + SSE"]
    MON["monitor.ts<br/>dựng BoardState"]
    BOARD["board/<br/>cột, WIP, thời gian"]
    RUN["runner/<br/>chạy skill headless"]
    CTX["context/<br/>cache ngữ cảnh task"]
    DOCS["docs/<br/>tài liệu agent + lịch sử"]
    JA["jira/<br/>Jira adapter"]
  end

  subgraph Lib["monitor/lib — JS thuần, không dependency"]
    HA["harnesses/*<br/>Harness adapter"]
    EV["events.js"]
  end

  subgraph Local["Máy của bạn"]
    E[("~/.work-monitor/events.jsonl")]
    CFG[("~/.work-monitor/<br/>agents.json · harnesses.json<br/>context/KEY/")]
    WT[("Worktree của task<br/>.agent-work/KEY/")]
    SK[(".agents/skills/*/SKILL.md")]
  end

  CLI["Agent CLI<br/>claude · gemini · codex · opencode"]
  HOOK["hooks/harness-hook.js"]
  JIRA["Jira / Confluence"]

  UI <-->|"fetch /api/* · SSE /api/stream"| HTTP
  HTTP --> MON
  MON --> BOARD
  MON --> JA
  MON --> CTX
  MON --> DOCS
  HTTP --> RUN
  RUN -->|"command()"| HA
  RUN -->|spawn, prompt qua stdin| CLI
  RUN --> WT
  RUN --> SK
  CLI -->|"ghi doc, status.jsonl"| WT
  CLI -.->|"hook khi bạn gõ tay"| HOOK
  HOOK --> EV
  RUN --> EV
  EV --> E
  E -->|watch| MON
  JA <--> JIRA
  CTX --> CFG
  RUN --> CFG
```

**Nguyên tắc chính:**

- **Log là nguồn sự thật.** Mọi thứ xảy ra ở máy (hook, runner, kéo thẻ, log giờ, ngày nghỉ) được ghi thêm một dòng vào `events.jsonl`. Trạng thái thẻ được tính lại từ Jira cộng với log này, nên server tắt rồi bật lại không mất gì.
- **Hai trục adapter độc lập** (về thiết kế; xem mục 7 cho chỗ còn dính nhau):
  - **Jira adapter** trả lời câu hỏi "lấy sprint, log giờ, chuyển trạng thái bằng cách nào".
  - **Harness adapter** trả lời câu hỏi "chạy agent CLI nào, với cờ gì".
- **Server chỉ nghe `127.0.0.1`.** Mọi POST phải có Origin của chính board và token riêng của lần khởi động đó.
- **Agent không bao giờ commit hay push.** Runner chỉ tạo worktree và nhánh; mọi thao tác git ra ngoài vẫn làm tay.

## 3. Thành phần (detail level)

### 3.1 Server — `monitor/server/src`

TypeScript chạy thẳng bằng type stripping của Node (không có bước build). `monitor/server.js` là shim tự thêm cờ.

| Thư mục / file | Trách nhiệm |
|---|---|
| `main.ts` | Khởi động: `loadConfig()` → `createMonitor()` → `createApp()`, nghe cổng, bật poll Jira và watch `events.jsonl`, broadcast SSE mỗi 60 giây |
| `config.ts` | Đọc mọi biến môi trường **một lần** thành `Config`: `jiraConfigFromEnv`, `runnerConfigFromEnv`… |
| `monitor.ts` | Trái tim: giữ sprint gần nhất, đọc events, gọi `board/` để dựng thẻ, gắn thông tin runner/context/docs, trả `BoardState` (`state()`), báo SSE khi có thay đổi |
| `http/` | `app.ts` (server), `security.ts` (Host, Origin, token), `router.ts`, `sse.ts`, `static.ts` (phục vụ `web/dist` và `/legacy`), `body.ts` (đọc body và kiểm tra bằng zod) |
| `routes/` | Route theo nhóm, xem mục 5.4 |
| `board/` | Logic thuần, không I/O: `board.ts` (cột, WIP, phase, ưu tiên), `time.ts` (ngày làm, badge thời gian, capacity), `markdown.ts` (chỉ cho `/legacy`) |
| `jira/` | Bốn Jira adapter: `mock`, `rest`, `script`, `agent` (`agent` có hai chế độ: skill và mcp) |
| `runner/` | `index.ts` (vòng đời một lượt chạy), `actions.ts` (danh sách hành động được phép), `prompt.ts`, `worktree.ts`, `git.ts`, `sessions.ts`, `history.ts`, `usage.ts`, `editor.ts` |
| `context/task-context.ts` | Lấy description, comment và trang Confluence của task qua `adapter.getContext`, lưu thành markdown ở `~/.work-monitor/context/<KEY>/`, chạy nền từng task một |
| `docs/` | `agent-docs.ts` (liệt kê `.md` trong `.agent-work/<KEY>/`, đánh dấu lỗi thời), `doc-history.ts` (repo git riêng cho từng task để xem phiên bản) |
| `agents/` | `agents.ts` (cài đặt harness/model/bật-tắt theo skill, ở `agents.json`), `skill-form.ts` (form sửa SKILL.md), `pr-branch.ts` |

### 3.2 Thư viện chung — `monitor/lib` (JS thuần)

Phần này nằm trên đường chạy của hook, nên chạy bằng `node` thường, không import `.ts` và không có dependency.

| File | Trách nhiệm |
|---|---|
| `harnesses/index.js` + mỗi harness một file | Harness adapter (contract ở mục 5.2) |
| `harnesses/shared.js` | `shim()` cho `.cmd` trên Windows, `childEnv()`, kiểu `HarnessAdapter` |
| `events.js` | Đọc và ghi `events.jsonl` |
| `hook-event.js` | Chuyển sự kiện hook riêng của harness thành sự kiện trung tính (`prompt` / `waiting` / `stop`) |
| `harness-decl.js` | Đọc khai báo quyền của harness board không giới hạn được (`harnesses.json`) |
| `task-key.js` | Lấy mã task từ tên nhánh |
| `web-build.js` | Kiểm tra bản build web có cũ hơn mã nguồn không |

Hook: `hooks/harness-hook.js <harness>` dùng chung cho mọi harness; `hooks/opencode-plugin.js` cho OpenCode; `install-hooks.js` cài và gỡ; `doctor.js` kiểm tra máy.

### 3.3 Web — `monitor/web/app`

Vite + React + TypeScript, build ra `monitor/web/dist`.

| Thư mục | Trách nhiệm |
|---|---|
| `api/` | `client.ts` (`getJson` / `postJson`, tự gắn token), `useBoardState.ts` (TanStack Query + SSE `/api/stream`) |
| `app/` | Khung chung: dialog (Radix), toast, icon, class dùng chung (`ui.ts`) |
| `board/` | Board, Header (chip WIP, runner, sync), Column, Card, DocLinks, PhaseStrip, CapacityBar, kéo thả (`dnd/`) |
| `features/` | Mỗi tính năng một thư mục: `run`, `log`, `diff`, `doc` (Streamdown), `worklog`, `transition`, `agents`, `skill-editor`, `report`, `days-off`, `notify`, `needs-you`, `palette`, `activity`, `card` |

`monitor/shared/src` chứa schema zod dùng chung cho server và web: `BoardState` (`state.ts`) và body các POST (`api.ts`).

## 4. Các luồng chính

### 4.1 Mở board và cập nhật realtime

```mermaid
sequenceDiagram
  participant UI as Web UI
  participant S as Server
  participant M as monitor.ts
  participant J as Jira adapter
  participant E as events.jsonl
  UI->>S: GET /api/state
  S->>M: state()
  M->>J: getSprint() (theo chu kỳ poll, có cache)
  M->>E: đọc events
  M-->>UI: BoardState
  UI->>S: GET /api/stream (SSE)
  E-->>M: file đổi (watch)
  M-->>UI: SSE: state mới
```

Cột của thẻ = **Jira quyết định nhóm lớn** (To Do / Done) + **sự kiện local mới nhất quyết định cột chi tiết** (🤖 / 🙋 / 👤 / ⏳). Chi tiết: [04 mục 4](04-monitor.md#4-trạng-thái-thẻ-được-quyết-định-thế-nào).

### 4.2 Chạy một skill từ board

```mermaid
sequenceDiagram
  participant UI as Web UI
  participant R as runner/index.ts
  participant A as agents.json
  participant W as Worktree
  participant H as Harness adapter
  participant C as Agent CLI
  participant E as events.jsonl
  UI->>R: POST /api/run {key, action, note}
  R->>R: kiểm tra key, action thuộc ACTIONS
  R->>A: agentSettings(skill) → harness, model, enabled
  R->>W: ensureWorktree (nhánh feature/KEY-slug)
  R->>W: chép local files, context/, diff.patch (nếu review code)
  R->>W: historyBefore: commit sửa tay, đánh số lượt
  R->>R: buildPrompt (skill theo tham chiếu, input, context)
  R->>H: command(run) → cmd, args
  R->>E: run-start
  R->>C: spawn, prompt qua stdin
  C->>W: ghi analysis.md / PLAN.md / code…, status.jsonl
  C-->>R: thoát (log ở .agent-work/KEY/runs/)
  R->>R: hết quota? phiên mất → chạy lại một lần
  R->>E: run-end (+ status, usage)
  E-->>UI: SSE: thẻ về 🙋 kèm bước tiếp theo
```

- **Hành động là danh sách cố định** trong `runner/actions.ts`: `analyze`, `options`, `design`, `plan`, `implement`, `test-checklist`, `review` (target: design / plan / code; mode: self / peer).
- **Mỗi hành động có input chính và input dự phòng** (ví dụ `plan` đọc `design.md` và `analysis.md`, dự phòng là `context/`), để agent chỉ đọc đúng cái cần ([09 mục 2.3](09-context-and-versioning.md)).
- **Phiên:** một phiên cho mỗi cặp (task, hành động) với harness có `sessions`. Review luôn chạy phiên mới để khách quan.
- **Giới hạn:** im lặng quá `RUNNER_SILENT_MIN` thì chỉ cảnh báo; quá `RUNNER_TIMEOUT_MIN` thì dừng cả cây process.

Chi tiết: [05](05-agent-runner.md).

### 4.3 Bạn gõ tay trong agent CLI (hook)

```mermaid
sequenceDiagram
  participant You as Bạn
  participant C as Claude Code / Codex / Gemini
  participant HK as hooks/harness-hook.js
  participant E as events.jsonl
  participant M as Server
  You->>C: gửi prompt (đang ở nhánh feature/KEY-…)
  C->>HK: UserPromptSubmit
  HK->>HK: cwd → nhánh → mã task
  HK->>E: {event: prompt, task: KEY}
  E-->>M: watch → thẻ sang 🤖
  C->>HK: Notification (xin quyền)
  HK->>E: {event: waiting, permission: true}
  E-->>M: thẻ sang 🙋 + 🔥, trình duyệt báo ngay
```

Hook chỉ ghi thêm một dòng rồi thoát ngay, vì agent CLI phải chờ hook chạy xong.

### 4.4 Đồng bộ Jira

| `JIRA_ADAPTER` | Đọc sprint | Log giờ / chuyển trạng thái | Ngữ cảnh task (`getContext`) |
|---|---|---|---|
| `mock` | `mock/sprint.json` | trong bộ nhớ | có (giả lập) |
| `rest` | Jira Cloud REST, token cá nhân | ghi ngay | có |
| `script` | lệnh `JIRA_SCRIPT_SPRINT` | ghi ngay qua lệnh | chỉ khi có `JIRA_SCRIPT_CONTEXT` |
| `agent` | agent headless chạy skill Jira (browser) và ghi `sprint.json` | xếp vào outbox, gửi ở lần đồng bộ sau | **không** |
| `mcp` | như `agent`, nhưng agent đi qua Atlassian MCP | như `agent` | **không** |

```mermaid
flowchart LR
  B["↻ Tải lại sprint"] --> AG["jira/agent.ts sync()"]
  AG -->|"harnessCommand(sync: true)"| CLI["Agent CLI headless"]
  CLI -->|"skill / MCP"| JIRA[Jira]
  CLI -->|ghi| F[("sprint.json")]
  F --> AG --> MON["monitor.ts"]
  OB[("outbox: worklog, transition")] --> CLI
```

## 5. Các contract

### 5.1 Jira adapter — `server/src/jira/index.ts`

```ts
interface JiraAdapter {
  name: string;
  getSprint(): Promise<{ sprint: Sprint | null; issues: RawIssue[] }>;
  logWork(key: string, w: { minutes; started?; comment?; remainingMinutes? }): Promise<void>;
  transition(key: string, to: 'indeterminate' | 'done'): Promise<void>;
  getContext?(key: string): Promise<{ description; comments; pages }>; // tuỳ chọn
  // Riêng adapter agent / mcp:
  sync?(): boolean;
  syncState?(): { syncing; lastSync; syncError; pending };
  pendingTransitions?(): Map<string, string>;
}
```

- `adapterFromConfig(cfg)` chọn adapter theo `cfg.kind`.
- `RawIssue` (trong `board/board.ts`) là hình dạng trung tính: `key, summary, subtask, statusCategory, parentKey, url, description, oe, remaining, logged, loggedTotal, due, start`. Thời gian tính bằng giây, ngày dạng `YYYY-MM-DD`.
- Contract dạng lệnh cho `script`: [08](08-jira-scripts.md).

### 5.2 Harness adapter — `lib/harnesses/<tên>.js`

| Trường | Ý nghĩa |
|---|---|
| `name`, `bin` | Tên dùng trong config; lệnh CLI |
| `command(run, platform)` | Yêu cầu trung tính `run` → `{ cmd, args, env?, verbatim? }` |
| `permissions` | `{ scoped, inspect? }`: board có áp được quyền theo từng hành động qua dòng lệnh không |
| `sessions`, `sessionId`, `sessionNotFound` | Tiếp tục phiên (runner cấp UUID, hoặc harness tự cấp id) |
| `usageLimit`, `usage`, `logLine` | Đọc output: hết quota, token, dòng log |
| `inlineSkill` | Prompt mang nguyên văn SKILL.md khi harness không đọc được ngoài worktree |
| `hook` | File cài hook, bảng ánh xạ sự kiện riêng → `prompt` / `waiting` / `stop` |

Yêu cầu trung tính `run`:

| Trường | Ý nghĩa |
|---|---|
| `query` | Câu hằng số; prompt thật luôn đi qua stdin |
| `model`, `agent`, `session` | Đã kiểm tra ký tự, không bao giờ chứa chữ người dùng gõ |
| `allow.verify` / `allow.docs` / `allow.git` / `allow.dev` | Quyền theo hành động |
| `tools`, `dirs`, `repo`, `sync` | Tool riêng của harness, thư mục thêm, cờ lượt đồng bộ Jira |

| Harness | `scoped` | Phiên | Hook |
|---|---|---|---|
| claude | ✅ | UUID do runner cấp | ✅ đã kiểm chứng |
| gemini | ✅ (chưa kiểm chứng) | không | chưa kiểm chứng |
| codex | ❌ | không | chưa kiểm chứng |
| opencode | ❌ | id do harness cấp | plugin |

Chi tiết và checklist thêm harness: [07](07-harness-adapters.md).

### 5.3 Skill → board: `status.jsonl`

Mỗi SKILL.md có mục `## Report status (Work Monitor)`. Skill ghi thêm một dòng vào `.agent-work/<KEY>/status.jsonl` (bước hiện tại, trạng thái `done` / `blocked` / `failed` / `waiting-others`, bước tiếp theo, findings). Khi lượt chạy kết thúc, runner đọc dòng này và đưa vào sự kiện `run-end`. Board và form sửa skill dựa vào tên các mục này, nên không được đổi tên mục.

### 5.4 HTTP API — `server/src/routes/`

| Nhóm | Route |
|---|---|
| state | `GET /api/state`, `GET /api/stream` (SSE) |
| runs | `POST /api/run`, `POST /api/cancel`, `GET /api/log`, `GET /api/diff`, `POST /api/open-editor` |
| docs | `GET /api/doc`, `GET /api/doc/versions`, `GET /api/doc/diff` |
| jira | `POST /api/refresh`, `POST /api/move`, `POST /api/transition`, `POST /api/worklog`, `GET /api/worklog-draft`, `GET /api/worklog-day` |
| agents | `GET/POST /api/agents`, `GET/POST /api/skill` |
| khác | `POST /api/context/refresh`, `POST /api/days-off`, `GET /api/report`, `GET /api/pr-branches` |

Body của mọi POST được kiểm tra bằng schema zod trong `shared/src/api.ts`. POST cần header `x-wm-token` và Origin của board.

### 5.5 Sự kiện — `~/.work-monitor/events.jsonl`

| `source` | `event` |
|---|---|
| hook (`<harness>-hook`, `opencode-plugin`) | `prompt`, `waiting` (`permission`), `stop` |
| `runner` | `run-start`, `run-end` (status, usage, lỗi, quota) |
| `board` | `move`, `days-off`, `worklog`, `transition` |

Mỗi dòng có `ts`, `task`, `cwd`. Định dạng: [04 mục 5](04-monitor.md#5-kiến-trúc).

## 6. Dữ liệu được lưu ở đâu

| Nơi | Nội dung | Ai ghi |
|---|---|---|
| `monitor/.env` (hoặc `profiles/*.env`) | Cấu hình Jira, runner (có token, không commit) | bạn |
| `~/.work-monitor/events.jsonl` | Log sự kiện | hook, runner, board |
| `~/.work-monitor/agents.json` | Harness, model, bật/tắt theo skill | ⚙ Agents |
| `~/.work-monitor/harnesses.json` | Khai báo quyền của harness `scoped: false` | bạn / setup agent (AGENT-SETUP bước 5b) |
| `~/.work-monitor/context/<KEY>/` | Ngữ cảnh task dạng markdown + `index.json` | context queue |
| `~/.work-monitor/sprint.json` + outbox | Sprint và việc chờ gửi (adapter agent / mcp) | agent đồng bộ |
| `<repo>-worktrees/<KEY>/` | Worktree của task, nhánh `feature/<KEY>-<slug>` | runner |
| `…/.agent-work/<KEY>/` | Doc của agent, `status.jsonl`, `runs/*.log`, `sessions.json`, `diff.patch`, `context/`, repo git lịch sử | runner, agent |
| `.agents/skills/*/SKILL.md` | 9 skill (nguồn duy nhất) | bạn / ✎ Sửa skill |

## 7. Ranh giới adapter: chỗ còn dính nhau

Về thiết kế, Jira adapter và harness adapter là hai trục độc lập. Trong code hiện có các chỗ **giả định Atlassian MCP** bất kể `JIRA_ADAPTER` là gì. Đây là lý do agent ở công ty vẫn cố gọi Jira MCP:

| Chỗ | Giả định |
|---|---|
| `lib/harnesses/claude.js:11,41` | `allow.docs` luôn mở 7 tool `mcp__atlassian__*` |
| `server/src/runner/actions.ts:18` | Input dự phòng của `analyze` là "the Jira / Confluence tools (MCP)" |
| `server/src/runner/prompt.ts:10` | Prompt ghi "Jira site (use as cloudId)", một khái niệm của MCP |
| `.agents/skills/requirement-analyzer/SKILL.md:13` | Dự phòng là MCP, và gọi đích danh `listJiraIssueComments` |
| `jira/agent.ts` (chế độ `agent` / `mcp`) và `script` khi thiếu `JIRA_SCRIPT_CONTEXT` | Không có `getContext`, nên không có `context/`. Prompt không có dòng "đọc context/ thay vì gọi tool", và agent rơi thẳng vào nhánh dự phòng MCP |

Hướng tách: runner hỏi Jira config xem "nguồn tài liệu" là gì (`context/` có sẵn, MCP, hay không có gì), rồi mới quyết định `allow.docs` và câu dự phòng trong prompt. Skill thì viết trung tính ("tool Jira có trong lượt chạy này, nếu có").

## 8. Cấu hình và triển khai

- **Profile:** `npm run start:home` / `start:company` nạp `monitor/profiles/<tên>.env`. Ở nhà: `mock` hoặc `rest` + claude. Ở công ty: `agent` / `script` + gemini / opencode.
- **Máy mới:** làm theo [AGENT-SETUP](../monitor/AGENT-SETUP.md) (agent tự làm) hoặc [06](06-setup.md) (làm tay). `npm run doctor` kiểm tra Node, Jira, runner, harness và hook.
- **Kiểm thử:** `npm test` (node:test cho server và lib, vitest cho web và shared), `npm run e2e` (Playwright), `npm run demo` (board demo ở cổng 4318 với dữ liệu giả).
