# Task Context Cache Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fetch each card's Jira description, comments and linked Confluence pages once, through the adapter, store them as markdown in `~/.work-monitor/context/<KEY>/`, show them on the card as named docs, and hand them to agents so they stop calling Jira/Confluence tools.

**Architecture:**
- New plain-JS module `monitor/lib/task-context.js`, which owns storage, the fetch queue and the docs list.
- Adapters gain an optional `getContext(key)`.
- `server.js` wires the queue to the sprint poll and adds one POST route; `/api/doc` reads `context/<file>`.
- The runner copies the folder into the worktree and adds one prompt line.
- The web app shows the docs, the ↻ button and the status.

**Tech Stack:** plain Node (lib, no new dependencies), React + TanStack Query (web), zod (shared), node:test, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-task-context-cache-design.md`

## Global Constraints

- `lib/*` stays plain JS with no dependencies. No `package.json` / lockfile changes.
- Context root: `process.env.WORK_MONITOR_CONTEXT_DIR || ~/.work-monitor/context`. Keys must match `KEY_RE` (from `lib/runner.js`) before any path is built.
- Limits: page content ≤ 500 000 characters (cut with a note `… (cắt bớt, trang dài <n> ký tự)`), at most 30 pages per key. Pages beyond 30 are dropped and noted in `jira.md` under `## Ghi chú`.
- Read-only towards Jira/Confluence. No auto refetch on a timer.
- Human docs in Vietnamese, agent docs and SKILL.md in English. Conventional Commits, scope `monitor` (code) / `skills` (SKILL.md) / `monitor` docs.
- Never commit `monitor/profiles/home.env`.

## Review Focus

- A script that hangs or fails on every key must not stall the sprint poll or the board: the queue is serial and in the background, and a failed key is not retried until ↻ or a restart (test: failing `getContext` is called once across two polls).
- A failed refresh keeps the previous folder intact (test: an existing folder survives a throwing fetch, byte-equal).
- `/api/doc?file=context/../../x` and any `context/<name>` not listed for that card return 404 (test in server.test.js).
- A key like `../ABC-1` never reaches the filesystem (test: `writeContext` / `readIndex` reject it).
- The ↻ button cannot double-queue: a second refresh while fetching returns `{ ok: true, queued: false }` and does not call `getContext` twice.

---

### Task 1: `lib/task-context.js` — storage, docs list, queue

**Files:** Create `monitor/lib/task-context.js`, `monitor/test/task-context.test.js`.

**Interfaces (produces):**
- `contextRoot(env = process.env) -> string`
- `slugify(title: string) -> string`: lowercase, accents removed (`normalize('NFD')`, then drop combining marks, `đ` becomes `d`), only `[a-z0-9-]`, runs of `-` collapsed, trimmed, at most 60 characters. Empty slug becomes `trang`.
- `renderContext({ key, description, comments, pages }) -> Array<{ file, title, url, error, text }>`:
  - first `jira.md` with `title: 'Jira'`, `url: null`;
  - then one entry per page `<slug>.md`, made unique with `-2`, `-3`;
  - texts follow the spec's file layout.
- `writeContext(root, key, data, now = new Date()) -> index`:
  - validates the key;
  - writes all files and `index.json` (`{ fetchedAt, files: [{ file, title, url, error }] }`) into `<root>/.<KEY>.tmp-<pid>-<ms>`;
  - swaps: old folder renamed to `.<KEY>.old-…`, new renamed in, old removed.
- `readIndex(root, key) -> index | null` (null for a missing folder, bad JSON or a bad key).
- `contextDocs(index) -> Array<{ label, file: 'context/<file>', href: url|null, source: 'context', error?: string }>`
- `readContextFile(root, key, file) -> Buffer | null`: `file` must appear in that key's `index.json`; otherwise null.
- `createContextQueue({ getContext, root, onChange, log = console.error }) -> { enqueue(key, { force }) -> boolean, status(key) -> { status, fetchedAt?, error? }, idle() -> Promise<void> }`:
  - serial, one key at a time;
  - `enqueue` returns false when the key is already waiting or fetching, or when it failed before and `force` is not set;
  - status is `'fetching'` while waiting or running, `'ok'` after a write, `'error'` with `error` after a throw (the previous folder is untouched), and `'none'` otherwise;
  - `onChange()` is called after each status change;
  - `idle()` resolves when the queue is empty (for tests).

- [x] **Step 1: Failing tests** (`node:test`, temp dir as root):
  - `slugify('Đặc tả màn hình X / v2') === 'dac-ta-man-hinh-x-v2'`;
  - two pages titled the same give `<slug>.md` and `<slug>-2.md`;
  - a 600 000-character page is cut and noted;
  - with 31 pages, 30 files are kept and the note is in `jira.md`;
  - `writeContext` then `readIndex` round-trips;
  - a second `writeContext` replaces files and leaves no `.tmp`/`.old` folders;
  - `writeContext(root, '../ABC-1', …)` throws and creates nothing;
  - `readContextFile` returns null for an unlisted file and for `../index.json`;
  - queue: two `enqueue('ABC-1')` calls give one `getContext` call;
  - queue: a throwing `getContext` gives status `error`, the old folder is byte-equal, a later `enqueue` without force returns false, and with force runs again;
  - queue: keys run one after another (the second starts after the first resolves).
- [x] **Step 2:** `node --test monitor/test/task-context.test.js` → FAIL (module missing).
- [x] **Step 3:** Implement per Interfaces.
- [x] **Step 4:** Same command → PASS.
- [x] **Step 5:** Commit `feat(monitor): store task context as markdown with a fetch queue`.

### Task 2: Adapters `getContext` + docs/08

**Files:** Modify `monitor/lib/jira-script.js`, `monitor/lib/jira.js` (mock, rest, `adapterFromEnv`), `monitor/mock/` (add `context.json`), `docs/08-jira-scripts.md`; tests in `monitor/test/jira-script.test.js`, `monitor/test/jira.test.js` (or the existing adapter test files; follow their style).

**Interfaces (produces):** `adapter.getContext(key) -> Promise<{ description: string, comments: Array<{author, created, body}>, pages: Array<{title, url, content: string|null, error?: string}> }>`, present only when available.
- script:
  - `scriptAdapter({ …, context })` gets `getContext` only when `context` is set (env `JIRA_SCRIPT_CONTEXT`);
  - it runs with input `{ key }` and the same `run()` and timeout as the others;
  - it validates `Array.isArray(comments) && Array.isArray(pages)` and that `description` is a string or null, else throws `Script context trả về sai định dạng`.
- mock: reads `monitor/mock/context.json`, an object keyed by issue key.
  - ABC-101 has a description with a Confluence URL, 2 comments, a page `Đặc tả luồng đăng nhập` whose content includes a ```` ```mermaid ```` flowchart and the marker text `CONTEXT_PAGE_MARKER`, and a page `Trang bị khoá` with `content: null, error: 'Không có quyền đọc'`.
  - Any other key returns `{ description: '', comments: [], pages: [] }`.
- rest:
  - `GET <base>/rest/api/2/issue/<key>?fields=description,comment` gives `description` (wiki string) and `comments` (`author.displayName`, `created`, `body`);
  - Confluence URLs are found in the description and in every comment with the `baLinks` regex (export a `confluenceUrls(text)` helper from `lib/board.js` and reuse it in `baLinks`);
  - for each URL, take the page id from `/pages/<id>` or `pageId=<id>` and call `GET <wiki-root>/rest/api/content/<id>?expand=body.storage`, where `<wiki-root>` is the URL's origin plus `/wiki`;
  - the result is `title` plus storage HTML turned into text: `<br>`, `</p>`, `</li>` and headings become newlines; all other tags are dropped; `&amp; &lt; &gt; &quot; &#39; &nbsp;` are decoded;
  - a URL without an id, or a failed page call, becomes `{ title: url, url, content: null, error }`;
  - same auth header as the existing rest calls;
  - comment in code: Confluence endpoint unverified on the company server.
- agent adapter: unchanged (no `getContext`).
- `docs/08-jira-scripts.md`: new section `## 4. Ngữ cảnh task: JIRA_SCRIPT_CONTEXT (tuỳ chọn)`. It covers:
  - the input and the output (copy the JSON from the spec);
  - the page error form;
  - the limits;
  - that without this variable the board just does not fetch context.
  Also add the variable to the config block, and a line to `## Kiểm tra`.

- [x] **Step 1: Failing tests:**
  - script with a fake command printing valid JSON returns it;
  - invalid JSON or a missing `pages` throws the format error;
  - no `context` means `getContext` is undefined;
  - mock ABC-101 has 2 pages and one has an error;
  - rest, with a stubbed `fetch` the same way the existing rest tests stub it: wiki description + 1 comment containing `https://x.atlassian.net/wiki/spaces/A/pages/123/Title` produces one page with text from storage HTML `<p>a&amp;b</p><p>c</p>` → `a&b\nc`;
  - `confluenceUrls` finds URLs in both.
- [x] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run `npm test` → PASS.
- [x] **Step 5:** Commit `feat(monitor): fetch task context through the jira adapters`.

### Task 3: Server + runner + shared schema

**Files:** Modify `monitor/server.js`, `monitor/lib/runner.js`, `monitor/shared/src/state.ts`; tests `monitor/test/server.test.js`, `monitor/test/runner.test.js`, `monitor/shared/src/state.test.ts`.

**Interfaces:**
- Consumes Task 1 and Task 2.
- server:
  - creates the queue when `adapter.getContext` exists, with `onChange: () => broadcast()`;
  - after every `pollJira` (success), enqueues every card with `column !== 'done'`, no `readIndex`, and status not `error`, ordered by column `you`, `ai`, `doing`, then the rest.
- `buildState`, per card:
  - `index = readIndex(root, c.key)`;
  - if `index`: `c.docs = [...contextDocs(index), ...c.docs.filter((d) => !d.href || d.file), ...agentDocs(c)]`, which drops the 📘 BA hrefs when context exists;
  - else keep today's order;
  - `c.context = { status, fetchedAt: index?.fetchedAt, error }`.
  - `state.jira.context = Boolean(adapter.getContext)`.
- `readDoc(key, file)`: when `file` starts with `context/`, it must be listed in `card.docs`, and is read with `readContextFile(root, key, file.slice(8))` under the same `DOC_MAX` cut.
- `POST /api/context/refresh { key }`:
  - token checked like other POSTs;
  - 400 `{ ok:false, reason }` for a bad or unknown key;
  - 400 with reason `Adapter Jira không hỗ trợ lấy tài liệu` when there is no `getContext`;
  - otherwise 200 `{ ok: true, queued: <enqueue(key,{force:true})> }`.
- runner:
  - `start()` copies `<contextRoot>/<KEY>/` (if `index.json` exists) to `<dir>/.agent-work/<KEY>/context/` (replaced: rm, then `cpSync` recursive) after `copyLocalFiles`, and before `diff.patch`;
  - errors become a `# context: <msg>` line in the run log, the same way as `localWarn`;
  - `buildPrompt` gets `contextAt` (fetchedAt or null); when set it adds the line from the spec (exact English text), placed after `jiraLines`.
  - `.agent-work` is already git-excluded in worktrees; check this and say so in the commit body if it is not.
- shared:
  - `DocLinkSchema` variants accept optional `source: z.literal('context')`, `error: z.string()`, `href: z.string().nullable()` on the file variant;
  - `CardSchema` gets `context: z.object({ status: z.enum(['none','fetching','ok','error']), fetchedAt: z.string().optional(), error: z.string().optional() }).optional()`;
  - `JiraInfoSchema` gets `context: z.boolean().optional()`.

- [x] **Step 1: Failing tests:**
  - server (mock adapter, `WORK_MONITOR_CONTEXT_DIR` temp): after start, ABC-101 eventually has docs `context/jira.md` labelled `Jira` and the page doc (poll `/api/state` up to 5 s);
  - `/api/doc?key=ABC-101&file=context/jira.md` → 200;
  - `file=context/../index.json` → 404;
  - refresh without token → 403 (same as other POSTs);
  - refresh with token → `{ok:true}`;
  - `state.jira.context === true`;
  - runner: start on a temp repo with a context folder → `.agent-work/<KEY>/context/jira.md` exists and the prompt has the line;
  - without a folder: no line, no error;
  - shared schema accepts a card with context docs and `context` status.
- [x] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** `npm test` → PASS.
- [x] **Step 5:** Commit `feat(monitor): show and hand over the cached task context`.

### Task 4: Web UI

**Files:** Modify `monitor/web/app/src/board/DocLinks.tsx`, `monitor/web/app/src/board/Card.tsx`; create `monitor/web/app/src/board/ContextRefresh.tsx`; tests `board/DocLinks.test.tsx` (create if missing), `board/ContextRefresh.test.tsx`; e2e `monitor/e2e/context.spec.ts`.

**Interfaces:**
- DocLinks, for a doc with `source === 'context'`:
  - a button `📄 <label>` (or `⚠ <label>` when `error`, with `title={error}`) that opens `{ kind: 'doc', key, file }`;
  - if `safeHttpUrl(href)`, followed by `<a aria-label="Mở trang gốc" title={href} target=_blank rel="noopener noreferrer">↗</a>`.
  - Other docs are unchanged.
- `ContextRefresh({ card })`:
  - shown when `useBoardSelect((s) => s.jira?.context === true)` is true;
  - a ghost button `↻ Tài liệu` (`title="Lấy lại mô tả, comment và trang Confluence"`) that calls `postTracked('Lấy tài liệu · <key>', '/api/context/refresh', { key }, 'Không lấy được tài liệu')`;
  - disabled while `card.context?.status === 'fetching'`;
  - status line on the card: `⏳ Đang lấy tài liệu` when fetching; `⚠ Không lấy được tài liệu: <error>` when error, plus ` (đang dùng bản <ago(fetchedAt)> trước)` when fetchedAt exists.
- Card places the button in the action row before ⏱ Giờ, and the status line right under DocLinks.

- [x] **Step 1: Failing Vitest:** context doc renders its title and ↗ with the href; an error doc shows ⚠ and the title attribute; clicking opens the doc dialog with `file: 'context/…'`; the button posts to `/api/context/refresh` with `{ key }`; disabled while fetching; error line text.
- [x] **Step 2: Failing e2e** `context.spec.ts`, on `/`:
  - ABC-101 shows `📄 Jira` and `📄 Đặc tả luồng đăng nhập`;
  - opening the page doc shows `CONTEXT_PAGE_MARKER` and an `svg` (mermaid);
  - `⚠ Trang bị khoá` is visible;
  - clicking `↻ Tài liệu` then shows the docs again (the status may flash ⏳; assert the final state).
  - Rebuild before e2e (`npm run build`).
- [x] **Step 3:** implement. **Step 4:** `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run e2e` → PASS.
- [x] **Step 5:** Commit `feat(monitor): show task context docs and refresh on the card`.

### Task 5: Skills and docs

**Files:**
- `.agents/skills/requirement-analyzer/SKILL.md` (Input section), plus every other SKILL.md that tells the agent to read Jira or Confluence (`grep -il "jira\|confluence" .agents/skills/*/SKILL.md`, then judge each);
- `docs/04-monitor.md` (the line about 📘 BA links);
- `monitor/README.md` (config line for `JIRA_SCRIPT_CONTEXT`, `WORK_MONITOR_CONTEXT_DIR`).

**Content:**
- SKILL.md: one line in Input: `If .agent-work/<TASK-KEY>/context/ exists, read it first: it holds the Jira description, all comments and the linked Confluence pages fetched by the board. Call Jira/Confluence tools only for what is missing there.`
  - Keep headings, the `name:` and the `## Report status (Work Monitor)` section intact (AGENTS.md rule 3).
- docs/04: the 📘 sentence becomes:
  - `📄 Jira` and `📄 <tên trang>` are the cached description/comments and Confluence pages (↗ opens the original);
  - ↻ Tài liệu refetches;
  - 📘 BA still shows while a card has no context.
- [x] Commits: `docs(skills): read the cached task context first` and `docs(monitor): describe the task context docs`.
