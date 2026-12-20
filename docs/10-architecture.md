# Work Monitor — kiến trúc tổng thể

Tài liệu này là bản đồ để hiểu toàn bộ hệ thống trong một lần đọc. Chi tiết từng phần nằm ở các tài liệu riêng, được dẫn ở cuối mỗi mục:
[04 Board](04-monitor.md) · [05 Runner](05-agent-runner.md) · [06 Setup](06-setup.md) · [07 Harness adapter](07-harness-adapters.md) · [08 Jira script](08-jira-scripts.md) · [09 Context và phiên bản](09-context-and-versioning.md).

Trạng thái: sau S7 của [11](11-external-services.md) (2026-12-06).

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
| `main.ts` | Khởi động: `loadConfig()` (lỗi cấu hình thì in một dòng rồi thoát 1) → `createServices()` → `createMonitor()` → `createApp()`, nghe cổng, bật poll Jira và watch `events.jsonl`, broadcast SSE mỗi 60 giây |
| `config.ts` | Đọc mọi biến môi trường **một lần** thành `Config`: `jiraConfigFromEnv`, `docsConfigFromEnv`, `codeHostKindFromEnv`, `editorConfigFromEnv`, `runnerConfigFromEnv`; từ chối tên biến cũ qua `lib/config-renames.js` |
| `ports/` | Contract của 6 dịch vụ ngoài: `issue-tracker.ts`, `doc-source.ts`, `agent-cli.ts`, `vcs.ts`, `code-host.ts`, `editor.ts` (+ `errors.ts`). Chỉ type, không I/O |
| `services/` | Adapter cho `DocSource`, `Vcs`, `CodeHost`, `Editor`, `AgentCli` và **composition root** `index.ts`; `IssueTracker` vẫn nằm ở `jira/` |
| `monitor.ts` | Trái tim: giữ sprint gần nhất, đọc events, gọi `board/` để dựng thẻ, gắn thông tin runner/context/docs, trả `BoardState` (`state()`), báo SSE khi có thay đổi |
| `http/` | `app.ts` (server), `security.ts` (Host, Origin, token), `router.ts`, `sse.ts`, `static.ts` (phục vụ `web/dist` và `/legacy`), `body.ts` (đọc body và kiểm tra bằng zod) |
| `routes/` | Route theo nhóm, xem mục 5.5 |
| `board/` | Logic thuần, không I/O: `board.ts` (cột, WIP, phase, ưu tiên), `time.ts` (ngày làm, badge thời gian, capacity), `markdown.ts` (chỉ cho `/legacy`) |
| `jira/` | Bốn `IssueTracker` adapter: `mock`, `rest`, `script`, `agent` (`agent` có hai chế độ: skill và MCP qua `TRACKER_AGENT_TOOLS`) |
| `runner/` | `index.ts` (vòng đời một lượt chạy), `actions.ts` (danh sách hành động được phép), `prompt.ts`, `worktree.ts`, `sessions.ts`, `history.ts`, `usage.ts` |
| `context/task-context.ts` | Ghép ngữ cảnh task ở lõi: `tracker.getIssueContext` lấy description/comment, rồi `DocSource` lấy các trang link tới; lưu markdown ở `~/.work-monitor/context/<KEY>/`, chạy nền từng task một |
| `docs/` | `agent-docs.ts` (liệt kê `.md` trong `.agent-work/<KEY>/`, đánh dấu lỗi thời), `doc-history.ts` (repo git riêng cho từng task để xem phiên bản; đọc/ghi qua `Vcs.history`) |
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
| `config-renames.js` | Bảng biến cấu hình cũ → mới; server và doctor cùng dùng để từ chối tên cũ |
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
- **Peer review đọc đầu vào riêng:** code đọc PR (`diff.patch`, `pr-comments.md`); design đọc trang Confluence qua DocSource (`context/design-page.md`); cả hai kèm `implement-task.md`, dựng từ What/Why/Analyze của sub-task Analyze trong `issues` và `related` của sprint payload (không hiện thành thẻ). Thiếu Analyze thì cảnh báo, không chặn run ([13 mục 5](13-peer-review.md)). Khi adapter có `getIssueContext`, `context/` của thẻ review còn chứa cây task implement liên kết (mô tả, comment, sub-task, trang Confluence, tìm trong `issues` và `related` của sprint) dưới các mục `## Related …`, và `index.json` của cache ghi `implementKey` lúc lấy để prompt peer chỉ thêm câu trỏ vào các mục Related khi đúng task implement liên kết; `implement-task.md` vẫn là tóm tắt Analyze. Run log cảnh báo `# context:` khi thiếu cache (với `context-files`) hoặc cache cũ hơn 24 giờ ([09 mục 2.8](09-context-and-versioning.md)).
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

