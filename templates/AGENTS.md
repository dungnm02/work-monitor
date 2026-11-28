# AGENTS.md

> Fill in the `<...>` parts. Keep it short: agents read this file on every run.
> Claude Code reads it via `CLAUDE.md` (`@AGENTS.md`), Gemini CLI via `.gemini/settings.json`, Codex reads it directly.

## Project
- Stack: <React/Vue/Angular, version, state management, UI lib>
- Dev server: `<npm run dev>`
- Required check before reporting done: `npm run verify` (must pass)
- Supported browsers: <Chrome, Edge, Safari...>

## Folder structure
- `<src/features/...>`: <description>
- `<src/shared/...>`: shared code — **do not edit unless PLAN.md says so**
- `<src/api/...>`: API calls — use `<existing httpClient / hook>`, never call fetch directly

## Conventions
- Naming: <PascalCase components, useXxx hooks, ...>
- Styling: <CSS modules / Tailwind / styled-components>
- i18n: <all user-facing text goes through t('...')>
- Tests: <Vitest + Testing Library>, `*.test.tsx` next to the component
- Commit message: <`feat(scope): description [ABC-123]`>

## Docs & environments
- Confluence design template: <link>
- Swagger / OpenAPI: <link>
- Dev / staging environments agents may call: <URL>. **Never call production.**

## Agents / skills
- Workflow skills (requirement-analyzer, plan-writer, code-implementer, code-reviewer, ...) are installed with `npx skills`.
- All files exchanged between agents go to `.agent-work/<TASK-KEY>/` (not committed).

## Rules for agents
1. Only edit files listed in `.agent-work/<TASK-KEY>/PLAN.md`. Need another file → stop and ask.
2. Do not add new dependencies without approval.
3. Reuse existing components / hooks / utils before writing new ones.
4. Never invent APIs: endpoints and fields must come from Swagger / type files.
5. Never delete or skip tests to make them pass.
6. Done = `npm run verify` passes + list of changed files + uncertain points.
