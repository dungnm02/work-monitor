# Plan — OpenCode ready on the board + diff ignore (multi opencode)

Goal: the board can run every action with the OpenCode harness end to end (shell, verify, sessions, live status), and the Diff tab shows only real code changes. Group B (peer-review diff tab, PR branch, async fetch, e2e rebuild) waits until OpenCode setup passes 100%.

Base: branch `feat/lean-actions`. Each agent works in its own git worktree (`.claude/worktrees/oc-<id>`, branch `oc/<id>`), owns only the files listed, does not commit or push, installs nothing. Agent-facing text English; human docs (`docs/*.md`, `README.md`) Vietnamese. Smallest change. Tests: `node --test monitor/test/*.test.js` (baseline: 3 Windows failures — buildSyncPrompt path, jira script `sleep`, copyLocalFiles CRLF; no new failures), and when web changed `npm run test -w @work-monitor/web` from `monitor/`.

## Shared contract

- Agent config (⚙ Agents, `monitor/lib/agents.js` `saveAgent`) gains an optional string field `agent`: the harness's own agent / profile name (OpenCode `--agent`). Regex `^[A-Za-z0-9._-]{1,64}$` or empty/null. Stored like `model`.
- Runner `start()` puts it on the run: `run.agent` (string or null). Adapters that support it map it; others ignore it.
- `RUNNER_OPENCODE_AUTO=1` (env, default off) → OpenCode adapter adds `--auto`. Documented: `--auto` approves everything not explicitly denied, so the user must keep a `deny` list in the OpenCode config (sample in docs).
- `DIFF_IGNORE` env: comma-separated git pathspec globs to hide from every diff, added to the built-in default `.agent-work`. Parsed into `config.diffIgnore: string[]`.

## Tasks

| # | Owns | Done when |
|---|---|---|
| O1 adapter | `monitor/lib/harnesses/opencode.js`, `monitor/lib/runner.js` (only `harnessCommand`, `start()` runAction line, config env parsing for `RUNNER_OPENCODE_AUTO`), `monitor/test/runner.test.js` (opencode tests only), `docs/07-harness-adapters.md` | (A1) `--auto` when `RUNNER_OPENCODE_AUTO=1`; (A2) `--agent <run.agent>` when set; (A3) sessions: run with `--format json`, read the `ses…` session id from the JSON events after the run, store it, and resume with `-s <id>` next time — follow the adapter contract's `sessions` / `sessionId(output)` idea in docs/07 section 7 point 2; if the JSON stream changes what the log shows, keep the log readable (extract text parts). Verify the real flags and JSON shape with `opencode run --help` and one tiny real run in a temp dir (`opencode run --format json "say hi"`); mark anything not observed as unverified. Tests for each flag + session id parse. Docs 07 table row for OpenCode updated. |
| O2 agents UI | `monitor/lib/agents.js`, `monitor/server.js` (`/api/agents` save only), `monitor/shared/src/state.ts`, `monitor/web/app/src/features/agents/**`, their tests | `agent` field saved/validated (400 with Vietnamese reason on bad value), listed back, editable in ⚙ Agents as input "Agent của harness (tuỳ chọn)" shown for every harness. vitest + node tests green. |
| O3 opencode hook plugin | new `monitor/hooks/opencode-plugin.js` (ESM, plain JS, no deps), `monitor/install-hooks.js`, `monitor/test/install-hooks*.test.js` (new or existing), `monitor/AGENT-SETUP.md` (opencode part) | Plugin maps OpenCode events to the neutral hook events (`prompt`, `waiting`, `stop`) and posts them the same way `monitor/hooks/harness-hook.js` does (read it and `monitor/lib/hook-event.js` first; reuse, do not copy logic). Find real event names from the installed OpenCode (`~/.config/opencode/plugins/caveman/plugin.js` shows the `event` dispatcher pattern; check OpenCode docs / package types). `node monitor/install-hooks.js opencode` copies/links the plugin into `~/.config/opencode/plugins/work-monitor/` idempotently and never touches other plugins. Mark unverified event names in comments and docs. |
| O4 diff ignore | `monitor/lib/runner.js` (only `worktreeDiff`, `worktreeDiffAsync`, `prDiff`, the `action.diff` block in `start()`, config env parsing for `DIFF_IGNORE`), `monitor/test/runner.test.js` (diff tests only), `monitor/.env.example`, `docs/05-agent-runner.md` | Every diff (board Diff tab, `diff.patch` for review, PR diff, `--stat`, untracked list) excludes `.agent-work` plus `DIFF_IGNORE` globs via git pathspec `:(exclude,glob)<pattern>`; untracked files filtered with the same rule. Test with a temp repo: ignored files absent, real changes present. Docs: env line + one sentence on why. |

O1 and O4 both edit `runner.js` in different functions; keep edits inside the listed functions so the merge is clean.

## Integration (main model)
1. Merge `oc/O1..O4` into `feat/lean-actions` (after `feat/doc-viewer`).
2. All tests + `npm run build` + `npm run e2e`.
3. Then OpenCode self-setup run following `monitor/AGENT-SETUP.md`, report pass/fail per step. Group B starts only if it passes.
