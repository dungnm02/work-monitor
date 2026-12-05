# Design improvements — plan (from the Opus design critique)

**Source:** `2026-12-06-design-critique.md` (headless Opus, Design plugin skills design-critique + accessibility-review, demo board, 1600/1280, light + dark). `#n` = findings table row, `An` = accessibility item. Paths relative to `monitor/web/app/src/`.

## Global rules (every batch)
- Small, junior-sized changes; no new dependencies; reuse `app/ui.ts` constants (`BTN_*`, `CARD_BTN`, `CARD_GHOST`, `CHIP`, `OVERLAY`, `CloseButton`). To shrink a `BTN_*`, use the `!` modifier like `CARD_BTN`.
- Keep line endings (CRLF) of touched files.
- Behaviour that tests check may change only when the finding asks for it; then update the unit/e2e test in the same batch and say why. Prefer keeping accessible names; when a finding changes a name (e.g. adds the key), update the tests.
- Done = from the repo root `npm run build`, `npm test`, `npm run e2e` green. Never `npm install/ci`, never port 4317, never read `monitor/.env`. The lead commits.
- Corrections to the critique: #23 — `lang="vi"` does not change Chrome's native date format; instead show the chosen date as Vietnamese text next to the input (`toLocaleDateString('vi-VN')`). #2 — the badge label comes from the server (`monitor/lib/time.js` `timeBadge`); only reorder it there if no test asserts the old order, otherwise only allow wrapping.

## Batch D1 — Next action and the card
#1, #13 (merge items per card + rename tag), #14, #2, #3, #4, #29. Files: `features/needs-you/*`, `board/Card.tsx`, `board/DocLinks.tsx`, `board/TimeBadge.tsx`, `features/card/index.tsx`, `features/run/index.tsx` only if CardActions must move, their tests, e2e specs that break. #3: board card shows at most 3 doc chips + "+N tài liệu" opening the drawer's Tài liệu tab; `CardActions` right after PhaseStrip/CardStatus; ContextRefresh and the Editor button move to the drawer overview.

## Batch D2 — Keyboard, focus, dialogs, header, contrast
#5 (focus back to trigger; tab switch keeps focus on the tab), #15, #16, #6 ("Chuyển sang" group in the ⋯ menu using `move()`), #9 (runner chip → Popover button; stale reason shown in the doc tab), #10, #11, #12, #24, #25, A5, A6, A8, A11, A12. Files: `app/dialog.tsx`, `app/*`, `index.css`, `board/Header.tsx`, `board/CapacityBar.tsx`, `board/dnd/*`, `board/Board.tsx`, `features/run/index.tsx` (menu group only), `features/report/*`, `features/agents/*`, `features/doc/index.tsx` (stale reason line only), tests.

## Batch D3 — Doc viewer, diff, worklog, palette, run menu
#7, #8, #17, #18 (versionLabel only; server context writer untouched), #19, #20, #21, #22, #23, #26, #27, #28. Files: `features/doc/*`, `features/diff/*`, `features/worklog/*`, `features/palette/*`, `features/run/index.tsx` (menu labels), `board/Column.tsx`, tests.

## Verify (lead)
After each batch: review diff, `npm test`, `npm run e2e`, commit `feat(monitor): <batch> design improvements`.
