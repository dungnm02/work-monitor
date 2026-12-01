# Rebuild G0 — Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the modern toolchain (npm workspaces, TypeScript, Vite + React web skeleton, Tailwind v4, Vitest, Playwright, Biome) next to the existing monitor without changing what the running board does.

**Architecture:** Root `package.json` gains `workspaces: ["monitor/web"]`. `monitor/web` is a Vite + React 19 + TS app that only renders a placeholder and builds to `monitor/web/dist` with base `/next/` (served in G1). Old `server.js` / `web/index.html` / `lib/*` stay untouched except `doctor.js` (Node ≥ 22.12, `node_modules` check). Playwright lives in `monitor/e2e` and smoke-tests the old board.

**Tech Stack:** Node ≥ 22.12, npm workspaces, TypeScript (strict), React 19, Vite (latest stable), Tailwind CSS v4 (`@tailwindcss/vite`), Vitest + @testing-library/react + jsdom, Playwright (chromium), Biome.

**Spec:** `docs/superpowers/specs/2026-12-01-monitor-rebuild-design.md` (sections "Stack", "Chạy server, module JS và test", "Lộ trình" G0)

## Global Constraints

- Do not change behaviour of the running board: `monitor/server.js`, `monitor/web/index.html`, `monitor/lib/*`, `monitor/hooks/*` untouched (only `doctor.js` changes, Task 4).
- Root script names stay: `start`, `start:home`, `start:company`, `doctor*`, `test`, `verify`. New: `build`, `dev` (placeholder = `vite` in web for now), `e2e`, `lint`, `typecheck`.
- `npm test` = fast tests only: existing `node --test monitor/test/*.test.js` AND web Vitest. No Playwright in `npm test`.
- Biome checks only new TS code (`monitor/web`, `monitor/e2e`); it must not reformat existing JS.
- No CDN: everything bundled. Commit `package-lock.json`. Do not commit `node_modules`, `dist`, Playwright reports.
- Use latest stable versions at install time; record them in the final report. Node ≥ 22.12 required.
- Human docs in Vietnamese, agent docs (AGENTS.md, AGENT-SETUP.md) in English. Commits: Conventional Commits, scope `monitor` or `repo`.
- Never commit `monitor/profiles/home.env`, `monitor/.env`. `git add` only named files.

## Review Focus

- Windows paths / scripts: every new npm script must work in `cmd` (no `&&`-only bash constructs beyond `&&`, no `rm -rf`, no single-quoted globs). Check `npm test` script quoting works on Windows: use `node --test monitor/test/` style or a glob Node expands itself.
- `npm test` must still pass when `monitor/web/dist` does not exist (fresh clone after `npm ci`, before build).
- Biome must not touch `monitor/web/index.html` (the old board lives at that path!) — the new web app's Vite entry must therefore NOT be `monitor/web/index.html`. Put the new app in `monitor/web/app/` (Vite root) so the old file stays where `server.js` reads it.
- Playwright `webServer` must use a temp events file and a free port, never `~/.work-monitor/events.jsonl` or 4317.
- `doctor` on a machine without `node_modules` must still run (it is plain JS, no new imports).

---

### Task 1: Workspaces, TypeScript base, Biome, gitignore

**Files:**
- Modify: `package.json` (root), `.gitignore`
- Create: `tsconfig.base.json`, `biome.json`, `monitor/web/package.json`

**Interfaces:**
- Produces: workspace `monitor/web` (package name `@work-monitor/web`, private); root scripts `build` → `npm run build -w @work-monitor/web`, `typecheck` → `npm run typecheck -w @work-monitor/web`, `lint` → `biome check monitor/web/app monitor/e2e`, `test` → `node --test monitor/test/ && npm run test -w @work-monitor/web`.
- Layout decision (binding for G1+): new web app root is `monitor/web/app/` (Vite `root`), output `monitor/web/dist/`, base `/next/`.

