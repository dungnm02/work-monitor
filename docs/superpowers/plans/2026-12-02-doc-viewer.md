# Plan — Doc viewer: wide mode, table of contents, zoom (opencode coder)

Branch: `feat/doc-viewer` (from `feat/lean-actions`). Web app: `monitor/web/app/src` (React 19 + Tailwind v4 + Radix Dialog). UI text in Vietnamese, code comments in English. Follow `AGENTS.md` and `.claude/agents/implementer.md` clean-code rules. Smallest change; no new npm dependency.

## 1. Wide drawer toggle
- `app/dialog.tsx`: card dialogs (requests with `key`) open as a right drawer, width set in `contentClass`. Add a "wide" state owned by `DialogHost`, persisted in `localStorage` key `wm.drawer.wide` (`'1'` / `'0'`, same try/catch style as `features/diff/index.tsx` MODE_KEY).
- `contentClass(request, wide)`: when `wide` and the request has `key` → `fixed inset-3 z-40 flex flex-col rounded-[20px] border border-line bg-panel text-text shadow-card` (all four sides 12px, any kind). Otherwise unchanged.
- `DrawerHeader`: a button next to the close button, `aria-pressed={wide}`, `aria-label` "Mở rộng" / "Thu nhỏ", class `BTN_GHOST`, text glyph `⤢` / `⤡`.
- Expose `wide` to children through a small React context exported from `app/dialog.tsx` (e.g. `useDrawerWide()`), default `false`.

## 2. Table of contents (doc dialog, wide mode only)
- `features/doc/`: new pure helper `headings(source)` → `{ level: 1|2|3, text, id }[]` for ATX headings `#`..`###` outside fenced code (reuse the fence logic of `sections.ts`; put it in `sections.ts`). `id` = slug: lowercase, strip markdown punctuation, spaces → `-`, keep unicode letters (Vietnamese), de-duplicate with `-2`, `-3`.
- `Markdown.tsx`: h1–h3 get `id` from the same slug function so TOC links match (headings rendered across sections must get the same de-duplicated ids as `headings()` → compute the list once from the full source and assign ids by order).
- `features/doc/index.tsx`: when `useDrawerWide()` is true, layout `grid grid-cols-[240px_minmax(0,1fr)] gap-6`: left `<nav aria-label="Mục lục">` sticky (`sticky top-0 max-h-[calc(100vh-10rem)] overflow-auto`), level-3 entries indented; clicking scrolls the heading into view (`scrollIntoView({ block: 'start' })`, no hash change). Right column: the markdown, prose limited to `max-w-[960px]`. No TOC when not wide or when fewer than 2 headings.

## 3. Zoom for mermaid diagrams and tables
- `Mermaid.tsx` (rendered diagram) and the `table` renderer in `Markdown.tsx`: a small `⤢` button (`aria-label="Phóng to"`) top-right of the block. It opens a nested Radix Dialog (z-50, `fixed inset-3`, overlay) with the same content large, a close button (`aria-label="Đóng"`), and for mermaid `+` / `−` / `100%` zoom buttons (CSS `transform: scale()` with `transform-origin: top left`, scale 0.5–4, step 0.25) inside an `overflow-auto` box. Tables: full width, sticky `thead` (`th` `sticky top-0 bg-panel`).
- Escape closes only the zoom dialog first (Radix nested default).

## Tests
- vitest next to each file: toggle persists to localStorage and changes the content class; `headings()` (levels, fences ignored, Vietnamese slug, duplicates); TOC shows only in wide mode and clicking calls `scrollIntoView`; zoom button opens the overlay and zoom buttons change scale; table zoom.
- e2e: extend `monitor/e2e/doc.spec.ts` — open a doc, click "Mở rộng", see `nav[aria-label="Mục lục"]`, reload, still wide.
- Run: `npm run test -w @work-monitor/web`, `npm run build`, `npm run e2e` (from `monitor/`). All must pass. Do not commit; do not push.
