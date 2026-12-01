# Rebuild G2 — Dialogs (Doc + Mermaid, Log, Diff, Report) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The four read-only popups work in the new board, fast and race-free, with mermaid in markdown; server stops blocking on git and on full `state()` for doc/log.

**Architecture:** Task S (server, sequential, first) changes only `server.js` + `lib/runner.js`. Then three UI tracks run **in parallel worktrees**, each owning one feature folder. Each dialog owns its own TanStack queries keyed by request; the G1 `DialogHost` unmount aborts them, which removes the old race class.

**Spec:** `docs/superpowers/specs/2026-12-01-monitor-rebuild-design.md` (Hiệu năng 1–3, Mermaid) · **Depends on:** G1 merged.

## Global Constraints

- G0/G1 constraints. No `package.json`/lockfile changes (deps were installed in G1). If a track needs a new dependency or a change outside its folder, it stops and reports.
- Markdown: `react-markdown` + `remark-gfm`, no `rehype-raw` (raw HTML never rendered); links: only `http(s)` hrefs rendered as links (`target=_blank rel="noopener noreferrer"`), others as plain text.
- Mermaid: `import('mermaid')` only when the document has a ```` ```mermaid ```` block; `mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default' })`; render errors show a box `Sơ đồ lỗi: <message>` + the source in a `<pre>`; the rest of the doc still renders.
- Perf targets (spec): doc 200 KB visible < 500 ms, diff 430 KB first content < 1 s, measured by `npm run perf` with CPU throttle ×6 (Task T-perf).

## Parallel rules (tracks D, L, F)

- One worktree per track: `git worktree add ../wm-g2-<track> -b feat/rebuild-g2-<track> main` (after Task S merged), then `npm ci` inside it.
- Track owns only its folders: D → `features/doc/**`, `monitor/e2e/doc.spec.ts`; F → `features/diff/**`, `monitor/e2e/diff.spec.ts`; L → `features/log/**`, `features/report/**`, `monitor/e2e/log-report.spec.ts`.
- `E2E_PORT`: D 4391, F 4392, L 4393.
- Merge order D → L → F; after each merge on main: `npm test`, `npm run e2e`.

## Review Focus

- Race regressions from the Playwright repro (scratch `pw/repro.js`): open doc + Esc immediately + 📋 Báo cáo; doc → close → another doc fast; Báo cáo then doc during a slow clipboard. Each becomes an e2e test in the owning track (D owns doc↔doc, L owns doc→report and report clipboard).
- Doc of 200 KB with 30 mermaid blocks, one broken: page stays responsive, broken one shows the error box.
- Diff with a 5 MB `package-lock.json` change and a 300 KB untracked file: both collapsed by default; expanding works.
- Log while the run is still writing: tail refresh every 2 s keeps scroll-at-bottom only if user was at bottom (old behaviour).
- Server: `/api/diff` for a worktree where git hangs: request fails after the git timeout with a readable message; other requests are served meanwhile.

---

### Task S: Server — async git, cached worktree list, light doc/log lookup (sequential, before tracks)

**Files:** Modify `monitor/lib/runner.js`, `monitor/server.js`; tests in `monitor/test/runner.test.js`, `monitor/test/server.test.js`.

**Interfaces:**
- `runner.js`: add `gitAsync(cwd, args, { timeoutMs = 30000 }) -> Promise<string>` (child_process `execFile` promisified; no new dependency in old code), `worktreeDiffAsync(dir, base) -> Promise<string>` (same output as `worktreeDiff`), runner method `diffAsync(key) -> Promise<string|null>`; `worktreeMap()` cached 5 s (`now()` injectable, already in `createRunner`).
- `server.js`: `/api/diff` uses `diffAsync`; `/api/doc` and `/api/log` look up the card in the last computed state (cache `lastState` set by `state()`; if none yet, compute once) instead of calling `state()`.
- Keep the sync functions (still used by runner internals); do not change their output.

- [ ] Step 1: failing tests: `worktreeDiffAsync` output equals `worktreeDiff` on a temp repo with tracked + untracked changes; worktree map called once for two `state()` calls within 5 s and again after 5 s (fake `now`); `/api/doc` does not call `readEvents` (spy) when `lastState` exists; git timeout rejects with message containing `quá`.
- [ ] Step 2–4: FAIL, implement, `npm test` PASS.
- [ ] Step 5: commit `perf(monitor): async diff, cached worktree list, light doc lookup` → merge to main before tracks start.

### Track D: Doc dialog — markdown + mermaid

