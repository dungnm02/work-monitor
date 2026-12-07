# Dịch vụ ngoài: contract và ranh giới (thiết kế lại)

Trạng thái: **đã triển khai xong S0–S7** (2026-12-06). Thiết kế viết ngày 2026-12-06, dựa trên code ở commit `3856980`; hiện trạng sau khi làm: [10 mục 7](10-architecture.md#7-ranh-giới-adapter-đã-tách-gì-còn-gì-mở).

## 1. Mục tiêu

Mỗi dịch vụ ngoài có **một contract rõ ràng** và **một chỗ duy nhất** nói chuyện với nó. Các dịch vụ:

- Jira (issue tracker)
- Confluence (nguồn tài liệu)
- Agent CLI
- git
- GitHub (qua `gh`)
- Editor (VS Code, nvim)

Đổi một adapter không được bắt sửa adapter khác hay sửa phần lõi.

**Tiêu chí xong:**

1. Không adapter nào import adapter khác. Không adapter nào biết tên tool, lệnh hay biến môi trường của dịch vụ khác.
2. Phần lõi (board, runner, context, docs) chỉ import **port** (interface), không import adapter.
3. Chỉ một nơi ghép adapter vào port: **composition root** (`server/src/services/index.ts`), đọc từ `Config`.
4. Mỗi adapter **tự khai báo khả năng** (`capabilities`). Lõi đọc khai báo đó thay vì đoán. Thiếu khả năng thì báo rõ, không lặng lẽ rơi sang đường khác.
5. Có test kiến trúc chặn import sai (mục 7).

**Không làm:**

- Không thêm dịch vụ mới ngoài danh sách trên.
- Không đổi giao diện người dùng, ngoài các thông báo "không hỗ trợ".
- Không đổi định dạng `events.jsonl`, `status.jsonl` hay contract script ở [08](08-jira-scripts.md).

## 2. Nguyên tắc: port và adapter

```mermaid
flowchart TB
  subgraph Core["Lõi — server/src/{board,runner,context,docs,routes}"]
    direction LR
    RUN[runner] --- MON[monitor] --- CTX[context]
  end
  subgraph Ports["Port — server/src/ports/*.ts (chỉ type)"]
    P1[IssueTracker]
    P2[DocSource]
    P3[AgentCli]
    P4[Vcs]
    P5[CodeHost]
    P6[Editor]
  end
  subgraph Adapters["Adapter — server/src/services/<port>/<kiểu>.ts"]
    A1["jira-rest · jira-script<br/>jira-agent · mock"]
    A2["confluence-rest · script · none"]
    A3["lib/harnesses/*<br/>claude · gemini · codex · opencode"]
    A4["git-cli"]
    A5["gh · none"]
    A6["vscode · nvim · command"]
  end
  ROOT["Composition root<br/>services/index.ts"]
  Core --> Ports
  Adapters -->|implements| Ports
  ROOT --> Adapters
  ROOT -->|"tiêm vào"| Core
```

**Luật phụ thuộc:**

| Được import | Không được import |
|---|---|
| Lõi → `ports/`, `shared/`, `board/` | Lõi → `services/<bất kỳ adapter>` |
| Adapter → port của chính nó, `services/process.ts` (spawn, timeout, kill cây process) | Adapter → adapter khác, `runner/`, `jira/`, `routes/` |
| Adapter cần dịch vụ khác → **nhận port qua tham số** (ví dụ `jira-agent` nhận một `AgentCli`) | Adapter tự `require` adapter khác |
| `services/index.ts` → mọi adapter | — |

Hook (`hooks/*`, `lib/*`) vẫn là JS thuần, không dependency. Phần hook của Agent CLI và đọc nhánh git (đọc thẳng file `.git/HEAD`, không spawn) vẫn nằm ở `lib/`. Port tương ứng khai báo bằng JSDoc trong `lib/`, và phía server import type từ đó.

## 3. Bản đồ dịch vụ

| Dịch vụ ngoài | Port | Adapter | Chọn bằng |
|---|---|---|---|
| Jira | `IssueTracker` | `jira-rest`, `jira-script`, `jira-agent`, `mock` | `TRACKER=rest\|script\|agent\|mock` (thay `JIRA_ADAPTER`) |
| Confluence | `DocSource` | `confluence-rest`, `doc-script`, `none` | `DOCS=confluence-rest\|script\|none` |
| Agent CLI | `AgentCli` | `claude`, `gemini`, `codex`, `opencode` | `RUNNER_HARNESS`, ⚙ Agents (theo skill), `TRACKER_AGENT_HARNESS` |
| git | `Vcs` | `git-cli` | — (chỉ một) |
| GitHub | `CodeHost` | `gh`, `none` | `CODE_HOST=gh\|none` |
| Editor | `Editor` | `vscode`, `nvim`, `command` | `EDITOR_KIND=vscode\|nvim\|command`, `EDITOR_COMMAND`, `EDITOR_TERMINAL` |

`JIRA_ADAPTER=mcp` không còn là một kiểu Jira adapter. Nó trở thành `TRACKER=agent` cộng với `TRACKER_AGENT_TOOLS=mcp:atlassian` (mục 4.3). MCP là **công cụ của agent**, không phải một loại Jira.

## 4. Contract từng port

Các kiểu dưới đây là TypeScript trong `server/src/ports/`. Hàm nào có thể lỗi thì ném `ServiceError { service, code, message }`, với `code` thuộc `'auth' | 'not-found' | 'unsupported' | 'timeout' | 'bad-output' | 'failed'`. Route đổi lỗi đó thành thông báo tiếng Việt, nên không còn chuỗi lỗi riêng của từng dịch vụ rò lên UI.

### 4.1 `IssueTracker` (Jira)

```ts
interface IssueTracker {
  readonly kind: 'rest' | 'script' | 'agent' | 'mock';
  readonly capabilities: {
    write: 'direct' | 'queued';      // queued = gửi ở lần đồng bộ sau (agent)
    issueContext: boolean;           // getIssueContext có dùng được không
    sync: boolean;                   // có nút ↻ đồng bộ (agent)
  };
  getSprint(): Promise<{ sprint: Sprint | null; issues: RawIssue[] }>;
  logWork(key: string, w: WorklogInput): Promise<void>;
  transition(key: string, to: 'indeterminate' | 'done'): Promise<void>;
  getIssueContext?(key: string): Promise<{ description: string | null; comments: Comment[] }>;
  sync?(): SyncHandle;               // chỉ khi capabilities.sync
  // Agent truy cập tracker bằng cách nào: runner dùng để viết prompt và xin quyền. Xem 4.3.
  agentAccess(): AgentTrackerAccess;
}

type AgentTrackerAccess =
  | { via: 'context-files' }                                  // đã có trong .agent-work/KEY/context/
  | { via: 'tools'; tools: ToolGrant[]; site: string | null } // agent tự gọi, ví dụ MCP
  | { via: 'none' };                                          // agent không đọc được tracker
```

- `getIssueContext` chỉ trả **phần Jira**: description và comment. Lõi tự tìm mọi link http(s) trong đó; trang Confluence do `DocSource` lấy.
- `RawIssue` giữ nguyên hình dạng như hiện tại.

### 4.2 `DocSource` (Confluence)

```ts
interface DocSource {
  readonly kind: 'confluence-rest' | 'script' | 'none';
  canRead(url: string): boolean;     // ví dụ: cùng origin và có /wiki/
  getPage(url: string): Promise<{ title: string | null; markdown: string }>;
}
```

- **Review design (docs/13 §5.2):** runner gọi `getPage(url)` với link trong mục Design của sub-task review, rồi ghi `context/design-page.md` cho reviewer. Không mở code.
- **Ghép ngữ cảnh** thuộc lõi (`context/`):
  1. `tracker.getIssueContext(key)` lấy description và comment.
  2. Lõi tìm mọi link http(s) trong đó; với mỗi link mà `docs.canRead(url)`, gọi `docs.getPage(url)`.
  3. Lưu kết quả như hiện nay.
- `confluence-rest` có **cấu hình riêng** (`CONFLUENCE_BASE_URL`, `CONFLUENCE_EMAIL`, `CONFLUENCE_TOKEN`). Mặc định lấy theo `JIRA_*`, nhưng việc lấy mặc định này **chỉ nằm ở `config.ts`**. Adapter không đọc `JIRA_*`.
- `script`: lệnh `DOCS_SCRIPT_PAGE`, stdin `{ url }`, stdout `{ title, markdown }`. Viết thêm vào [08](08-jira-scripts.md). `JIRA_SCRIPT_CONTEXT` chỉ trả phần issue; script còn trả `pages` thì `jira-script` báo lỗi và chỉ sang `DOCS_SCRIPT_PAGE`.

### 4.3 `AgentCli` (agent CLI)

Giữ phần lớn contract ở [07](07-harness-adapters.md) và đổi ba chỗ:

**(a) Bỏ hẳn `allow.docs` và `tools` dạng tên riêng của harness.** Thay bằng `grants` trung tính:

```ts
type ToolGrant =
  | { kind: 'shell'; command: 'verify' | 'git-read' | 'dev' }
  | { kind: 'mcp'; server: string; access: 'read' | 'write' }   // server: tên MCP server do người dùng cấu hình, ví dụ 'atlassian'
  | { kind: 'skill-dir'; path: string };

interface AgentRunRequest {
  prompt: string;                    // đi qua stdin, không bao giờ vào args
  model: string | null;
  profile: string | null;            // OpenCode --agent
  session: { id: string; resume: boolean } | null;
  grants: ToolGrant[];
  cwd: { path: string; isRepo: boolean };
  purpose: 'skill' | 'tracker-sync'; // tracker-sync: không có danh sách chặn mặc định của skill
  options?: { opencodeAuto?: boolean }; // OpenCode --auto, cấu hình của board
}
```

**(b) Adapter khai báo nó dịch được những gì:**

```ts
interface AgentCli {
  readonly name: string;
  readonly capabilities: {
    enforcesGrants: boolean;          // = scoped hiện nay
    mcp: 'by-name' | 'own-config' | 'none';
    sessions: 'runner-id' | 'harness-id' | 'none';
    readsOutsideCwd: boolean;         // false = inlineSkill
  };
  command(req: AgentRunRequest, platform: NodeJS.Platform): SpawnSpec | { unsupported: string };
  parse: { sessionId?; sessionNotFound?; usageLimit?; usage?; logLine? }; // như hiện nay
  hook?: HarnessHook;                 // phần hook, nằm ở lib/
}
```

- **claude:** `mcp` = `by-name`, đổi `{ kind: 'mcp', server: 'atlassian', access: 'read' }` thành `mcp__atlassian__*` với danh sách tool đọc. Danh sách tool đọc và ghi theo từng server nằm trong adapter claude, vì đây là cú pháp riêng của Claude. Lõi và `jira-agent` không còn biết chuỗi `mcp__atlassian__…`.
- **opencode, codex:** `own-config`. Grant không áp được qua dòng lệnh, và board cảnh báo như hiện nay.
- **gemini:** `none`, cho tới khi kiểm chứng được tên tool. Nếu lõi xin một grant mà adapter không đáp ứng được, `command()` trả `{ unsupported }`, và runner báo "harness X không dùng được MCP atlassian" thay vì chạy mà thiếu quyền.

**(c) Jira không còn chọn harness hộ runner.** Lượt đồng bộ Jira dùng `TRACKER_AGENT_HARNESS` (bắt buộc khi `TRACKER=agent`). Không còn cảnh rơi về `RUNNER_HARNESS`.

**Runner dùng `agentAccess()` như sau:**

| `tracker.agentAccess()` | Grant cho bước tài liệu | Dòng trong prompt |
|---|---|---|
| `context-files` | không có | "Ngữ cảnh ở `.agent-work/KEY/context/`. Không có tool tracker." |
| `tools` (ví dụ MCP atlassian) | `{ kind: 'mcp', server, access: 'read' }` | "Thiếu gì trong `context/` thì dùng tool tracker được cấp; site: …" |
| `none` | không có | "Không có tool tracker. Thiếu gì thì ghi vào câu hỏi mở." |

Skill viết trung tính hơn: "dùng tool tracker được cấp trong lượt chạy, nếu có". Bỏ tên tool cụ thể như `listJiraIssueComments`.

### 4.4 `Vcs` (git)

```ts
interface Vcs {
  currentBranch(dir: string): string | null;
  branches(repo: string, pattern: string): string[];
  worktrees(repo: string): { dir: string; branch: string }[];
  // Lõi chọn nhánh (feature/KEY hoặc feature/KEY-slug) và đường dẫn gốc; adapter tạo hoặc dùng lại worktree.
  ensureWorktree(o: { repo: string; base: string; root: string; key: string; branch: string }): { dir: string; created: boolean };
  diff(dir: string, o: { base: string; exclude: string[] }): { stat: string; patch: string; untracked: string[] };
  diffAsync(dir: string, o: { base: string; exclude: string[]; timeoutMs?: number }): Promise<{ stat: string; patch: string; untracked: string[] }>;
  branchDiff(repo: string, base: string, branch: string, exclude: string[]): Promise<string>; // PR: fetch origin rồi diff
  remoteBranches(repo: string, opts?: { timeoutMs?: number }): Promise<string[]>;
  // copyLocalFiles() giữ ở lõi, ba hàm này chỉ để hỏi git.
  isTracked(dir: string, file: string): boolean;
  isIgnored(dir: string, file: string): boolean;
  excludeFile(dir: string): string; // đường dẫn tuyệt đối của info/exclude dùng chung mọi worktree
  history: {                                                   // repo git riêng của .agent-work/KEY
    ensure(dir: string): boolean | { recreated: true };
    commitAll(dir: string, message: string): string | null;
    head(dir: string): string | null;                          // null khi repo chưa có commit
    subjects(dir: string): string[];                           // subject các commit, mới nhất trước
    versions(dir: string, file: string, page?: { skip?: number; limit?: number }): Version[];
    show(dir: string, rev: string, file: string): Buffer | null;
    diff(dir: string, from: string, to: string, file: string): string | null;
    findCommit(dir: string, grep?: string | null): string | null;
    headOf(dir: string, file: string): string | null;
    archive(dir: string, dest: string): void;
  };
}
```

- Một adapter `git-cli` (`server/src/services/vcs/git-cli.ts`), gom các chỗ từng gọi `git` rải rác: `runner/git.ts`, `worktree.ts`, `history.ts`, `docs/doc-history.ts`, `agents/pr-branch.ts`.
- Phần lõi chỉ giữ helper thuần, không spawn git: `slugify`, kiểm tra `prBranch`, `diffExcludes`, `copyLocalFiles`, `copyContext`, và việc ghép chữ của diff (stat + patch + file chưa track). Adapter nhận danh sách `exclude` đã tính và tên nhánh đã chọn.
- `worktrees()` trả cặp `{dir, branch}`; lõi đổi sang `key → dir` bằng `taskKeyFromBranch`. Board vẫn thuần: `staleOf` nhận hàm `headOf` do `monitor.ts` truyền vào, không tự import git.
- Hook vẫn đọc `.git/HEAD` bằng `lib/hook-event.js`, không spawn git (để chạy nhanh). Port ghi rõ đây là ngoại lệ có chủ đích.
- Test kiến trúc không còn ngoại lệ `git-exec`: ngoài `services/vcs/` không file nào spawn `git`.

### 4.5 `CodeHost` (GitHub qua `gh`)

```ts
interface CodeHost {
  readonly kind: 'gh' | 'none';
  readonly capabilities: { pullRequests: boolean; review: boolean };
  available(): Promise<{ ok: true } | { ok: false; reason: string }>;  // gh có cài và đã đăng nhập không
  pullRequests(q: { reviewRequested?: true; author?: '@me'; head?: string }): Promise<PullRequest[]>;
  pullRequest(urlOrNumber: string | number): Promise<PullRequest>;
  pullRequestDiff(number: number): Promise<string>;
  pullRequestComments(number: number): Promise<PullRequestComment[]>;  // đọc, theo thứ tự cũ → mới
  submitReview(number: number, review: { event: 'COMMENT' | 'REQUEST_CHANGES'; body: string; comments: { path: string; line: number; body: string }[] }): Promise<{ url: string | null }>;  // ghi, một lần mỗi lần bấm
  viewer(): Promise<string>;  // login của người đang đăng nhập gh (review mù, docs/13 §5.4 B); none: unsupported
}
interface PullRequest { number: number; title: string; head: string; base: string; url: string; author: string; draft: boolean }
```

- **`gh`:**
  - `gh pr list --json number,title,headRefName,baseRefName,url,author,isDraft [--search review-requested:@me]`
  - `gh pr view <url> --json …` cho `pullRequest()`; `gh pr diff <n>` cho `pullRequestDiff()`.
  - `pullRequestComments()` đọc comment theo dòng, review và comment chung của PR.
  - `submitReview()` gọi `gh api repos/{owner}/{repo}/pulls/{n}/reviews --method POST --input -` (JSON trên stdin). Chỉ **Comment** hoặc **Request changes**, không bao giờ Approve. Chạy khi người dùng bấm "Gửi lên PR" và xác nhận.
  - `gh auth status` cho `available()`; `gh api user --jq .login` cho `viewer()`. Đã kiểm chứng 2026-12-07 với gh 2.96.0 trên GitHub thật (PR nháp probe, đã đóng); riêng chữ báo lỗi khi chưa đăng nhập vẫn **chưa kiểm chứng**.
  - Cờ và tên trường JSON của `gh pr list`, `gh pr view <url>`, `gh pr diff`, `gh repo view`, các endpoint `pulls/{n}/comments`, `pulls/{n}/reviews`, `issues/{n}/comments` và `submitReview()` đã kiểm chứng 2026-12-07 với gh 2.96.0 (PR nháp probe, đã đóng). **Chưa kiểm chứng:** `gh pr view <số PR>` (chỉ thử URL đầy đủ) và comment chung của issue (endpoint trả về mảng rỗng, chưa có mẫu có nội dung).
- **`none`:** `pullRequests` dựa trên `vcs.remoteBranches()`, như gợi ý nhánh PR hiện nay, với `capabilities.pullRequests = false`.
- Dùng cho: gợi ý nhánh khi review peer, diff của PR. Về sau có thể dùng cho thẻ review lấy từ PR GitHub (đang ở mục "Chưa có" trong README). Phần đó không thuộc lần thiết kế này.
- Board không push và không mở PR. Ghi duy nhất lên GitHub là `submitReview`: một review mỗi lần người dùng bấm xác nhận, không bao giờ Approve. Bản `none` trả `unsupported`.

### 4.6 `Editor`

```ts
interface Editor {
  readonly kind: 'vscode' | 'nvim' | 'command';
  // platform chỉ để test dựng lệnh cho cả win32 và linux; lõi gọi không truyền.
  open(target: { dir: string; file?: string; line?: number }, platform?: NodeJS.Platform): {
    spec: SpawnSpec;        // cmd, args, verbatim
    env: NodeJS.ProcessEnv; // env đã lọc cho editor
  };
}
```

| Kiểu | Mở thư mục | Mở file:dòng | Ghi chú |
|---|---|---|---|
| `vscode` | `code --new-window <dir>` | `code --goto <file>:<line>` | Lọc env `GIT_*`, `VSCODE_*` như `editorEnv` hiện nay |
| `nvim` | `<EDITOR_TERMINAL> nvim <dir>` | `<EDITOR_TERMINAL> nvim +<line> <file>` | nvim cần một terminal. Mặc định Windows `wt.exe -d <dir>`, macOS/Linux bắt buộc khai báo. **Chưa kiểm chứng** |
| `command` | `EDITOR_COMMAND` + `<dir>` | không hỗ trợ (`unsupported`) | Tương đương `RUNNER_EDITOR` cũ; nay chọn bằng `EDITOR_KIND=command` |

Đường dẫn chỉ là một argument, luôn kiểm tra trước khi đưa vào `cmd.exe`, như hiện nay. `open()` trả về cả env để lõi spawn process detached với env đó, không dùng env của board.

## 5. Cấu hình

Mỗi dịch vụ một nhóm biến riêng. Mọi giá trị mặc định lấy chéo nhóm (ví dụ `CONFLUENCE_*` lấy theo `JIRA_*`) **chỉ được viết ở `config.ts`** và liệt kê ở đây:

| Nhóm | Biến | Mặc định chéo |
|---|---|---|
| Tracker | `TRACKER`, `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_TOKEN`, `JIRA_BOARD_ID`, `JIRA_START_FIELD`, `JIRA_DONE_STATUSES`, `JIRA_PROGRESS_STATUSES`, `JIRA_SCRIPT_*`, `TRACKER_AGENT_HARNESS`, `TRACKER_AGENT_FILE`, `TRACKER_AGENT_SKILL[_DIR]`, `TRACKER_AGENT_TOOLS`, `TRACKER_AGENT_NATIVE_TOOLS` | `TRACKER` mặc định `mock`; `TRACKER_AGENT_HARNESS` **bắt buộc** khi `TRACKER=agent`; `JIRA_DONE_STATUSES` mặc định `Done`, `JIRA_PROGRESS_STATUSES` mặc định `In Progress` |
| Docs | `DOCS`, `CONFLUENCE_BASE_URL`, `CONFLUENCE_EMAIL`, `CONFLUENCE_TOKEN`, `DOCS_SCRIPT_PAGE` | `DOCS` ← `confluence-rest` khi `TRACKER=rest`; `script` khi có `DOCS_SCRIPT_PAGE`; ngược lại `none`; `CONFLUENCE_*` ← `JIRA_*` |
| Agent | `RUNNER_HARNESS`, `RUNNER_REVIEW_HARNESS`, `agents.json`, `harnesses.json` | không có |
| Code host | `CODE_HOST` | `none` |
| Editor | `EDITOR_KIND`, `EDITOR_COMMAND`, `EDITOR_TERMINAL` | `EDITOR_KIND` mặc định `vscode` |

`TRACKER_AGENT_TOOLS=mcp:<tên server>` chọn đường MCP; không có thì lượt đồng bộ chạy skill. `JIRA_ADAPTER=mcp` cũ được thay bằng `TRACKER=agent` + `TRACKER_AGENT_TOOLS=mcp:atlassian`.

**Biến cũ bị từ chối.** Bảng đổi tên nằm ở `monitor/lib/config-renames.js`; `loadConfig` ném một lỗi liệt kê mọi biến cũ đang được đặt kèm tên mới, `main` in ra rồi thoát 1, `doctor` báo cùng nội dung ở mục `Cấu hình` (mức ❌). Không có đường lùi: `JIRA_ADAPTER`, `JIRA_SYNC_HARNESS`, `JIRA_SYNC_SKILL`, `JIRA_SYNC_SKILL_DIR`, `JIRA_SYNC_TOOLS`, `JIRA_MCP_SERVER`, `RUNNER_EDITOR`, `JIRA_SPRINT_FILE` phải được đổi tên trong `monitor/.env` và `monitor/profiles/*.env`.

## 6. Hai luồng sau khi tách

**Lấy ngữ cảnh task:**

```mermaid
sequenceDiagram
  participant C as context/ (lõi)
  participant T as IssueTracker
  participant D as DocSource
  C->>T: getIssueContext(KEY)
  T-->>C: description, comments
  C->>C: tìm link http(s), lọc theo D.canRead
  loop mỗi link mà D.canRead
    C->>D: getPage(url)
    D-->>C: title, markdown | ServiceError
  end
  C->>C: ghi ~/.work-monitor/context/KEY/
```

**Đồng bộ Jira bằng agent (thay cho `agent` và `mcp` hiện nay):**

```mermaid
sequenceDiagram
  participant UI as ↻ Tải lại
  participant T as jira-agent (IssueTracker)
  participant A as AgentCli (tiêm từ root)
  participant CLI as Agent CLI
  UI->>T: sync()
  T->>A: command({purpose: tracker-sync, grants: [mcp atlassian write] hoặc [skill-dir], prompt})
  A-->>T: SpawnSpec | unsupported
  T->>CLI: spawn (qua services/process.ts)
  CLI-->>T: ghi sprint.json, done-file
```

`jira-agent` chỉ biết port `AgentCli`. Nó không biết harness nào đang chạy, cũng không biết tool MCP tên gì.

## 7. Chặn phụ thuộc bằng test

`monitor/server/test/architecture.test.ts` đọc mọi file `.ts` trong `server/src` và kiểm tra các dòng `import`:

- Trong `services/<port>/`, chỉ được import `ports/`, `services/process.ts`, `shared/` và module chuẩn của Node.
- Ngoài `services/index.ts`, không file nào trong lõi được import `services/*/`.
- Ngoài `services/agent-cli/`, không file nào được import `lib/harnesses/`.
- Ngoài adapter của chính dịch vụ, không file nào chứa chuỗi riêng của dịch vụ: `mcp__`, `/rest/api`, `/wiki/rest`, `gh `, `code `, `nvim`.

Test này được viết ở S0 và chạy trong `npm test`. Ngoại lệ còn lại nằm trong `KNOWN` (hiện chỉ `jira/rest.ts`); thêm một vi phạm mới là test fail.

## 8. Thứ tự làm

| Bước | Việc | Kết quả kiểm tra được | Trạng thái |
|---|---|---|---|
| S0 | `ports/*.ts`, `ServiceError`, `services/process.ts`, test kiến trúc (đánh dấu skip cho các vi phạm còn lại) | Test chạy, liệt kê vi phạm | ✅ |
| S1 | **Agent access** (sửa lỗi agent tự gọi MCP ở công ty): `agentAccess()` trên mọi tracker, `grants` thay `allow.docs`, `MCP_TOOLS` chuyển vào adapter claude, prompt và skill viết trung tính | Với `TRACKER=agent` / `script` không có context, prompt không còn nhắc MCP và claude không được cấp `mcp__atlassian__*` | ✅ |
| S2 | `DocSource` tách khỏi `jira-rest`; context ghép ở lõi | Test context cho `rest` và `mock`; trang do `DocSource` trả | ✅ |
| S3 | `jira-agent` nhận `AgentCli` qua tham số; bỏ import `runner/`; thêm `TRACKER_AGENT_HARNESS` | Test kiến trúc hết vi phạm của `jira/` | ✅ |
| S4 | `Vcs` gom mọi lệnh git | Không còn `execFile('git'` ngoài `services/vcs/` | ✅ |
| S5 | `Editor` (`vscode`, `nvim`, `command`) | Test dựng lệnh cho cả 3 kiểu, trên win32 và linux | ✅ |
| S6 | `CodeHost` (`gh`, `none`); gợi ý nhánh PR dùng `pullRequests` | Test với `gh` giả (fake bin, như `claude` giả trong e2e) | ✅ |
| S7 | Đổi tên biến cấu hình, doctor, cập nhật README, 05, 07, 08, 10 | `npm test`, `npm run e2e`, `npm run doctor` | ✅ |

Đã làm xong cả 7 bước (2026-12-06). Ngoại lệ còn lại của test kiến trúc (`jira/rest.ts`) được ghi ở mục 7 của [10](10-architecture.md).

## 9. Rủi ro và câu hỏi mở

- **Cờ và JSON của `gh`, và cách mở nvim trong terminal trên Windows chưa kiểm chứng.** Cần thử trên máy thật ở S5 và S6.
- **Đổi tên biến cấu hình đã làm dứt điểm ở S7** (theo quyết định: không có fallback). `profiles/*.env` và `.env.example` đã đổi; máy nào còn tên cũ thì `loadConfig` và `doctor` báo rõ tên mới, không tự chạy tiếp.
- **Tên MCP server do người dùng đặt** (`atlassian` là giả định). Nay lấy từ `TRACKER_AGENT_TOOLS=mcp:<tên>`, không viết cứng.
- **Câu hỏi:** thẻ review lấy từ PR GitHub (`reviewRequested`) có nên làm ngay sau S6 không? Thiết kế này mới chỉ chuẩn bị contract.
- **Đã quyết ở S2:** `JIRA_SCRIPT_CONTEXT` chỉ trả phần issue; trang Confluence do `DOCS_SCRIPT_PAGE` lấy. Không giữ đường cũ trả cả trang.
