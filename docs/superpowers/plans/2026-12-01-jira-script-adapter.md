# Jira Script Adapter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `JIRA_ADAPTER=script`: the board reads the sprint, logs work and transitions issues by running three client-written commands with a JSON stdin/stdout contract.

**Architecture:** New `monitor/lib/jira-script.js` exports `scriptAdapter`, returning the same `{ name, getSprint, logWork, transition }` interface as `restAdapter`. `adapterFromEnv` picks it when `JIRA_ADAPTER=script`. `server.js` is unchanged (the adapter follows the `rest` path: no `queued`, no `sync`).

**Tech Stack:** Node (no npm dependencies), `node:test`, `child_process.spawn`.

**Spec:** `docs/superpowers/specs/2026-12-01-jira-script-adapter-design.md`

## Global Constraints

- No npm dependencies.
- Env vars: `JIRA_SCRIPT_SPRINT`, `JIRA_SCRIPT_WORKLOG`, `JIRA_SCRIPT_TRANSITION`, `JIRA_SCRIPT_TIMEOUT_SECONDS` (default 60).
- Each command runs through the OS shell (`spawn(cmd, { shell: true })`), inherits `process.env`, gets exactly one JSON object on stdin, then stdin is closed.
- Success = exit 0. Failure message = last non-empty stderr line, truncated to 300 chars; if stderr is empty: `Script lỗi (exit N)`.
- Timeout message: `Script quá N giây, đã dừng` (N = configured seconds). Kill the child on timeout.
- Missing command for an operation: that call throws `Chưa cấu hình JIRA_SCRIPT_SPRINT` (or `_WORKLOG` / `_TRANSITION`). Building the adapter never throws for a missing var.
- Sprint stdout not JSON or no `issues` array: throw `Script sprint trả về sai định dạng`. Issues pass through `normaliseIssues` from `lib/agent-jira.js`. Return `{ sprint: data.sprint || null, issues }`.
- Writes are called once; no retry.
- User-facing messages in Vietnamese; code comments in English. Human docs in Vietnamese.
- Run `npm test` in `monitor/` after changes.

## Review Focus

- A script that writes a lot to stdout/stderr (beyond pipe buffer) must not hang: always consume both streams. Test: sprint fixture printing a 200 KB description succeeds.
- A script that exits before reading stdin must not crash the server (EPIPE): attach `child.stdin.on('error', () => {})`. Test: worklog command `node -e "process.exit(0)"` resolves.
- Command not found (shell exit 127 / 9009 on Windows) surfaces as a failure with the shell's stderr line, not success. Covered by the non-zero-exit path; test with a nonexistent command.
- `spawn` `error` and `close` can both fire: settle the promise once.
- Paths with spaces in the command: the shell handles quoting; quote fixture paths in tests (`node "${file}"`).

---

### Task 1: `scriptAdapter` and `adapterFromEnv` wiring

**Files:**
- Create: `monitor/lib/jira-script.js`
- Modify: `monitor/lib/jira.js` (`adapterFromEnv`)
- Test: `monitor/test/jira-script.test.js` (fixtures are written to `fs.mkdtempSync(os.tmpdir())` inside the test, not committed)

**Interfaces:**
- Produces: `scriptAdapter({ sprint, worklog, transition, timeoutMs = 60000 }) -> { name: 'script', getSprint(): Promise<{sprint, issues}>, logWork(key, { minutes, started, comment, remainingMinutes }): Promise<void>, transition(key, to): Promise<void> }`; `module.exports = { scriptAdapter }`.
- `logWork` stdin: `{ key, minutes, started, comment: comment || '', remainingMinutes: remainingMinutes ?? null }`. `transition` stdin: `{ key, to }`. `getSprint` stdin: `{}`.
- `adapterFromEnv`: `JIRA_ADAPTER=script` → `scriptAdapter({ sprint: env.JIRA_SCRIPT_SPRINT, worklog: env.JIRA_SCRIPT_WORKLOG, transition: env.JIRA_SCRIPT_TRANSITION, timeoutMs: Number(env.JIRA_SCRIPT_TIMEOUT_SECONDS || 60) * 1000 })`.