| `TRACKER` | Đọc sprint | Log giờ / chuyển trạng thái | Ngữ cảnh task (`agentAccess`) |
|---|---|---|---|
| `mock` | `mock/sprint.json` (có `related`) | trong bộ nhớ | `context-files` (giả lập) |
| `rest` | Jira Cloud REST, token cá nhân; thêm `related` (task implement + sub-task) cho review | ghi ngay | `context-files` |
| `script` | lệnh `JIRA_SCRIPT_SPRINT` (task cha "Review…" kèm `links`, thêm `related`) | ghi ngay qua lệnh | `context-files` khi có `JIRA_SCRIPT_CONTEXT`, ngược lại `none` |
| `agent` (skill) | agent headless chạy skill Jira (browser) và ghi `TRACKER_AGENT_FILE` (kèm `links` task cha và `related`) | xếp vào outbox, gửi ở lần đồng bộ sau | `none` |
| `agent` + `TRACKER_AGENT_TOOLS=mcp:<server>` | như `agent`, nhưng agent đi qua MCP server đó | như `agent` | `tools` (grant MCP chỉ đọc) |

`TRACKER_AGENT_HARNESS` là bắt buộc khi `TRACKER=agent`; không còn rơi về `RUNNER_HARNESS`.

```mermaid
flowchart LR
  B["↻ Tải lại sprint"] --> AG["jira/agent.ts sync()"]
  AG -->|"AgentCli.command({purpose: tracker-sync})"| CLI["Agent CLI headless"]
  CLI -->|"skill / MCP"| JIRA[Jira]
  CLI -->|ghi| F[("TRACKER_AGENT_FILE")]
  F --> AG --> MON["monitor.ts"]
  OB[("outbox: worklog, transition")] --> CLI
```

## 5. Các contract

### 5.1 `IssueTracker` — `server/src/ports/issue-tracker.ts`

```ts
interface IssueTracker {
  readonly kind: 'rest' | 'script' | 'agent' | 'mock';
  readonly capabilities: { write: 'direct' | 'queued'; issueContext: boolean; sync: boolean };
  getSprint(): Promise<{ sprint: Sprint | null; issues: RawIssue[] }>;
  logWork(key: string, w: WorklogInput): Promise<void>;
  transition(key: string, to: 'indeterminate' | 'done'): Promise<void>;
  getIssueContext?(key: string): Promise<{ description: string | null; comments: Comment[] }>;
  sync?(): boolean;
  syncState?(): { syncing: boolean; lastSync: string | null; syncError: string | null; pending: number };
  pendingTransitions?(): Map<string | undefined, string | undefined>;
  agentAccess(): AgentTrackerAccess; // context-files | tools | none
}
```

- Adapter: `jira/{rest,script,agent,mock}.ts`; `jira/index.ts` vẫn là factory `adapterFromConfig(cfg)`, composition root gọi nó. Object adapter hiện trả `JiraAdapter` (`name` thay `kind`, `sync(): boolean`); port `IssueTracker` chưa được gắn đầy đủ — xem mục 7.
- `getIssueContext` chỉ trả phần Jira (description, comment); trang link do `DocSource` lấy (mục 4.4 và docs/11 mục 4.2).
- `agentAccess()` quyết định grant và câu prompt của runner: `context-files` = đọc `context/`; `tools` = grant MCP chỉ đọc; `none` = không có tool tracker.
- `RawIssue` (trong `board/board.ts`) là hình dạng trung tính: `key, summary, subtask, statusCategory, parentKey, url, description, oe, remaining, logged, loggedTotal, due, start, myWorklogs`. Thời gian tính bằng giây, ngày dạng `YYYY-MM-DD`. `myWorklogs` là worklog của chính người dùng từ thứ Hai tuần này (`{ started, minutes, comment? }[]`, không bắt buộc): Jira là nguồn sự thật cho giờ đã log.
- Contract dạng lệnh cho `script`: [08](08-jira-scripts.md).

