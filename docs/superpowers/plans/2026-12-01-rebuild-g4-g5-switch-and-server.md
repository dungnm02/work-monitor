# Rebuild G4 (switch) and G5 (TypeScript server) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** G4 — the new board becomes `/`, old one moves to `/legacy` for a week, `start` builds when the build is missing. G5 — `server.js` + `lib/*` move to a Fastify TypeScript server in `monitor/server`, API validated by `@work-monitor/shared`, incremental event reading.

**Spec:** sections "Cài đặt và chạy", "Chạy server, module JS và test", "Lộ trình" G4–G5 · **Depends on:** G3 merged and checklist ticked.

> G5 is written at module level on purpose: G2–G3 still change `server.js`. Before starting G5, re-read `server.js`/`lib/*` and refine each G5 task's Interfaces block (exact function lists) — that refinement is step 0 of G5, reviewed by the lead before tracks start.

## Global Constraints

- All earlier constraints. Hooks + plain-JS module list (spec) never become TS and never gain dependencies.
- `monitor/server.js` stays the entry point (`start-board.bat`, npm scripts unchanged).
- API responses byte-compatible for the web app: every route keeps path, method, status codes and JSON shape; shapes asserted against `shared` schemas.
- Old `node:test` tests keep passing until each is ported; a module's old tests are deleted only in the commit that adds its Vitest port.

---

## G4 (sequential)

### Task 4.1: Switch routes + auto-build on start
**Files:** `monitor/server.js`, `monitor/web/index.html` → `monitor/legacy/index.html` (`git mv`), test updates.
- `/` and `/<asset>` serve `web/dist` (base changes from `/next/` to `/`; `/next/*` redirects to `/`); `/legacy` serves the old page (token + injected functions as before; its `fetch` URLs are absolute `/api/...`, so it keeps working).
- Startup: if `monitor/web/dist/index.html` missing and `node_modules` exists → run `npm run build` once (spawn `npm`, `shell: true` on Windows), log progress; if `node_modules` missing → print `Chưa cài dependencies — chạy: npm ci && npm run build` and exit 1. If any file under `monitor/web/app/src` is newer than `dist/index.html` → print a warning and continue.
- doctor: new check `Web build`: missing → fail, stale → warn.
- [x] Tests (server + doctor), e2e updated (`/` is new board; `/legacy` smoke). Commit `feat(monitor): serve the new board at / and keep the old one at /legacy`.

### Task 4.2: Docs
- `monitor/README.md`, `docs/04-monitor.md`, `docs/06-setup.md`, `monitor/AGENT-SETUP.md` (step 6 expected URL/behaviour), root `README.md` structure. Commit `docs(monitor): describe the new board`.
- [x] Docs updated, commit `docs(monitor): describe the new board`.

### Task 4.3 (only after the user confirms one week of real use without /legacy): remove legacy
- Delete `monitor/legacy/`, `lib/markdown.js` (+ its test), the injected-functions path, `web/vendor/diff2html*`. Commit `refactor(monitor): remove the legacy board`.

## G5 (Fastify + TS) — tracks after step 0

### Step 0 (lead, sequential): skeleton
- Workspace `monitor/server` (`@work-monitor/server`), deps `fastify @fastify/static zod execa`, dev `tsup`; `tsup` → `monitor/server/dist/index.cjs`; `monitor/server.js` becomes: `require('./server/dist/index.cjs')` when present, else fall back to the legacy implementation (moved to `monitor/server-legacy.js`) with a warning. Port the HTTP shell (Host check, token, Origin check, SSE, static web) first with Vitest + `fastify.inject` tests; routes delegate to the existing JS `lib/*` via `require` so behaviour is identical.
- Dev mode: Fastify + Vite middleware mode (`@fastify/middie`), same origin, token injected into Vite's HTML via `transformIndexHtml`.
- Refine tracks' Interfaces (see note above). Commit `feat(monitor): fastify server shell delegating to lib`.

### Parallel tracks (max 3), each ports modules to `monitor/server/src/<area>` with Vitest ports of their `node:test` files
- **S1 Board + time:** `lib/board.js`, `lib/time.js`, `lib/markdown.js` (if legacy still present) → `board/`, `time/`; incremental `events.jsonl` reader (keep byte offset; on truncate/rotate restart from 0) replacing `readEvents` in `state()`.
- **S2 Jira:** `lib/jira.js`, `lib/agent-jira.js`, `lib/jira-script.js` → `jira/` (adapter interface typed; contracts unchanged; docs/08 still valid).
- **S3 Runner:** `lib/runner.js`, `lib/agents.js`, `lib/skill-form.js` → `runner/` (execa for git and harness spawns; keep `killTree` semantics incl. Windows `taskkill /T`).
- Then (lead) **S4 Routes:** move each route handler to `routes/*.ts` with zod request validation from `shared`; delete `server-legacy.js` when all routes ported and e2e green. `doctor.js` keeps loading compiled server modules for its Jira check (warn if no build).
- [ ] Each track: commit `refactor(monitor): port <area> to typescript`; after all: `npm test`, `npm run e2e`, `npm run perf` green on Linux, then the user runs them on the company Windows laptop.

### Carry-over noted during G3
- S1 (board + time): `stepEnded` / `shouldPrompt` exist twice — `monitor/lib/time.js` (server, injected into the legacy page) and `monitor/web/app/src/features/worklog/format.ts` (new web). When `time.js` moves to TS, make `format.ts` import the shared TS version and delete the copy.
