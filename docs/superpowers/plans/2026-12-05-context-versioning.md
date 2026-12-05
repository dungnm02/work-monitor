# Plan — lean agent context + doc version history (docs/09-context-and-versioning.md)

Spec: `docs/09-context-and-versioning.md` (Vietnamese; section numbers below refer to it).

## How this plan runs (multi-agent)
- Orchestrator: main Claude session. It sends each task below to the opencode `coder` agent via the `opencode-subagent-mcp` `agent` tool: `subagent_type: "coder"`, `effort: "max"`, `isolation: "worktree"`, `run_in_background: true`. Tasks in one wave run in parallel; they own disjoint files (listed per task) except where noted.
- Each task prompt = the task section below + the spec path + the global rules. The agent commits in its worktree branch.
- After a wave: orchestrator reads each diff, runs `npm test` (and `npm run e2e` when the UI changed), sends fixes back with `send_message`, then merges the branches into local `main` (worktrees are based on the default branch, so the next wave needs them merged). An opencode `reviewer` agent (read-only) peer-reviews the merged wave before the next starts.
- Section 2.4 (context INDEX / page split) is **not** in this plan: it waits for the numbers from T1.

## Global rules for every task
- Follow `AGENTS.md`. Plain JS with no dependencies in `monitor/lib/harnesses/*`. No new npm dependencies anywhere.
- Smallest change; keep existing structure, naming and Vietnamese user-facing strings.
- New logic gets a test next to the existing ones (`monitor/test/*.test.js` node:test; `*.test.tsx` vitest for the UI).
- `npm test` must pass (`# fail 0`, vitest all passed). Do not push. Do not touch `monitor/.env`.

## Wave 1 (parallel)

### T1 — run measurement (spec 2.1)
Files: `monitor/lib/harnesses/{index,claude,opencode}.js`, `monitor/lib/runner.js` (only where `run-end` is built), `monitor/test/` (new or existing harness/runner tests), `docs/07-harness-adapters.md` (contract line).
- Optional adapter method `usage(text)` → `{ input, output, cacheRead } | null`; document it in the contract comment in `harnesses/index.js` and in docs/07 (mark field names unverified unless a fixture proves them).
- claude: parse the final `result` JSON line's `usage`. opencode: sum usage from `--format json` step events. Use fixtures from existing tests if present; otherwise write minimal fixtures and mark them unverified.
- `run-end` event gets `promptChars` and `usage` (omitted when null).
Done: tests for both parsers + one runner test asserting `promptChars` on `run-end`.

### T2 — doc history module (spec 2.5, module only)
Files: new `monitor/lib/doc-history.js`, new `monitor/test/doc-history.test.js`. Nothing else.
API (sync, `execFileSync('git', …)`, `windowsHide`):
- `ensureRepo(dir)` — `git init` if `dir/.git` missing; writes `.gitignore` (`runs/`, `context/`, `diff.patch`, `changes/`); sets local `user.name`/`user.email` to `work-monitor`; returns true if created. A broken repo (git fails) → rename `.git` to `.git.broken-<ts>` and re-init, return `{ recreated: true }`.
- `commitAll(dir, message)` → sha or null when nothing changed.
- `versions(dir, file, { skip = 0, limit = 20 })` → `[{ sha, n, at, message }]` newest first; `n` = 1-based index from the oldest commit touching the file.
- `show(dir, sha, file)` → Buffer or null. `diff(dir, file, from, to)` → unified patch string.
- `findCommit(dir, grep)` → newest sha whose message matches, or null.
- `headOf(dir, file)` → newest sha touching file, or null.
- `archive(dir, dest)` → copies the repo (`.git` + tracked files) to dest.
Validate `sha` with `^[0-9a-f]{7,40}$` and `file` as a plain relative path (no `..`, no absolute) inside every function that takes them.
Done: tests on a temp dir covering every function, including nothing-to-commit, invalid sha/file, broken repo.

### T3 — skill by reference (spec 2.2)
Files: `monitor/lib/runner.js` (`buildPrompt` and the resume branch only), `monitor/lib/harnesses/*` (only adding `inlineSkill: true` where a harness cannot read outside the worktree — none known; leave all false unless proven), runner tests.
- `buildPrompt` emits `Follow the skill instructions in <skillDir>/SKILL.md. Read it first.` instead of the inlined text, unless the adapter sets `inlineSkill`.
- On resume (`sess.resume`), the prompt contains only: headless line, the note (if any), and changed-input lines — not the skill text or skill pointer again.
- Remove the "Resume re-sends the full skill prompt" comment.
Done: tests for fresh vs resume prompt, and `inlineSkill` fallback.
Conflict note: T1 and T3 both edit `runner.js` in different functions; orchestrator merges.

