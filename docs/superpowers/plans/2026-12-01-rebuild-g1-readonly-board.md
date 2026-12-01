# Rebuild G1 — Read-only Board at /next Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The new React board renders the same read-only content as the old board at `/next`, on the old server and old API, and lays down everything G2/G3 parallel tracks need (deps, API layer, dialog host, feature slots, per-worktree e2e port).

**Architecture:** Old `server.js` additionally serves `monitor/web/dist` under `/next/` with the POST token injected. New workspace `monitor/shared` holds zod schemas for `/api/state`. Web: TanStack Query holds `['state']`, fed by `GET /api/state` and by SSE (`setQueryData`). Cards are memoised by key. One `DialogHost` renders at most one dialog from a typed `DialogRequest`; each dialog kind is a feature folder filled in G2/G3.

**Tech Stack:** as G0 + zod, @tanstack/react-query, Radix UI, react-markdown, remark-gfm, mermaid, @git-diff-view/react, @dnd-kit/core.

**Spec:** `docs/superpowers/specs/2026-12-01-monitor-rebuild-design.md` · **Depends on:** G0 merged (layout: Vite root `monitor/web/app`, base `/next/`, out `monitor/web/dist`).

## Global Constraints

- All G0 constraints. `/` (old board) must behave exactly as before.
- Server changes in this phase: only `server.js` routes for `/next/*` (Task 1). No other old-code edits.
- UI text Vietnamese, identical wording to the old board where the same thing is shown (copy strings from `monitor/web/index.html`).
- Colours / spacing: port from the old board's CSS (`:root` variables already ported in G0 `@theme`); the new board should look like the old one, not a redesign.
- Every dependency G2/G3 need is installed here (Task 2). After G1, parallel tracks must not change `package.json` / `package-lock.json`.
- e2e port comes from `E2E_PORT` (default 4390) so parallel worktrees do not collide.

## Review Focus

- Path traversal on `/next/*` static serving: `/next/../server.js`, `/next/%2e%2e/…`, absolute paths must 404. Test it.
- `/next` before any build (no `dist`): a clear Vietnamese text page, not a crash or a stack trace. Test it.
- SSE reconnect: when the server restarts, the board shows "mất kết nối" then recovers and refreshes state, like the old one.
- A state payload with an unknown extra field or a missing optional field must still render (schemas `.passthrough()`, optional fields optional) — schema drift must not blank the board. Test with a fixture that has an extra field.
- Cards re-render only when their own data changes: test with a render counter that an SSE update changing card A does not re-render card B.

---

### Task 1: Serve `/next` from the old server

**Files:** Modify `monitor/server.js`; Test `monitor/test/server.test.js` (follow its existing style).

**Interfaces:**
- `GET /next` → 301 to `/next/`. `GET /next/` → `monitor/web/dist/index.html` with every `__WM_TOKEN__` replaced by `TOKEN`. `GET /next/<path>` → file under `monitor/web/dist` resolved with `path.resolve` and rejected unless it stays inside dist; content types: `.js` `text/javascript`, `.css` `text/css`, `.svg` `image/svg+xml`, `.woff2` `font/woff2`, `.json`, `.png`, `.map`; else `application/octet-stream`. Unknown path → 404.
- No dist → 503, `text/plain`: `Bản mới chưa được build — chạy: npm run build`.
- Host check (DNS rebinding) applies as for every route.

- [ ] Step 1: failing tests: token injected; asset served with right type; traversal variants 404; no-dist 503 text; `/next` redirect. Use a temp dist dir (make the dist path overridable via env `WORK_MONITOR_WEB_DIST` for tests only).
- [ ] Step 2: run `node --test monitor/test/server.test.js` → FAIL. Step 3: implement. Step 4: `npm test` PASS.
- [ ] Step 5: commit `feat(monitor): serve the new web build at /next`.

### Task 2: Shared schemas and all G2/G3 dependencies

**Files:** Create `monitor/shared/package.json` (`@work-monitor/shared`, `exports: { ".": "./src/index.ts" }`), `monitor/shared/src/index.ts`, `monitor/shared/src/state.ts`, `monitor/shared/src/state.test.ts`, `monitor/shared/fixtures/state-mock.json`; Modify root `package.json` (workspaces add `monitor/shared`; `test` also runs shared vitest), `monitor/web/package.json`, `package-lock.json`.

**Interfaces:**
- `state.ts` exports zod schemas + inferred types: `BoardStateSchema`/`BoardState`, `CardSchema`/`Card`, `PhaseSchema`/`Phase`, `ColumnSchema`, `WipSchema`, `CapacitySchema`, `JiraInfoSchema`, `RunnerInfoSchema`, `AgentSchema`, `RunningSchema`, `DocLinkSchema` (`{label, file?} | {label, href}`), `ProposalSchema`. All objects `.passthrough()`; fields typed from `monitor/lib/board.js` (`buildBoard`, card object ~lines 200–260) and `server.js` `state()` (lines 90–136). Nullable where the server writes `null`.
- `fixtures/state-mock.json`: real `/api/state` output captured from `JIRA_ADAPTER=mock node monitor/server.js` with a temp events file containing at least one runner event (so `cwd`, `docs`, `since` are populated). Strip `generatedAt` volatility is fine to keep.
- Install in `@work-monitor/web`: `@tanstack/react-query zod @radix-ui/react-dialog @radix-ui/react-dropdown-menu @radix-ui/react-tooltip @radix-ui/react-popover react-markdown remark-gfm mermaid @git-diff-view/react @dnd-kit/core`; in shared: `zod`. Commit body lists why each is needed (which G2/G3 feature).

