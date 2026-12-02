# Plan — Review flow, group B (multi opencode)

Base: branch `feat/lean-actions`. Each agent works in its own git worktree (`.claude/worktrees/oc-<id>`, branch `oc/<id>`), edits only the files it owns, does not commit, push or install, and **never touches `node_modules` links** (they point at the main checkout). Agent-facing text English; human docs and UI text Vietnamese. Smallest change. Tests from `monitor/`: `node --test test/*.test.js` (baseline 3 Windows failures: buildSyncPrompt path, jira script timeout, copyLocalFiles CRLF — no new ones); web changes also `npm run test -w @work-monitor/web`.

## Shared contract

- **Peer-review patch on the board (B5).** A review card whose `.agent-work/<KEY>/diff.patch` exists in `config.repo` gets `hasPatch: true` (shared schema: `hasPatch: z.boolean().optional()` on the card, next to `hasLog`). `GET /api/diff?key=<KEY>` for such a card (no task worktree) returns that file's text, with the same head notes / `DIFF_MAX` cut as the worktree diff. The drawer shows the **Diff** tab when `card.worktree || card.hasPatch`.
- **Async PR fetch (B7).** `prDiff` becomes async (`execFile` with the same 60 s `FETCH_TIMEOUT_MS`, same Vietnamese error). `runner.start()` returns a Promise (it awaits the PR diff before spawning); every other path keeps its behavior. `server.js` `/api/run` awaits it and turns a rejection into `400 { ok: false, reason }`. Other callers of `runner.start` (grep, tests) await it too.
- **PR branch suggestions (B6).** New `monitor/lib/pr-branch.js`: `async function branchCandidates(repo, key, { timeoutMs = 15000 })` → runs `git ls-remote --heads origin` (async, timeout), returns branch names (without `refs/heads/`) that contain `key` case-insensitively, sorted, max 10; on error returns `[]` plus `error` string: `{ branches: string[], error: string|null }`. The implement key is the first `[A-Z][A-Z0-9]+-\d+` in the review card's title that is not the card's own key (title like "Review Implement — ABC-095 Dark mode"). Route `GET /api/pr-branches?key=<review card key>` → `{ ok: true, key: <implement key|null>, branches, error }` (404 for unknown card, 400 for non-review card). The run note dialog ("Nhánh PR" input) calls it when it opens for a code review card: one match → prefill; several → `<datalist>` suggestions; error → small muted note, input still usable. The user can always type a branch (existing validation unchanged).
- **e2e rebuild (B8).** `monitor/e2e/global-setup.ts` rebuilds the web app when `web/dist/index.html` is missing **or** older than the newest file under `monitor/web/app/src`, `monitor/shared/src`, `monitor/web/app/index.html`, `monitor/web/app/vite.config.*`.

## Tasks (parallel)

| # | Owns | Done when |
|---|---|---|
| P1 runner+server (B5 backend, B7) | `monitor/lib/runner.js`, `monitor/server.js` (`/api/run`, `/api/diff`, card `hasPatch`), `monitor/test/runner.test.js`, `monitor/test/server.test.js` | Async prDiff + awaited start; `/api/diff` serves the patch for review cards; `hasPatch` set; tests: fetch failure → 400 reason, patch served, `hasPatch` true/false. |
| P2 PR branches (B6) | new `monitor/lib/pr-branch.js` + `monitor/test/pr-branch.test.js`, `monitor/server.js` (new route only, add it next to `/api/run`), `monitor/web/app/src/features/run/**` (+ tests) | Contract above; tests use a temp bare repo as `origin` with branches `feature/ABC-095-dark-mode`, `fix/abc-095-x`, `main`; web test: prefill on one match, datalist on several, note on error. |
| P3 UI tab + e2e (B5 UI, B8) | `monitor/shared/src/state.ts`, `monitor/web/app/src/app/dialog.tsx` (`drawerTabs` only) + its test, `monitor/e2e/global-setup.ts`, `monitor/e2e/review-flow.spec.ts`, `monitor/mock/sprint.json` only if a fixture needs it | Diff tab for `hasPatch`; rebuild rule; vitest green. e2e runs at integration. |

P1 and P2 both edit `server.js` in different places: keep the edit inside the named route(s).

## Integration (main model)
Merge `oc/P1..P3` into `feat/lean-actions`; node tests, vitest, `npm run build`, `npm run e2e`; opencode re-review of the merged diff; commit.
