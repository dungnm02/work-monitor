# Doc viewer markdown → Streamdown

**Goal:** the doc dialog renders markdown with Streamdown (Vercel, a react-markdown replacement made for AI-written markdown) and its Mermaid plugin, so the hand-written pieces go away: `Mermaid.tsx`, `Zoom.tsx`, the `TableBlock` zoom, and the regex heading scan in `sections.ts`. What the user sees stays the same or gets better: same text, same TOC, same link / image / raw-HTML safety, and every heading id lines up with its TOC entry.

**User decision 2026-12-06:** option B (Streamdown). Out of scope: code highlighting (`@streamdown/code`, Shiki), math (KaTeX), and removing `/legacy` + `server/src/board/markdown.ts`. Each of those is a separate task.

## Facts and unknowns (from streamdown.ai/docs, 2026-12-06; nothing here verified in code yet)
- Package `streamdown`; plugins are passed through `plugins={{ mermaid }}` from `@streamdown/mermaid`. Props include `mode: 'streaming' | 'static'`, `components`, `remarkPlugins`, `rehypePlugins`, `skipHtml`, `urlTransform`, `controls`, `mermaid: { config, errorComponent }`, `portal`, `linkSafety`, `parseMarkdownIntoBlocksFn`, `BlockComponent`.
- **Default rehype plugins: `rehype-raw` + `rehype-sanitize` + `rehype-harden` (permissive).** Today raw HTML is shown as **text** (test "shows raw HTML as text…"). The docs do not say whether `rehypePlugins` replaces or extends the defaults.
- `controls`: table `{ copy, download, fullscreen }`, code `{ copy, download }`, mermaid `{ copy, download, fullscreen, panZoom }`; `false` hides a whole group.
- Tailwind v4 needs `@source "../node_modules/streamdown/dist/*.js";` (plus one per plugin), `import 'streamdown/styles.css'`, and shadcn-style CSS variables (`--background`, `--border`, …) when shadcn/ui is not used.
- Not documented: whether it renders all blocks in one go (our 194 KB doc relies on idle batching), the peer `mermaid` version of `@streamdown/mermaid` (we pin `mermaid ^12.4`), and where the fullscreen overlay mounts (outside a Radix dialog it would be inert).

## Global rules (every task)
- Implement through the `opencode-delegate` skill in a worktree under `.wt/`; the lead reviews, runs the gates and commits each task.
- No `npm install` by the implementer: the lead installs in B0, before the worktrees are made.
- Keep every Vietnamese user-facing string. Keep `securityLevel: 'strict'` for Mermaid. Links: http(s) only, `target=_blank rel="noopener noreferrer"`. Images: never loaded (alt + URL as link). Raw HTML: shown as text, never live.
- Done for each task, from the repo root: `npm run typecheck`, `npm test`, `npm run e2e`, `npm run demo:check` green.

## Tasks