- [ ] **Step 1:** Root `package.json`: add `"workspaces": ["monitor/web"]`, `"engines": { "node": ">=22.12" }`, the scripts above; keep all existing scripts. Verify `node --test monitor/test/` runs the same 238 tests as the old glob (if Node's directory mode picks up other files, keep a glob that works in cmd and sh, e.g. `node --test "monitor/test/*.test.js"` — Node 22 expands globs itself).
- [ ] **Step 2:** `tsconfig.base.json`: `strict: true`, `target: ES2022`, `module: ESNext`, `moduleResolution: Bundler`, `jsx: react-jsx`, `skipLibCheck: true`, `noUncheckedIndexedAccess: true`.
- [ ] **Step 3:** `biome.json`: formatter 2-space, line width 140, single quotes (match existing code style); `files.includes` limited to `monitor/web/app/**`, `monitor/e2e/**`, `*.json` configs it owns.
- [ ] **Step 4:** `.gitignore`: add `node_modules/`, `monitor/web/dist/`, `test-results/`, `playwright-report/`, `monitor/e2e/.tmp/`.
- [ ] **Step 5:** Commit `chore(repo): add npm workspaces, typescript and biome config` (lockfile comes with Task 2).

### Task 2: Web skeleton (Vite + React + Tailwind) with Vitest

**Files:**
- Create: `monitor/web/package.json` (fill), `monitor/web/tsconfig.json` (extends base), `monitor/web/vite.config.ts`, `monitor/web/app/index.html`, `monitor/web/app/src/main.tsx`, `monitor/web/app/src/App.tsx`, `monitor/web/app/src/index.css`, `monitor/web/app/src/App.test.tsx`, `monitor/web/vitest.setup.ts`
- Modify: `package-lock.json` (generated)

**Interfaces:**
- Produces: `App` component (default export none; named `export function App()`), rendering `<h1>Work Monitor</h1>` and `<p>Bản mới đang xây dựng</p>`. `vite build` → `monitor/web/dist/index.html` with asset URLs under `/next/`.
- web scripts: `dev` (vite), `build` (`tsc -p tsconfig.json --noEmit && vite build`), `typecheck` (`tsc --noEmit`), `test` (`vitest run`).

- [ ] **Step 1: Failing test** `App.test.tsx`: renders `App`, expects `screen.getByRole('heading', { name: 'Work Monitor' })` and text `Bản mới đang xây dựng`. Vitest env `jsdom`, setup imports `@testing-library/jest-dom/vitest`.
- [ ] **Step 2:** Install deps in the workspace (`npm i -w @work-monitor/web react react-dom` and dev deps `vite @vitejs/plugin-react typescript @types/react @types/react-dom tailwindcss @tailwindcss/vite vitest jsdom @testing-library/react @testing-library/jest-dom`; `@biomejs/biome` as a root devDependency). Run `npm test` → the new test FAILS (App missing).
- [ ] **Step 3:** Implement: `vite.config.ts` (`root: 'app'`, `base: '/next/'`, `build.outDir: '../dist'`, `emptyOutDir: true`, plugins react + tailwind, `test: { environment: 'jsdom', setupFiles: ['./vitest.setup.ts'] }`); `index.css` = `@import "tailwindcss";` plus a `@theme` block porting the old board's CSS colour variables from `monitor/web/index.html` `:root` (names `--color-*`); `main.tsx` mounts `App` in `#root`.
- [ ] **Step 4:** `npm test` → all PASS (238 old + 1 new). `npm run build` → `monitor/web/dist/index.html` exists and references `/next/assets/…`. `npm run typecheck` and `npm run lint` clean.
- [ ] **Step 5:** Commit `feat(monitor): add vite react web skeleton with vitest` (include `package-lock.json`).

### Task 3: Playwright smoke against the old board

**Files:**
- Create: `monitor/e2e/playwright.config.ts`, `monitor/e2e/board.spec.ts`, `monitor/e2e/tsconfig.json`
- Modify: root `package.json` (`e2e` script → `playwright test -c monitor/e2e`), `package-lock.json`

**Interfaces:**
- Produces: config with `webServer` = `node monitor/server.js`, env `JIRA_ADAPTER=mock`, `WORK_MONITOR_PORT=4390`, `WORK_MONITOR_EVENTS=<abs path monitor/e2e/.tmp/events.jsonl>` (create the dir/file in `globalSetup`), `RUNNER_REPO` unset; `baseURL http://localhost:4390`; project chromium only. G1/G2 add specs to this folder.

- [ ] **Step 1:** Spec `board.spec.ts`: `old board renders the mock sprint` — goto `/`, expect text `Sprint 48 (mock)` visible and a card with text `ABC-101`.
- [ ] **Step 2:** `npm i -D @playwright/test` (root), `npx playwright install chromium`. Run `npm run e2e` → PASS. (No failing phase needed: it covers existing behaviour.)
- [ ] **Step 3:** Commit `feat(monitor): add playwright smoke test for the board`.

### Task 4: doctor checks and setup docs

**Files:**
- Modify: `monitor/doctor.js` (`nodeCheck`, new `depsCheck`), `monitor/test/doctor.test.js`
- Modify: `AGENTS.md`, `monitor/AGENT-SETUP.md` (steps 1 and 3), `docs/06-setup.md`, `monitor/README.md` (line "Không cần `npm install`…")

**Interfaces:**
- `nodeCheck`: fail below 22.12 → `{ level: 'fail', detail: '<v> (cần 22.12+)', fix: 'Cài Node 22.12+' }`.
- `depsCheck(deps)`: `deps.exists(<repo root>/node_modules)` false → `{ name: 'Dependencies', level: 'warn', detail: 'chưa có node_modules', fix: 'Chạy npm ci rồi npm run build ở thư mục gốc repo' }`, else ok. Added to `runChecks` right after the Node check. Plain JS, no new requires.

- [ ] **Step 1: Failing tests** in `doctor.test.js` (existing `okDeps` style): `node 22.11 -> Node fail, detail mentions 22.12`; `node 22.12.0 -> Node ok`; `no node_modules -> Dependencies warn with npm ci fix`; existing ok-path test still all ok (make `okDeps().exists` return true for node_modules).
- [ ] **Step 2:** Run `node --test monitor/test/doctor.test.js` → FAIL.
- [ ] **Step 3:** Implement per Interfaces.
- [ ] **Step 4: Docs.**
  - `AGENTS.md`: replace "No npm dependencies — keep it that way." with: "npm dependencies are allowed in `monitor/web`, `monitor/e2e` (and `monitor/server` from G5); say why in the commit body when adding one. No CDN. `monitor/hooks/*`, `monitor/lib/hook-event.js`, `monitor/lib/events.js`, `monitor/lib/harnesses/*`, `monitor/lib/harness-decl.js`, `monitor/doctor.js`, `monitor/install-hooks.js` stay plain JS with no dependencies." Rule 6: "Run `npm test` after changing anything under `monitor/`; run `npm run e2e` too when the web UI changed." Add one Structure line for `monitor/web/app` (new UI, Vite + React) and `monitor/e2e`.
  - `monitor/AGENT-SETUP.md`: step 1 expected Node `v22.12.0` or newer; step 3 becomes "Install and test" — `npm ci`, `npm run build`, `npm test`; expected outputs; on failure report, do not retry with other flags. Step 3's heading no longer says "no network, no dependencies". Change nothing else.
  - `docs/06-setup.md`: Node 22.12+; add `npm ci` + `npm run build` to the setup steps.
  - `monitor/README.md` line 22: "Cần `npm ci` và `npm run build` một lần sau khi clone hoặc pull (Node 22.12+)."
- [ ] **Step 5:** `npm test` → all PASS; `npm run lint`, `npm run typecheck` clean.
- [ ] **Step 6:** Commit `feat(monitor): check node 22.12 and dependencies in doctor` and `docs(repo): allow npm dependencies and add install steps` (two commits: code, docs).
