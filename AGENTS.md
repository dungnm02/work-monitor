# AGENTS.md

## What this repo is
A workspace for redesigning a frontend developer's daily task / code-review workflow with AI agents, and **monitoring that workflow** so a human knows when an AI step is done or needs attention. It is documentation, agent skills, and the Work Monitor app in `monitor/`.

## Structure
- `docs/01-workflow-breakdown.md` — the workflow split into minimal steps (A1…H2, RD1…RI12) with AI-level labels.
- `docs/02-ai-agents.md` — the 10 agents: grouping, automation level, human checkpoints, capabilities.
- `docs/03-workflow-rebuild.md` — the rebuilt flow (P1…P14, R1…R5), proactive / parallel / consolidation / exception routing (X1…X17), feasibility review.
- `docs/07-harness-adapters.md` — how each agent CLI (harness) plugs into the monitor: adapter contract, neutral hook events, status per harness.
- `docs/08-jira-scripts.md` — the `TRACKER=script` contract: three client-written commands (sprint, worklog, transition) with a JSON stdin/stdout contract.
- `docs/09-context-and-versioning.md` — lean agent context (skill by reference, step inputs, context index) and per-task doc version history (git repo in `.agent-work/<KEY>/`, UI version picker).
- `docs/10-architecture.md` — the whole system on one page: high-level and component design, main flows, every contract (ports, harness adapter, status.jsonl, HTTP API, events), storage, and the remaining adapter boundaries.
- `docs/11-external-services.md` — one port (contract) per external service (Jira, Confluence, agent CLI, git, GitHub via gh, editor), no adapter imports another, an architecture test enforces it; S0–S7 done.
- `docs/12-test-scenarios.md` — test scenarios for the 2026-12-05/06 work (doc history, UI, TypeScript server, streamdown, S0–S7) with run rules for a delegated tester; results go to `reports/test-run/REPORT.md`.
- `docs/13-peer-review.md` — peer-review flow and the sub-task description template: required fields per sub-task kind, warnings / blocks, review cards found by name + relates-to link, code review from the PR link via gh in a review worktree, design review from the Confluence link; plan R0–R5.
- `docs/14-readable-docs.md` — readable agent docs: summary ≤120 words first, 4 fixed GitHub alerts, details collapsed under `## Chi tiết`, delta-first re-runs, word budget by size, FE technical sections (component tree, directory tree, types, contract, state, UI states, sequence); board rendering (alerts, collapse, code/diff highlight); plan D0–D6.
- `.agents/skills/<name>/SKILL.md` — the 6 LLM agent skills. **Single source of truth.**
- `.claude/skills` — a junction to `.agents/skills` (git-ignored). Never edit files through it.
- `.claude/agents/implementer.md` — Claude Code subagent (Haiku) that codes a settled change and runs the checks; holds the clean-code rules.
- `docs/15-can-kiem-chung.md` — queue of things coded but not yet checked in a real environment (company Jira/Confluence, real harness). The user's agent reads it and checks the `OPEN` entries.
- New docs go in `docs/`, numbered in stage order (next: `16-...md`).
- `monitor/` — the Work Monitor: board server (`npm start`) in TypeScript under `monitor/server/src` (config, http, routes, board, jira, runner, context, docs, agents, ports, services), run with Node type stripping (`--experimental-strip-types`, Node ≥ 22.12; the npm scripts pass the flag, `monitor/server.js` re-execs itself with it if missing). Server tests: `monitor/server/test/*.test.ts`; hook-path JS (`monitor/hooks/*`, `monitor/lib/*`, `doctor.js`, `install-hooks.js`) stays plain JS with `// @ts-check`, tests for it in `monitor/test/*.test.js`. Claude Code hook, agent runner (headless skills in per-task git worktrees), harness adapters in `monitor/lib/harnesses/` (one file per agent CLI, contract in docs/07-harness-adapters.md), Jira adapters, `npm test`.
- `monitor/web/app/` — the new UI (Vite + React + TypeScript, builds to `monitor/web/dist`); `monitor/e2e/` — Playwright tests (`npm run e2e`).
- npm dependencies are allowed in `monitor/web`, `monitor/e2e`; say why in the commit body when adding one. No CDN. `monitor/hooks/*`, `monitor/lib/hook-event.js`, `monitor/lib/events.js`, `monitor/lib/harnesses/*`, `monitor/lib/harness-decl.js`, `monitor/doctor.js`, `monitor/install-hooks.js` stay plain JS with no dependencies.
- `monitor/AGENT-SETUP.md` — **follow it when asked to set up the monitor on a machine.** Do not guess values, do not work around failures: report them.
- `templates/` — per-FE-repo files (AGENTS.md, CLAUDE.md, `.gemini/settings.json`, `scripts/run-agent.sh`).

## Language
- Talk to the user and write human-facing docs (`README.md`, `docs/*.md`, `templates/README.md`) in **Vietnamese**.
- Write agent-facing files (`SKILL.md`, `AGENTS.md`, prompts inside scripts) in **English**.

## Rules
1. Keep step IDs consistent across docs. Renaming / adding a step in one doc → update every reference (`grep` the ID).
2. Do not install anything (global skills, plugins, packages) unless the user asks. Upgrade the existing skills instead.
3. Edit skills only under `.agents/skills/`. Keep the `name:` in frontmatter equal to the folder name. Keep the section headings and the `## Report status (Work Monitor)` section intact: the board's skill form and status parser rely on them.
4. Prefer the smallest change; do not add tools or files the current step does not need.
5. Unverified facts about third-party tools (harness hooks, CLI flags) must be marked as unverified in docs.
   Also add each one to `docs/15-can-kiem-chung.md` as an `OPEN` entry (what, how to check, expected) in the same commit.
6. Run `npm test` after changing anything under `monitor/`; run `npm run e2e` too when the web UI changed.

## Commit rules
- Format: [Conventional Commits](https://www.conventionalcommits.org/) — `<type>(<scope>): <subject>`
- Types: `docs` (workflow / agent docs) · `feat` (new skill, script, monitor feature) · `fix` · `refactor` · `chore` (config, gitignore)
- Scopes: `workflow` · `agents` · `rebuild` · `skills` · `templates` · `monitor` · `repo`
- Subject: English, imperative, lowercase, no trailing period, ≤ 72 chars. Body (optional): why, not what.
- One logical change per commit. Commit only when the user asks.

Examples:
```
docs(rebuild): add feasibility review section
feat(skills): add status reporting to plan-writer
chore(repo): ignore .agent-work
```
