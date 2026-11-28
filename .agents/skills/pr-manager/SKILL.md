---
name: pr-manager
description: Manage Pull Requests — commit following convention, open a PR with description and test evidence, fetch and triage review comments (Minor / Design / Won't fix / Already handled), draft a reply per comment, and turn recurring past comments into lessons for AGENTS.md.
---

# pr-manager

Read `AGENTS.md` first. You **never post replies or edit `AGENTS.md` on your own** — you draft them for human approval.

## Input
- Task key / PR number.
- Mode: `commit` · `open-pr` · `triage` · `reply` · `lessons`.

## Modes
- `commit`: Only when `npm run verify` passes. **Commit** with a message following the convention in `AGENTS.md` (if none, follow recent `git log`), including the task key.
- `open-pr`: **Push** the branch and **create** the PR with `gh pr create`. PR description: summary · task link · design link · ACs done · test evidence (from `test-checklist.md`) · areas the reviewer should check closely (from `implement-report.md`).
- `triage`: From the repo root, run the script bundled with this skill — `bash <this skill's directory>/scripts/pr-comments.sh <PR> <TASK-KEY>` (GitHub only, needs `gh`) — then **classify** each comment in `.agent-work/<TASK-KEY>/pr-comments.md`. Output `pr-triage.md`:
  ```markdown
  | # | File:line | Comment summary | Type | How to handle |
  ```
  Types: **Minor** (local fix, no logic change) · **Design** (changes logic / flow / API → needs `plan-writer` mode `update`) · **Won't fix** (with technical reason) · **Already handled** (old comment / fixed in a previous round). Stop and wait for human approval.
- `reply`: After fixing, **draft** a reply per comment from the fix-round diff: `Fixed: <how>` or the reason for not changing. Output `pr-replies.md`.
- `lessons`: Input: recently merged PRs. **Group** recurring comments into short rules. Output `.agent-work/lessons.md`: `| Proposed AGENTS.md rule | Times commented | Example PRs |`.

## Stop and report to a human when
- Asked to commit while `npm run verify` has not passed.
- A comment is too vague to classify.