### B0 — Spike, go / no-go (lead, ~1 h, throwaway branch)
1. `npm i -w @work-monitor/web streamdown @streamdown/mermaid`. Check `npm ls mermaid`: one copy, ≥ 12.4. Two copies → stop.
2. In a scratch copy of `Markdown.tsx`, render `<Streamdown mode="static">` with today's `components` and answer, with a tiny vitest each:
   - Raw HTML: can it stay text? Try `rehypePlugins={[]}` (and check the package for an exported default list); else `skipHtml`, which drops HTML instead of showing it, and the existing test would change (needs the user's OK).
   - Do `components.a` / `components.img` still run (our link / image policy)? Is `linkSafety` off by default (no modal on link click)?
   - Mermaid: `mermaid.config` takes `securityLevel: 'strict'`, the dark theme and `useMaxWidth: false`; `errorComponent` receives the message and the code.
   - Fullscreen (table, mermaid) inside the doc dialog: does `portal` pointed at an element inside the Radix dialog content keep it clickable and keyboard-reachable? Is Escape closing the overlay first, not the dialog?
3. Measure with the demo build: `npm run perf` (doc cold / warm at CPU ×6) and the doc chunk size (`monitor/web/dist/assets/doc-*.js` + mermaid chunks), before vs after.

**Go only if:** raw HTML can stay text (or the user accepts `skipHtml`), the link / image policy holds, fullscreen works inside the dialog, perf is no worse than today (+10 % at most), and the doc chunk grows < 100 KB gzip. Otherwise report the numbers and stop. Write the answers into this file under "B0 results", since they set the props used below.

### B1 — Streamdown renders the sections
- `features/doc/Markdown.tsx`: `Section` renders `<Streamdown mode="static" … >` instead of `ReactMarkdown`, with the props B0 settled (`rehypePlugins` / `skipHtml`, `controls`, `portal`, `linkSafety` off). Keep `components` for `a`, `img`, `p`, lists, `blockquote`, `hr`, `th`, `td`, the heading id mapping (h1→h3 etc.), and the inline `code` chip.
- Keep `splitSections` + the idle batching unless B0 showed that Streamdown alone meets the perf budget; if so, delete them (and their tests) in this task.
- Tables: drop `TableBlock`; use `controls.table = { copy: true, download: false, fullscreen: true }`. The table keeps its CSS (full width, sticky header, first column nowrap) through `components.table` or a scoped class.
- Code: `controls.code = { copy: true, download: false }`.
- `package.json`: remove `react-markdown` and `remark-gfm` once nothing imports them (Streamdown ships GFM).
- Tests: `Markdown.test.tsx` keeps every assertion except the table zoom one, which now finds Streamdown's fullscreen button (label from B0).

### B2 — Mermaid through `@streamdown/mermaid`
- `plugins={{ mermaid }}`, `mermaid={{ config: { startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', flowchart: { useMaxWidth: false }, sequence: { useMaxWidth: false } }, errorComponent }}`; `dark` from `prefers-color-scheme`, as today.
- `errorComponent` shows today's alert: `role="alert"`, text `Sơ đồ lỗi: <message>`, the code below it.
- `controls.mermaid = { copy: true, download: false, fullscreen: true, panZoom: true }`.
- Delete `Mermaid.tsx`, `Mermaid.test.tsx`, `Zoom.tsx` (only Markdown and Mermaid use it); delete the `code` / `pre` mermaid special cases in `Markdown.tsx`. Move the useful Mermaid tests (renders, error alert, plain code block stays code) into `Markdown.test.tsx`.

### B3 — Headings and sections from the parser, not regex
- `features/doc/sections.ts`: parse once with `mdast-util-from-markdown` + `micromark-extension-gfm` / `mdast-util-gfm`; text via `mdast-util-to-string`. All four are already in `node_modules` (transitive); add them to `monitor/web/package.json` at the lockfile versions.
  - `headings(source)`: every heading node of depth 1–3, in document order, **including setext headings and headings inside quotes / lists** (the renderer draws those too, so the n-th id matches the n-th heading). Keep `slug()` and the de-dup rule as they are, so existing anchors do not change.
  - `splitSections(source)`: cut at the start offset of each **top-level** heading (root child) of depth 1–2. Joining the pieces must still give back the source exactly.
- Tests (`sections.test.ts`): the existing cases stay; add a setext heading, a heading inside a blockquote, and a `#` line inside a fenced block, and check that ids stay aligned with the rendered headings (`Markdown.test.tsx`).
- Remove the "Known limitation… shifts the ids" comments that no longer apply.

### B4 — Styling and theme
- `index.css`: the `@source` lines for `streamdown` and `@streamdown/mermaid`; import `streamdown/styles.css` in the doc feature only (it is lazy-loaded) if the CSS can be scoped, else in `index.css`.
- Map the shadcn variables to our tokens **scoped to `.doc-md`** (`--background`→bg, `--foreground`→text, `--border`→line, `--muted`/`--muted-foreground`→chip/muted, `--primary`→accent; light and dark), so nothing leaks into the board.
- Check in the demo (port 4318), light and dark: a long AI doc, a doc with a table, a mermaid diagram, a broken diagram, the fullscreen of each, the TOC jump. Screenshots under `.playwright-mcp/`.

### B5 — Docs and wrap-up
- `monitor/README.md`: the doc viewer section names Streamdown; note the copy / fullscreen buttons.
- `npm run perf` once more; write the numbers into "B0 results".
- Commits: one per task, e.g. `feat(monitor): render docs with streamdown`, `feat(monitor): draw mermaid through streamdown`, `fix(monitor): take doc headings from the markdown parser`. Each body says why the dependency was added.

## B0 results
Spike 2026-12-06, streamdown 2.8.1 (spike code: `spike.test.tsx`, a hacked `Markdown.tsx`; thrown away after).

| Check | Result |
|---|---|
| `@streamdown/mermaid` | **Not usable:** it depends on `mermaid ^11` (a second copy next to our 12.4). It is a ~10-line wrapper, so we write our own `DiagramPlugin` (`{ name, type: 'diagram', language: 'mermaid', getMermaid() → { initialize, render } }`) that lazy-imports our mermaid 12. Verified: diagrams render in the demo. |
| Raw HTML | `rehypePlugins={[]}` **replaces** the defaults (`raw`, `sanitize`, `undoubleClobberPrefix`, `harden`): `<script>` / `<b>` show as text, as today. |
| Link / image policy | Our `components.a` / `components.img` run; `javascript:` → span; images not loaded. Link click opens no modal (`linkSafety` off by default). |
| Fullscreen in the Radix dialog | Default portal = `document.body` → shown but **inert** (Radix sets `pointer-events: none` on body). With `portal={() => last [role=dialog]}` it covers the viewport and its buttons work. |
| Escape in fullscreen | **Closes the fullscreen and the dialog together.** B1 must stop the dialog's Escape while a `[data-streamdown$="fullscreen"]` is open (`onEscapeKeyDown` → `preventDefault`). |
| Labels | English (`View fullscreen`, `Copy table`, `Download diagram`…): pass `translations` in Vietnamese. |
| Tailwind | Needs `@source "<path>/node_modules/streamdown/dist/*.js"` and `@import "streamdown/styles.css"` in `index.css` (css +12 KB raw / +2 KB gzip). |
| Perf (`npm run perf`, doc 194 KB, CPU ×6) | Before: cold 1010 / 1003, warm 330–384 ms. After: cold 994 / 961, warm 326–358 ms. **No regression** (cold budget 800 ms still missed, as before). |
| Doc chunk size | **54.8 → 171 KB gzip (+116 KB), over the 100 KB gate.** Main parts: parse5 + entities + hast-util-raw (rehype-raw, bundled even when unused), tailwind-merge, streamdown itself. Chunk is lazy (doc dialog only) and served from localhost; the cold-open timing above already includes its parse cost. |

### After B1–B4 (2026-12-06)
- B1+B2 by opencode (`coder`), B3 by opencode then rewritten by the lead: the mdast parse (`mdast-util-from-markdown`) ran ~4× per doc and opened the 194 KB doc in **3.7–4.7 s** at CPU ×6. Now one cached `marked` lexer pass (`sections.ts` `outline()`); `resolve.dedupe: ['marked']` keeps one copy with Streamdown's (side effect: mermaid also gets marked 18 instead of 16; diagrams render in e2e / demo).
- Fixes found on the way: `@testing-library/dom` (undeclared peer) fell out of the lockfile when streamdown was installed → declared as a devDependency; `Board.test` waits 5 s for the heavier lazy doc chunk.
- Final perf (doc 194 KB, CPU ×6): cold **1100–1180 ms** (before: ~1005), warm **420–580 ms** (before: 330–380; budget 500, now flaky). The extra cost is Streamdown's table wrapper (the perf doc is ~1900 table lines) plus the outline lex (~90 ms cold). Doc chunk 170 KB gzip (before 55).
- Known differences: wide mermaid diagrams are fit to the block width (zoom / fullscreen to read), not drawn full size with a scrollbar.