- [ ] Step 1: failing tests: fixture parses; fixture + extra unknown field on a card parses and keeps the field; a card missing optional fields parses; wrong type on `key` fails.
- [ ] Step 2–4: run → FAIL, implement, `npm test` PASS.
- [ ] Step 5: commit `feat(monitor): add shared state schema and ui dependencies`.

### Task 3: API layer, live state, dialog host, feature slots

**Files (web, under `monitor/web/app/src/`):** `api/client.ts`, `api/client.test.ts`, `api/useBoardState.ts`, `api/useBoardState.test.tsx`, `app/queryClient.ts`, `app/dialog.tsx`, `app/dialog.test.tsx`, `features/{doc,log,diff,report,worklog,transition,agents,skill-editor,activity,notify,run}/index.tsx`, `main.tsx` (wrap providers).

**Interfaces (binding for G2/G3):**
- `client.ts`: `getJson<T>(url, schema?, signal?)`, `getText(url, signal?)`, `postJson<T>(url, body, signal?)`; token read once from `<meta name="wm-token">` (add `<meta name="wm-token" content="__WM_TOKEN__">` to `app/index.html`), header `x-wm-token`; timeout 15 s via `AbortSignal.any([signal, AbortSignal.timeout(15000)])`; non-2xx throws `ApiError { status, reason }` with `reason` from JSON `reason` or text body.
- `useBoardState(): { state: BoardState | undefined, connected: boolean, schemaError: string | null }` — `useQuery(['state'])` + one `EventSource('/api/stream')` per app; each message → `safeParse`; success → `setQueryData(['state'], data)`; failure → still `setQueryData` with raw data and set `schemaError` (shown as a small warning banner). `onerror` → `connected=false`; `onopen` → true and `invalidateQueries(['state'])`.
- `dialog.tsx`: `type DialogRequest = {kind:'doc',key,file} | {kind:'log',key} | {kind:'diff',key} | {kind:'report'} | {kind:'worklog',key,date?} | {kind:'transition',key} | {kind:'agents'} | {kind:'skill',name}`; `DialogProvider`, `useDialog(): { open(req), close(), current }`; `DialogHost` renders the component registered for `current.kind` from `features/*/index.tsx` inside one Radix `Dialog.Root` keyed by `JSON.stringify(current)` (a new request unmounts the old dialog → its queries abort). Each feature `index.tsx` exports `export function <Kind>Dialog(props: Extract<DialogRequest,{kind:'…'}>)`; in G1 each renders a placeholder `Đang xây dựng`.
- Non-dialog slots: `features/activity` exports `ActivityPanel` (placeholder), `features/notify` exports `useNotifications(state)` (no-op), `features/run` exports `CardActions({card})` (renders nothing).

- [ ] Step 1: failing tests: `client` sends token and maps errors (mock `fetch`); `useBoardState` applies an SSE message (mock `EventSource`) and flips `connected`; `DialogHost`: opening doc then report unmounts doc (its abort signal fired) and shows report; close fires abort too.
- [ ] Step 2–4: FAIL, implement, `npm test` PASS.
- [ ] Step 5: commit `feat(monitor): add api client, live state and dialog host`.

### Task 4: Read-only board UI

**Files:** `monitor/web/app/src/board/{Header,JiraBanner,Board,Column,Card,PhaseStrip,DocLinks,CapacityBar,TimeBadge}.tsx` + tests `board/*.test.tsx`; `App.tsx` (compose); delete the G0 placeholder text and update `App.test.tsx`.

**Interfaces:** Mirror old render functions in `monitor/web/index.html`: `render` (412), `renderCapacity` (462), `cardHtml` (483), `phasesHtml` (508), `proposalHtml` (526, read-only display in G1), `docsHtml` (536 — 📄 buttons call `open({kind:'doc',…})`, 📘 links http(s) only, `rel="noopener noreferrer"`), `sprintText` (282), `ago`/`minutesSince` (270–281). Header buttons (🔔, ⚙ Agents, 📋 Báo cáo, ⏳, ↻) present; ⚙/📋 call `open(...)`, others disabled until G3. `Card` wrapped in `React.memo` with a comparator on the card object identity per key (state updates must keep unchanged card objects equal — compare with a stable JSON per card computed once per state update in `Board`).

- [ ] Step 1: failing tests against `fixtures/state-mock.json`: sprint name shown; columns in order with counts; each card shows key, title, phase strip, doc buttons; 📘 link has http(s) href only (a `javascript:` href in a fixture variant is not rendered); render-count test from Review Focus.
- [ ] Step 2–4: FAIL, implement, `npm test` PASS; `npm run build` OK.
- [ ] Step 5: commit `feat(monitor): render the read-only board in react`.

### Task 5: e2e parity and dev loop

**Files:** `monitor/e2e/playwright.config.ts` (port from `E2E_PORT`, default 4390; build web in `globalSetup` if `dist` missing), `monitor/e2e/next-board.spec.ts`; root `package.json` script `dev` → runs `vite build --watch` (web) and `node --watch monitor/server.js` together (use `node --run`-compatible commands; cross-platform; no new dep unless needed — if one is needed use `concurrently` and say why).

- [ ] Step 1: spec `next shows the same sprint and cards as /`: collect sprint text and card keys per column from `/` and `/next/`, expect equal. Spec `next 404s traversal`.
- [ ] Step 2: `npm run e2e` PASS (both old smoke and new).
- [ ] Step 3: Docs: `monitor/README.md` short section "Bản mới (/next)" in Vietnamese: build, open `http://localhost:4317/next/`, `npm run dev`.
- [ ] Step 4: commit `test(monitor): check next board matches the old board`.