**Files:** `features/doc/{index.tsx,Markdown.tsx,Mermaid.tsx,*.test.tsx}`, `monitor/e2e/doc.spec.ts`.

**Interfaces:** `DocDialog({key,file})`: title `📄 <file> · <key> (chỉ đọc)`; query `['doc',key,file]` → `getText('/api/doc?key=…&file=…', signal)`; loading `Đang tải…`; 404/other errors show server text. `Markdown({source})` uses react-markdown with a `code` component that routes `language-mermaid` to `<Mermaid code>`. `Mermaid` renders SVG via `mermaid.render(id, code)` inside an effect with a cancelled flag; inserts SVG with `dangerouslySetInnerHTML` (mermaid output under `strict`).

- [ ] Tests (Vitest): GFM table + nested list + task list render; `<script>` in markdown shows as text; `javascript:` link not a link; mermaid block → mocked `mermaid.render` called and SVG inserted; no mermaid block → `import('mermaid')` not called (mock the module factory, assert not invoked); broken mermaid → error box + source.
- [ ] e2e: open review-findings.md (200 KB fixture under `monitor/e2e/fixtures/agent-work/ABC-101/`) → marker visible; doc→close→other doc fast ×10 → always the right marker; doc with a real mermaid flowchart → `svg` visible.
- [ ] Commit `feat(monitor): doc dialog with markdown and mermaid`.

### Track L: Log and Report dialogs

**Files:** `features/log/**`, `features/report/**`, `monitor/e2e/log-report.spec.ts`.

**Interfaces:** `LogDialog({key})`: title `Log · <key>`; query `['log',key]` with `refetchInterval: 2000` while open; keeps scroll at bottom only if it was within 20 px of bottom before update. `ReportDialog()`: query `['report']` → `getText('/api/report')`; after data arrives, try `navigator.clipboard.writeText`; title `📋 Báo cáo estimate (đã copy)` or `(chưa copy được — chọn và copy tay)`; text in a selectable `<pre>`; the copy attempt runs in an effect that ignores its result if the dialog unmounted.

- [ ] Tests: log refetch + scroll rule (fake timers); report title per clipboard success/failure; unmount during pending clipboard → no state update warning.
- [ ] e2e: doc → Esc immediately → 📋 → report text visible, no review marker, ×10; 📋 then doc during delayed clipboard (init script delays `writeText` 1 s) → doc title and doc content, ×10. Log needs the runner: give the e2e server `RUNNER_REPO` = a temp git repo created in globalSetup and a fake run log file; if that is too heavy, cover log with Vitest only and say so in the report.
- [ ] Commit `feat(monitor): log and report dialogs`.

### Track F: Diff dialog

**Files:** `features/diff/**`, `monitor/e2e/diff.spec.ts`.

**Interfaces:** `DiffDialog({key})`: title `🔀 Diff · <key> (chỉ đọc)`; query `['diff',key]`; split head notes (text before first `diff --git`) shown above; per-file list using `@git-diff-view/react` (`DiffView` with its virtualised mode), mode toggle 1 cột / 2 cột persisted in `localStorage['wm.diffMode']` (`line-by-line`/`side-by-side`, same values as old board); files collapsed by default when: path matches `/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.min\.(js|css)$|(^|\/)dist\//`, or the file's diff text > 50 KB, or marked `(untracked)` and > 50 KB; "không có thay đổi" when empty; text "(agent đang chạy — diff chưa xong)" passes through as a head note.
- Parse the unified diff into per-file chunks yourself (split on `^diff --git `) and feed each to the library; dialog wide (96vw) like the old one.

- [ ] Tests: split/collapse rules; mode persisted; empty diff message.
- [ ] e2e: temp git repo worktree fixture with a big lockfile change + small source change → source file expanded, lockfile collapsed; toggle mode persists across reopen.
- [ ] Commit `feat(monitor): virtualised diff dialog`.

### Task T-perf: perf script (after all tracks merged)

**Files:** `monitor/e2e/perf.spec.ts`, root script `perf` → `playwright test -c monitor/e2e perf.spec.ts`, excluded from `npm run e2e` (`grepInvert: /@perf/` there).
- [ ] CDP `Emulation.setCPUThrottlingRate` 6; measure click→marker visible for 200 KB doc and click→first diff line visible for a 430 KB diff (generate fixture from `git diff` of this repo or a synthetic one); assert targets; print timings.
- [ ] Commit `test(monitor): add perf checks for doc and diff`.