- [ ] **Step 1: Write failing tests** in `monitor/test/jira-script.test.js`. Helper `script(body)` writes a `.js` file in a temp dir and returns `node "<path>"`. Tests:
  - `getSprint: parses stdout, normalises issues` — script prints `{sprint:{name:'S1',start:null,end:null},issues:[{key:'A-1',oe:'x'},{summary:'no key'}]}`; expect `sprint.name === 'S1'`, `issues.length === 1`, `issues[0].oe === null`.
  - `getSprint: sends {} on stdin` — script echoes stdin into the sprint name; expect name `'{}'`.
  - `getSprint: null sprint` — prints `{"sprint":null,"issues":[]}` → `{ sprint: null, issues: [] }`.
  - `getSprint: bad stdout` — prints `hello` → rejects `/Script sprint trả về sai định dạng/`; prints `{"sprint":null}` → same.
  - `getSprint: large output` — 200 KB description → resolves.
  - `logWork: stdin shape` — script writes stdin to a temp file; after `logWork('A-1', { minutes: 90, started: '2026-12-01T09:00:00.000+0700', comment: undefined, remainingMinutes: undefined })` the file parses to `{ key:'A-1', minutes:90, started:'2026-12-01T09:00:00.000+0700', comment:'', remainingMinutes:null }`.
  - `transition: stdin shape` — same technique, `{ key:'A-2', to:'done' }`.
  - `non-zero exit: last stderr line is the error` — stderr `debug\nKhông có transition\n\n`, exit 3 → rejects with message exactly `Không có transition`.
  - `non-zero exit, empty stderr` — exit 4 → `Script lỗi (exit 4)`.
  - `stderr line truncated to 300 chars` — 500-char line → message length 300.
  - `command not found` — `worklog: 'definitely-not-a-command-xyz'` → rejects.
  - `exits without reading stdin` — `node -e "process.exit(0)"` → resolves.
  - `timeout` — `timeoutMs: 300`, script `setTimeout(()=>{}, 10000)` → rejects `/Script quá 0.3 giây, đã dừng/` (format N as `timeoutMs / 1000`).
  - `missing command` — `scriptAdapter({})` builds; `getSprint()` rejects `/Chưa cấu hình JIRA_SCRIPT_SPRINT/`; `logWork` → `_WORKLOG`; `transition` → `_TRANSITION`.
  - `adapterFromEnv picks script` — `adapterFromEnv({ JIRA_ADAPTER: 'script' }).name === 'script'`.

- [ ] **Step 2: Run** `cd monitor && node --test test/jira-script.test.js` — expect FAIL (module missing).

- [ ] **Step 3: Implement** `monitor/lib/jira-script.js` per Interfaces and Global Constraints. One internal `run(cmd, varName, input) -> Promise<string stdout>`; header comment links the spec and `docs/08-jira-scripts.md`. Add the `script` branch to `adapterFromEnv` in `lib/jira.js` (lazy `require('./jira-script')`, like the agent branch).

- [ ] **Step 4: Run** `cd monitor && npm test` — expect all PASS.

- [ ] **Step 5: Commit** `feat(monitor): add script jira adapter`

### Task 2: doctor hint and docs

**Files:**
- Modify: `monitor/doctor.js` (`jiraCheck` catch branch)
- Test: `monitor/test/doctor.test.js`
- Create: `docs/08-jira-scripts.md`
- Modify: `monitor/.env.example`, `monitor/README.md`, `monitor/AGENT-SETUP.md` (Jira mode table row ~line 29), `README.md` (structure block), `AGENTS.md` (`next: 09-...md`)

**Interfaces:**
- Consumes: `adapterFromEnv` from Task 1.

- [ ] **Step 1: Failing test** in `doctor.test.js`, matching the file's existing style: `script adapter whose sprint command fails -> Jira fail, fix names JIRA_SCRIPT_SPRINT` — env `{ JIRA_ADAPTER: 'script' }` (no command) → `level === 'fail'`, `fix` matches `/JIRA_SCRIPT_SPRINT/`.

- [ ] **Step 2: Run** `node --test test/doctor.test.js` — FAIL.

- [ ] **Step 3: Implement** in `jiraCheck` catch: `if (adapter.name === 'script') return { name: 'Jira', level: 'fail', detail: e.message, fix: 'Kiểm tra JIRA_SCRIPT_SPRINT trong monitor/.env và chạy thử lệnh đó (xem docs/08-jira-scripts.md)' };`

- [ ] **Step 4: Docs.**
  - `docs/08-jira-scripts.md` (Vietnamese): purpose (company skill too slow → client scripts), config block, common rules table, the three operations with input/output JSON — copy the spec's "Contract" section; add a minimal Node `get-sprint.js` skeleton (reads stdin, prints `{ sprint: null, issues: [] }`) as an example of the I/O shape only.
  - `monitor/.env.example`: commented block after the agent vars — `# Script mode — JIRA_ADAPTER=script, see docs/08-jira-scripts.md`, the three `JIRA_SCRIPT_*` lines and `JIRA_SCRIPT_TIMEOUT_SECONDS=60`, all commented.
  - `monitor/README.md`: one paragraph next to the "Công ty (`JIRA_ADAPTER=agent`)" line describing `script` mode and linking docs/08.
  - `monitor/AGENT-SETUP.md`: mode list becomes `rest`, `agent`, `script` or `mock`; add a row "For `script`: the three commands (`JIRA_SCRIPT_*`)". Do not change any other rule there.
  - `README.md`: add `08-jira-scripts.md` to the docs structure list. `AGENTS.md`: add `docs/08-jira-scripts.md` line to Structure, change `next: 08-...md` → `next: 09-...md`.

- [ ] **Step 5: Run** `cd monitor && npm test` — all PASS.

- [ ] **Step 6: Commit** `docs(monitor): document jira script contract and doctor hint` (doctor change is a hint for the same feature; one commit).
