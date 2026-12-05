# Refactor v3 — server fully in TypeScript, clearer architecture

**Goal:** every server module under `monitor/` is TypeScript `strict` (or, where it must stay JS, type-checked JS), split into small modules with one job each, with request bodies validated by the zod schemas the web already shares. Behaviour, API, ports, env vars, file formats and the hook contract stay **identical**.

**Spec:** `docs/superpowers/specs/2026-12-01-monitor-rebuild-design.md` (G5). This plan replaces the G5 section of `2026-12-01-rebuild-g4-g5-switch-and-server.md`.

## Decisions (and where they differ from the G5 spec)

| Topic | G5 spec | v3 | Why |
|---|---|---|---|
| Running TS | tsup build → `server/dist` | Node's built-in type stripping: `node --experimental-strip-types` (Node ≥ 22.6, unflagged from 22.18; the flag is accepted on both). No server build step. | No build to forget or go stale, no new dependency, stack traces point at the real files. Works on the company laptop (Node ≥ 22.12). |
| HTTP | Fastify | Keep `node:http`, but split into `http/` (security, static, SSE, router) and `routes/*.ts` with a tiny route table. | Fastify would be a rewrite of every handler at once; the split gives the same structure with no behaviour risk. Fastify can replace `http/` later behind the same route table. |
| Tests | Vitest | Keep `node:test`, files renamed to `.test.ts`. | Zero test rewrites; only imports change. |
| Hook-path JS | JS + JSDoc + `checkJs` | Same. | Hooks run under the harness with plain `node`, no flags. |

TS syntax rule (type stripping): **erasable syntax only** — no `enum`, `namespace`, parameter properties, `import =`. Use `as const` objects and `import type`. Relative imports carry the `.ts` extension.

## Target layout

```
monitor/
  server.js                 shim kept for start-board.bat and old callers: re-execs node with the flag if needed, loads server/src/main.ts
  server/                   workspace @work-monitor/server, "type": "module"
    package.json  tsconfig.json
    src/
      main.ts               read config, create app, listen
      config.ts             every env var parsed once into a typed Config (runnerConfigFromEnv, Jira env, port, paths, limits)
      http/                 app.ts (createServer + dispatch), security.ts (Host / token / Origin), static.ts, sse.ts, router.ts, body.ts (JSON body + zod parse → 400)
      routes/               state.ts, docs.ts (doc, doc/versions, doc/diff, log, diff), runs.ts (run, cancel, open-editor), jira.ts (move, transition, refresh, worklog*), agents.ts (agents, skill), context.ts, report.ts, days-off.ts, pr-branches.ts
      board/                board.ts (+ stale), time.ts, markdown.ts (legacy page only)
      jira/                 rest.ts, mock.ts, script.ts, agent.ts, index.ts (adapterFromEnv)
      runner/               actions.ts, prompt.ts, history.ts, worktree.ts, git.ts, editor.ts, sessions.ts, usage.ts, index.ts (createRunner)
      context/              task-context.ts
      docs/                 doc-history.ts
      agents/               agents.ts, skill-form.ts, pr-branch.ts
      web-build.ts
    test/                   *.test.ts (node:test), ported from monitor/test
  lib/                      stays JS, // @ts-check + JSDoc: hook-event.js, events.js, harness-decl.js, harnesses/*, task-key.js (new, taskKeyFromBranch moved out of board)
  hooks/  doctor.js  install-hooks.js   stay JS, // @ts-check
  test/                     only the tests of the JS modules above
  shared/src/api.ts         zod request schemas (move, transition, worklog, run, cancel, agents, skill, days-off, context refresh)
```

The TS server imports the JS modules (`import { appendEvent } from '../../lib/events.js'`); the JS modules never import TS (hooks run without the flag). `doctor.js` loads the Jira adapter through `require('../server/src/jira/index.ts')` only when `process.features.typescript` is set, else reports `warn` "chạy qua npm run doctor".

## Global rules (every task)
- Port, don't redesign: same function names, same behaviour, same messages (Vietnamese user-facing strings unchanged). Move code with `git mv` first, then edit, so history follows.
- Types: `strict`, `noUncheckedIndexedAccess`. No `any` except at JSON boundaries, where you parse into a typed shape or a zod schema. Types for board/state come from `@work-monitor/shared` when they exist there.
- No new npm dependencies. Never run `npm install`/`npm ci` (the root `node_modules` already has typescript, zod, @types/node). If a workspace needs registering, edit `package.json` `workspaces` and ask the lead to run install.
- Never read `monitor/.env`; never touch port 4317. Do not commit: the lead reviews and commits per task.
- Done for every task = from the repo root: `npm run typecheck`, `npm test`, `npm run e2e`, `npm run demo:check` all green. Report files moved/changed, anything skipped and why.

## Tasks (sequential; each one leaves the board working)