## Wave 2 (parallel, after wave 1 is merged)

### T4 — runner: history, inputs, re-review delta, based-on (spec 2.3 runner part, 2.5, 2.6, 2.7 runner part)
Files: `monitor/lib/runner.js`, runner tests.
- `ACTIONS[*].inputs` per the table in spec 2.3 (review: per target via `reviewRun`). Prompt lists them as primary inputs, with the fallback sentence, and `Current versions: analysis.md@<sha>, …` (from `headOf`) and the instruction to write `<!-- based-on: … -->` as the first line of the doc it writes.
- Before spawn: `ensureRepo(work)`, `commitAll(work, 'manual edits')`. After exit: `commitAll(work, \`run ${n} · ${action}${target ? \`(${target})\` : ''} · ${status || 'no-status'}\`)`. `n` = count of `run ` commits + 1. Git failures are logged into the run log, never fail the run.
- Re-review: if `findCommit(work, \`review(${target})\`)` exists, write `changes/<file>.diff` for the target's doc(s) from that commit to HEAD, and add the re-review sentence (spec 2.6) to the prompt.
- Stale re-run: if the doc's `based-on` sha for an input differs from `headOf(input)`, write `changes/<input>.diff` and mention it in the prompt.
- On worktree removal (find where the runner removes worktrees; if it never does, skip), `archive(work, ~/.work-monitor/history/<KEY>)`.
Done: tests for commit messages, inputs in prompt, re-review diff file, stale diff file, git failure tolerance.

### T5 — skills (spec 2.3, 2.6, 2.7 skill part)
Files: `.agents/skills/{requirement-analyzer,solution-designer,plan-writer,code-implementer,reviewer}/SKILL.md` only.
- Input sections match spec 2.3 (primary vs fallback). Keep every section heading and `## Report status (Work Monitor)` unchanged; keep `name:` frontmatter.
- Docs the skill writes start with the `based-on` line copied from the prompt's `Current versions` (when the prompt gives them).
- reviewer: a re-review paragraph — check each old finding against `changes/`, then review the changes; mark old findings Resolved / Still open.
- English, short.
Done: `npm test` (skill-form parser tests) passes; diff reviewed by orchestrator.

### T6 — server API + stale flag (spec 3 API, 2.7 board part)
Files: `monitor/server.js` (`/api/doc` + two new GET routes), `monitor/lib/board.js` (stale computation where card docs are built), `monitor/shared/src/*` (doc schema: optional `stale?: string`), server/board tests.
- `GET /api/doc?…&rev=` uses `show`; `GET /api/doc/versions?key&file&skip` uses `versions`; `GET /api/doc/diff?key&file&from&to` uses `diff`. Same card/doc membership check as `readDoc`; `context/` files → 400. Bad sha → 400.
- Stale: for each agent doc, read the first line `based-on`; for each `file@sha`, compare with `headOf`; mismatch → `stale: "dựa trên <file> cũ"`. Missing line → no flag.
Done: route tests (ok, bad sha, context file, unknown file) and a board stale test.

## Wave 3 (parallel, after wave 2 is merged)

### T7 — UI version picker, diff toggle, stale marker (spec 3)
Files: `monitor/web/app/src/features/doc/*`, `monitor/web/app/src/board/DocLinks.tsx`, `monitor/web/app/src/api/*` if a helper is needed, vitest tests.
- DocDialog: query versions; picker only when ≥ 2; selecting old → `rev` query + banner with "Về bản mới nhất"; "Xem thêm" loads next 20; "So với bản trước" toggles a diff view using `features/diff` components on `/api/doc/diff` (previous = next entry in the list).
- DocLinks: `⚠` prefix + `title` = `stale` text when set.
- Accessible: picker is a native `<select>` or the house menu pattern; banner has `role="status"`.
Done: vitest for picker hidden/visible, old version banner, diff toggle, stale chip; `npm run e2e` green.

### T8 — demo data, e2e, docs
Files: `monitor/demo/seed.cjs`, `monitor/demo/ui.spec.ts`, `docs/05-agent-runner.md` (short section linking doc 09), `monitor/e2e/*` only if an existing spec breaks.
- Seed ABC-101's `.agent-work` as a history repo with 3 versions of `design.md` and a stale `PLAN.md`.
- `ui.spec.ts`: open design.md → picker shows v3 → pick v1 → banner → diff toggle shows a change → back to latest; PLAN chip shows ⚠.
Done: `npm run demo:check` green.

## Finish
Orchestrator: full `npm test`, `npm run e2e`, `npm run demo:check`; reviewer agent on the whole range; one commit per task already exists — squash only if the user asks. Report token numbers from T1 on one real run to decide on spec 2.4.