### 5.2 `AgentCli` — `server/src/ports/agent-cli.ts`

| Trường | Ý nghĩa |
|---|---|
| `name` | Tên dùng trong `RUNNER_HARNESS`, `TRACKER_AGENT_HARNESS`, ⚙ Agents |
| `capabilities` | `{ enforcesGrants, mcp: 'by-name' \| 'own-config' \| 'none', sessions, readsOutsideCwd }` |
| `command(req, platform)` | `AgentRunRequest` trung tính → `SpawnSpec` hoặc `{ unsupported }` |
| `parse` | Đọc output: session id, phiên mất, hết quota, token, dòng log |
| `hook?` | Sự kiện hook của harness; phần cài đặt nằm ở `lib/harnesses/<tên>.js` |

`AgentRunRequest` mang `grants` trung tính (`shell` / `mcp` / `skill-dir`), `nativeTools`, `purpose: 'skill' | 'tracker-sync'`; prompt luôn đi qua stdin. Adapter harness là `lib/harnesses/<tên>.js` (JS thuần, hook dùng chung); `services/agent-cli/index.ts` gói chúng thành registry và là file duy nhất import `lib/harnesses/`.

| Harness | `scoped` | Phiên | Hook |
|---|---|---|---|
| claude | ✅ | UUID do runner cấp | ✅ đã kiểm chứng |
| gemini | ✅ (chưa kiểm chứng) | không | chưa kiểm chứng |
| codex | ❌ | không | chưa kiểm chứng |
| opencode | ❌ | id do harness cấp | plugin |

Chi tiết và checklist thêm harness: [07](07-harness-adapters.md).

### 5.3 Các port còn lại

| Port | Adapter | File | Ghi chú |
|---|---|---|---|
| `DocSource` | `confluence-rest`, `script`, `none` | `services/doc-source/` | `canRead(url)` + `getPage(url)`; `CONFLUENCE_*` mặc định lấy theo `JIRA_*` chỉ trong `config.ts` |
| `Vcs` | `git-cli` | `services/vcs/git-cli.ts` | Mọi lệnh git: worktree, diff, nhánh PR, `history` của `.agent-work/KEY` |
| `CodeHost` | `gh`, `none` | `services/code-host/` | Chỉ đọc PR / diff; board không push, không mở PR |
| `Editor` | `vscode`, `nvim`, `command` | `services/editor/` | `open()` trả `SpawnSpec` + env đã lọc |

Chỉ `services/index.ts` được import adapter. Composition root đọc `Config`, tạo 6 adapter và tiêm vào `createMonitor`; lõi chỉ import `ports/*.ts`. Test kiến trúc ở mục 7 chặn import sai.

### 5.4 Skill → board: `status.jsonl`

Mỗi SKILL.md có mục `## Report status (Work Monitor)`. Skill ghi thêm một dòng vào `.agent-work/<KEY>/status.jsonl` (bước hiện tại, trạng thái `done` / `blocked` / `failed` / `waiting-others`, bước tiếp theo, findings). Khi lượt chạy kết thúc, runner đọc dòng này và đưa vào sự kiện `run-end`. Board và form sửa skill dựa vào tên các mục này, nên không được đổi tên mục.

`status.jsonl` chỉ có trạng thái cuối. Trong lúc chạy, agent ghi tiến độ vào `.agent-work/<KEY>/progress.jsonl`: mỗi bước đánh số của mode một dòng `{"step":<n>,"of":<tổng số bước>,"label":"<việc đang làm>"}`. Runner đọc file này để hiện các bước đã tới trên board, và xoá nó lúc bắt đầu mỗi lượt chạy; đây là file tạm của một lượt, không được version. Tiến độ không ghi vào `status.jsonl`: một lượt chạy chết giữa đường sẽ để lại dòng tiến độ thành "status" cuối.