### V0 — Foundation
- `monitor/server/package.json` (`@work-monitor/server`, private, `"type": "module"`, no deps). **Adjusted:** not an npm workspace (root `workspaces` unchanged, no `npm install`). Server code that needs shared types imports them by relative path (`../../shared/src/index.ts`).
- `monitor/server/tsconfig.json`: extends `../../tsconfig.base.json`; `module`/`moduleResolution` `NodeNext`, `noEmit`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `types: ["node"]`, `allowJs` + `checkJs`; include `src`, `test` only in V0 (`../lib`, `../hooks`, `../doctor.js`, `../install-hooks.js` are added in V1, when they get `// @ts-check`).
- Root scripts: a single flag string `node --experimental-strip-types --disable-warning=ExperimentalWarning` used by `start*`, `doctor*`, `dev`, `demo`; `test` = `node:test` over `monitor/test/*.test.js` **and** `monitor/server/test/*.test.ts`, then web, shared; `typecheck` runs web, shared and server. (V0: `monitor/shared` has no tsconfig, so it is skipped until one exists.)
- A placeholder `server/src/main.ts` is not needed yet; just prove `npm run typecheck` covers `monitor/server` (one trivial `src/version.ts` + test is fine).

### V1 — Type-check the JS that stays JS
- `// @ts-check` + JSDoc on `lib/hook-event.js`, `lib/events.js`, `lib/harness-decl.js`, `lib/harnesses/*.js`, `hooks/*.js`, `doctor.js`, `install-hooks.js`. Add a `HarnessAdapter` JSDoc typedef in `lib/harnesses/shared.js` matching docs/07's contract.
- Create `lib/task-key.js` with `taskKeyFromBranch`; `board.js` re-exports it for now.
- Typecheck green with zero `@ts-ignore` (use `@ts-expect-error` with a reason only for real JS dynamism).

### V2 — Leaf modules
`git mv` to `server/src` and convert: `time.js`→`board/time.ts`, `markdown.js`→`board/markdown.ts`, `pr-branch.js`→`agents/pr-branch.ts`, `skill-form.js`→`agents/skill-form.ts`, `agents.js`→`agents/agents.ts`, `web-build.js`→`web-build.ts`, `doc-history.js`→`docs/doc-history.ts`. Port their tests to `server/test/*.test.ts`. `server.js` (still JS, CJS) loads them via `require('./server/src/….ts')` — so `server.js` must be started with the flag from now on (scripts already are since V0; the demo and e2e launchers too).
- `stepEnded` / `shouldPrompt`: move the single implementation to `shared/src/time.ts`; `board/time.ts` and `web/app/src/features/worklog/format.ts` import it; delete the copy.

### V3 — Board, context, Jira
`board.js`→`board/board.ts` (export types `Card`, `Column` aligned with shared), `task-context.js`→`context/task-context.ts`, `jira.js`→`jira/{rest,mock,index}.ts`, `jira-script.js`→`jira/script.ts`, `agent-jira.js`→`jira/agent.ts` with one `JiraAdapter` interface in `jira/index.ts`. Tests ported. docs/08 contract unchanged.

### V4 — Runner, split
`runner.js` (≈850 lines) → `runner/`: `actions.ts` (ACTIONS, REVIEW_TARGETS/INPUTS, suggestAction, reviewTarget), `prompt.ts` (buildPrompt, HEADLESS, jiraLines), `history.ts` (historyBefore, basedOnPairs, writeChangeDiff, OUTPUT_DOC), `worktree.ts` (ensureWorktree, worktrees, worktreeDiff*, copyLocalFiles, diffExcludes), `git.ts` (git, gitAsync), `editor.ts` (editorCommand, editorEnv), `sessions.ts`, `usage.ts` (usageLimit, usage scan), `index.ts` (createRunner, runnerConfigFromEnv → moves to `config.ts` in V5 but keep a re-export). `createRunner` keeps its exact public object. `runner.test.js` split along the same lines.

### V5 — HTTP shell, config, routes
- `config.ts`: all `process.env` reads of the server in one place → typed `Config`; modules receive config, they do not read env (hook-path JS excepted).
- `http/*` + `routes/*` as in the layout; `server.js` logic moves out; `monitor/server.js` becomes the shim (if `!process.features.typescript`, re-spawn `process.execPath` with the flag and the same argv/stdio/env and exit with its code; else `require('./server/src/main.ts')`).
- `shared/src/api.ts`: zod schemas for every POST body; `http/body.ts` parses and answers 400 with the existing Vietnamese message on failure. Web `api/` uses the same types for the bodies it sends.
- Route behaviour, status codes, headers, SSE format and the token / Host / Origin checks are byte-for-byte the same: `server.test.js` → `server/test/*.test.ts` must pass unchanged in its assertions.

### V6 — Tooling scripts
`dev.js`→`server/src/dev.ts`, `demo/start.cjs`→`demo/start.ts`, `demo/seed.cjs`→`demo/seed.ts`, `e2e/prepare-fixtures.cjs`→`.ts` (Playwright and the flag both run TS). Update the Playwright configs' `webServer.command`.

### V7 — Perf item 4 and docs
- Incremental `events.jsonl` reader (keep byte offset; truncate/rotate → restart from 0) behind `readEvents`' current signature, with a test.
- Docs: `AGENTS.md` structure section, `monitor/README.md`, `docs/04-monitor.md`, `docs/06-setup.md`, `monitor/AGENT-SETUP.md` (only if a command changed), mark G5 in the spec as done by v3 with the decisions table above.

## Verification (lead, after each task)
Review the diff for behaviour changes, run the four gates, commit `refactor(monitor): <task> to typescript`. After V7: start the demo board and click through header, card, doc, diff, worklog, agents; `npm run perf` once.
