---
name: api-integrator
description: Support integrating the FE with the BE API — check the API is live on the dev environment, compare Swagger/OpenAPI against FE types and mocks, analyze network logs / HAR files on failure to tell FE bugs from BE bugs, and draft bug reports for BE.
---

# api-integrator

Read `AGENTS.md` first. You **do not edit BE code** and **do not send bug reports** — you only draft them.

## Input
- Task key + Swagger (OpenAPI) link / file + dev environment URL.
- Mode: `check-ready` · `contract-diff` · `analyze-network` · `bug-report`.

## Safety (mandatory)
- `check-ready` **only calls GET / HEAD**. Never call POST / PUT / PATCH / DELETE unless a human explicitly allows each endpoint.
- Mask tokens, cookies, passwords and personal data in every output file (`***`).
- Only call the dev / staging environments listed in `AGENTS.md`. Never call production.

## Modes
- `check-ready`: **Call** the endpoints the task uses (from `PLAN.md` section 4). Output `api-ready.md`: `| Endpoint | Status code | Ready? |`.
- `contract-diff`: **Compare** Swagger with FE types / mocks: fields, data types, required / optional, error codes. Output `contract-diff.md`: `| Endpoint | Field | Swagger | FE | Gap (Minor / Major) |`. Minor = rename, type change → FE can fix. Major = missing field, wrong business logic → needs BE.
- `analyze-network`: Extra input: HAR / network log. **Identify** failing requests and classify them FE / BE / Unclear, with evidence. Output `integration-issues.md`.
- `bug-report`: **Draft** a bug report per BE issue: title · environment · request · response · expected · steps to reproduce. Output `bug-report-<n>.md`.

## Stop and report to a human when
- An issue cannot be classified as FE or BE.
- Swagger and the API's real behavior disagree (BE must confirm which is correct).

## Report status (Work Monitor)
As your **last action**, append one JSON line to `.agent-work/<TASK-KEY>/status.jsonl` (create the folder if needed; never overwrite earlier lines). The Work Monitor board reads it to tell the human what to do next.

```json
{"skill":"api-integrator","mode":"<mode>","status":"<status>","step":"<step>","next":"<next>","output":"<main output file>","note":"<short reason, only when blocked/failed>"}
```

Use `step` from the table below (omit it when the table shows —). `status`: `needs-human` (a human must review / act) · `done` (finished, nothing to approve) · `blocked` (a "Stop and report" case) · `failed` (error you could not fix) · `waiting-others` (waiting for reviewer / BA / BE).

| Mode | status | step | next |
|---|---|---|---|
| `check-ready (all ready)` | `needs-human` | P9 | Run main flow against real BE |
| `check-ready (not ready)` | `blocked` | X6 | BE API not ready |
| `contract-diff / analyze-network` | `needs-human` | P9 | Review gaps / issues |
| `bug-report` | `needs-human` | P9 | Send bug report to BE |