### 5.5 HTTP API — `server/src/routes/`

| Nhóm | Route |
|---|---|
| state | `GET /api/state`, `GET /api/stream` (SSE) |
| runs | `POST /api/run`, `POST /api/cancel`, `GET /api/log`, `GET /api/diff`, `POST /api/open-editor` |
| docs | `GET /api/doc`, `GET /api/doc/versions`, `GET /api/doc/diff`, `GET /api/doc/decisions`, `POST /api/doc/decision` (câu hỏi mở của doc, docs/14 §7 B) |
| tour | `GET /api/review/tour`, `POST /api/review/tour` (PR tour của review code, docs/13 §5.4 A; sổ phủ `cover` và `coverage` trong tour-state.json, docs/13 §5.4 C) |
| jira | `POST /api/refresh`, `POST /api/move`, `POST /api/wait`, `POST /api/transition`, `POST /api/worklog`, `GET /api/worklog-draft`, `GET /api/worklog-day` |
| agents | `GET/POST /api/agents`, `GET/POST /api/skill` |
| review (PR) | `GET /api/review/comments` (comment đề xuất), `POST /api/review/wrong` (đánh dấu "Sai"), `POST /api/review/submit` (gửi một review; `dryRun` chỉ trả bản xem trước), `POST /api/review/reveal` (mở kết quả AI hoặc bỏ qua review mù, so với comment trên PR; docs/13 §5.4 B) |
| verify | `POST /api/review/verify` (chạy `RUNNER_VERIFY_CMD` trong worktree review, ghi `verify.json`; 409 khi đang chạy, 404 khi chưa có worktree; docs/13 §5.4 C) |
| khác | `POST /api/context/refresh`, `POST /api/days-off`, `GET /api/report`, `GET /api/pr-branches` |

Body của mọi POST được kiểm tra bằng schema zod trong `shared/src/api.ts`. POST cần header `x-wm-token` và Origin của board.

### 5.6 Sự kiện — `~/.work-monitor/events.jsonl`

| `source` | `event` |
|---|---|
| hook (`<harness>-hook`, `opencode-plugin`) | `prompt`, `waiting` (`permission`), `stop` |
| `runner` | `run-start`, `run-end` (status, usage, lỗi, quota, `steps`, `failReason` / `failHint`) |
| `board` | `move`, `wait`, `days-off`, `worklog`, `transition`, `blind-review` (`skipped`: có bỏ qua review mù không) |

