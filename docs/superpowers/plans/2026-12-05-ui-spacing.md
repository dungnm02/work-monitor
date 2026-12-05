# UI spacing fixes — plan

**Source:** `2026-12-05-ui-spacing-audit.md` (62 findings, measured on the demo board at 1600/1280/900 px + dark). Finding IDs (H1, B2, C4, …) refer to that file. Paths are relative to `monitor/web/app/src/`.

## Global rules (every batch)
- Smallest change that fixes the measured problem; Tailwind classes only, no new dependencies.
- Keep every accessible name (button text / `aria-label`), role and visible label text that tests use. Icon-only buttons keep the old text as `aria-label`. If a test must change, change the test in the same batch and say why.
- Do not touch files owned by another batch.
- Done = `npm run build`, `npm test` and `npm run e2e` green from the repo root. Never run `npm install`/`npm ci`. Do not touch port 4317. Do not commit: the lead commits.
- Where the audit offers two fixes, take the first one unless it is clearly bigger.

## Batch U1 — Doc dialog (`features/doc/*`)
E1–E11. Prose capped at ~80ch, tables / pre / mermaid full width; code blocks without the inline-code chip; ⤢ never covers content; TOC aligned + padded; list, blockquote, hr styles; table cell padding; zoom dialog header; version-picker controls; old-version banner.

## Batch U2 — Header, board columns, needs-you tray
H1–H7, B1–B8. Files: `board/Header.tsx`, `board/Column.tsx`, `board/Board.tsx`, `board/Skeleton.tsx`, `board/JiraBanner.tsx`, `board/CapacityBar.tsx`, `App.tsx`, `features/needs-you/*`, `features/days-off/*`. H1: measure the header with a ResizeObserver into a CSS var `--header-h` (fallback 88px) and use it for the tray's sticky offset. Header chips get one inline spec (U3 owns the shared CHIP constant).

## Batch U3 — Card and its chips
C1–C12, D2, G9. Files: `board/Card.tsx`, `board/DocLinks.tsx`, `board/TimeBadge.tsx`, `board/PhaseStrip.tsx`, `board/ContextRefresh.tsx`, `features/run/index.tsx`, `features/card/index.tsx`, `app/ui.ts` (add `CHIP`).

## Batch U4 — Dialogs, drawer shell, forms
D1, D3–D7, F1–F6, G1–G8, G10, G11 and the "Consistency" section. Files: `app/dialog.tsx`, `app/toast.tsx`, `features/{diff,log,worklog,transition,report,agents,skill-editor,activity}/*`, `features/run/RunNoteDialog.tsx`, `features/doc/Zoom.tsx` overlay class only. Add one shared `CloseButton` and one overlay class in `app/ui.ts`/`app/dialog.tsx`.

## Verify (lead)
After each batch: review the diff, `npm test`, `npm run e2e`, commit `fix(monitor): <batch> spacing`. After U4: screenshots on the demo board at 1600 and 900 px, light + dark.