Mỗi dòng có `ts`, `task`, `cwd`. Định dạng: [04 mục 5](04-monitor.md#5-kiến-trúc).

## 6. Dữ liệu được lưu ở đâu

| Nơi | Nội dung | Ai ghi |
|---|---|---|
| `monitor/.env` (hoặc `profiles/*.env`) | Cấu hình Jira, runner (có token, không commit) | bạn |
| `~/.work-monitor/events.jsonl` | Log sự kiện | hook, runner, board |
| `~/.work-monitor/agents.json` | Harness, model, bật/tắt theo skill | ⚙ Agents |
| `~/.work-monitor/harnesses.json` | Khai báo quyền của harness `scoped: false` | bạn / setup agent (AGENT-SETUP bước 5b) |
| `~/.work-monitor/context/<KEY>/` | Ngữ cảnh task dạng markdown + `index.json` | context queue |
| `TRACKER_AGENT_FILE` (mặc định `~/.work-monitor/sprint.json`) + outbox | Sprint và việc chờ gửi của `TRACKER=agent` | agent đồng bộ |
| `<repo>-worktrees/<KEY>/` | Worktree của task, nhánh `feature/<KEY>-<slug>` | runner |
| `…/.agent-work/<KEY>/` | Doc của agent, `status.jsonl`, `progress.jsonl`, `runs/*.log`, `sessions.json`, `diff.patch`, `verify.json` (kết quả 🟢 verify của review, docs/13 §5.4 C), `context/`, repo git lịch sử, `decisions.json` (câu trả lời của người dùng); review PR: `blind.json` (đã mở chưa, có bỏ qua không), `compare.json` (so với comment trên PR) | runner, agent, board |
| `…/.agent-work/<KEY>/` (review PR) | `pr-comments.md`, `implement-task.md`, `previous-findings.md`, `reviewed-head` (SHA đã review), `suggested-comments.json`, `wrong-findings.json` ("Sai"), `submitted-review.json`, `tour.json`, `tour-state.json`, `context/design-page.md` (review design) | runner (ghi), reviewer (đọc / ghi `suggested-comments.json`, `tour.json`), board (đọc) |
| `.agents/skills/*/SKILL.md` | 6 skill (nguồn duy nhất) | bạn / ✎ Sửa skill |

## 7. Ranh giới adapter: đã tách gì, còn gì mở

S0–S7 đã tách hai trục Jira / harness. Những chỗ từng giả định Atlassian MCP bất kể tracker là gì nay đã sửa:

| Việc | Kết quả |
|---|---|
| Quyền và prompt của runner | `tracker.agentAccess()` trả `context-files` / `tools` / `none`; runner cấp đúng grant và chỉ nhắc tracker khi có đường đọc. `allow.docs` đã bỏ |
| Tool MCP | Tên `mcp__atlassian__*` chỉ còn trong `lib/harnesses/claude.js`; grant là `{ kind: 'mcp', server, access }` |
| Skill | Không còn gọi đích danh tool MCP; viết "dùng tool tracker được cấp, nếu có" |
| Confluence | `DocSource` tách khỏi `jira-rest`; lõi ghép `getIssueContext` + `getPage` |
| Đồng bộ Jira | `jira-agent` nhận `AgentCli` qua tham số, không import `runner/`; `TRACKER_AGENT_HARNESS` bắt buộc |
| git / GitHub / editor | Một adapter mỗi dịch vụ (`Vcs`, `CodeHost`, `Editor`), lõi không spawn trực tiếp |
| Cấu hình | Tên biến theo dịch vụ; tên cũ bị `loadConfig` và `doctor` từ chối qua `lib/config-renames.js` |

Còn mở:

- **`jira/` chưa chuyển vào `services/issue-tracker/`.** Test kiến trúc còn một ngoại lệ `KNOWN` cho `jira/rest.ts` (`/rest/api`). Chuyển thư mục là việc riêng, chưa làm.
- **Port `IssueTracker` chưa được adapter hiện thực đầy đủ:** object trả `name` thay `kind`, thiếu `capabilities`, `sync()` trả `boolean` thay `SyncHandle`; lõi đang dùng type `JiraAdapter`. Hành vi đúng, nhưng chưa đúng contract port.
- **Grant MCP chỉ claude dịch được.** Gemini trả `{ unsupported }`; codex / opencode nhận grant rồi bỏ qua vì config của harness quyết định (docs/07 mục 6).
- **Cờ và JSON của `gh`, cách mở nvim trong terminal trên Windows chưa kiểm chứng** (S5, S6).
- **Jira công ty qua `agent` + skill thật chưa chạy trên máy thật**; chỉ có MCP / mock / REST đã kiểm.

## 8. Cấu hình và triển khai

- **Profile:** `npm run start:home` / `start:company` nạp `monitor/profiles/<tên>.env`. Ở nhà: `TRACKER=agent` + `TRACKER_AGENT_TOOLS=mcp:atlassian` + claude. Ở công ty: `TRACKER=agent` (skill) + claude; `TRACKER_AGENT_HARNESS` luôn khai báo riêng, không lấy theo `RUNNER_HARNESS`.
- **Máy mới:** làm theo [AGENT-SETUP](../monitor/AGENT-SETUP.md) (agent tự làm) hoặc [06](06-setup.md) (làm tay). `npm run doctor` kiểm tra Node, Jira, runner, harness và hook.
- **Kiểm thử:** `npm test` (node:test cho server và lib, vitest cho web và shared), `npm run e2e` (Playwright), `npm run demo` (board demo ở cổng 4318 với dữ liệu giả).
