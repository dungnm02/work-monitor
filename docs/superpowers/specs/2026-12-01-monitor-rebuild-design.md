# Thiết kế: viết lại Work Monitor bằng stack hiện đại

Ngày: 2026-12-01 · Trạng thái: đã duyệt

## Mục đích và lý do

Work Monitor (`monitor/`) đã lớn: `web/index.html` 1143 dòng JS/CSS viết tay trong một file, `server.js` 465 dòng với router tự viết, tổng khoảng 3400 dòng. Đến lúc này, việc tự làm tay đang gây ra lỗi và làm chậm:

- **Lỗi race ở popup.** Doc, Log, Diff và Báo cáo dùng chung một `<dialog>` nhưng không có chỗ quản lý trạng thái chung. Playwright đã tái hiện: mở review rồi Esc ngay, sau đó bấm Báo cáo, popup hiện nội dung review dưới tiêu đề Báo cáo (10/10 lần).
- **Chậm.**
  - Diff 430 KB sinh ra 4 MB HTML (diff2html, 2 cột, `matching: 'lines'`).
  - Mọi lệnh git chạy kiểu đồng bộ (`execFileSync`), khoá cả server.
  - `/api/doc` và `/api/log` dựng lại toàn bộ board (`state()`) chỉ để kiểm tra tên file hợp lệ.
  - Mỗi cập nhật SSE vẽ lại toàn bộ board.
- **Khó test.** Test cho trang web chỉ kiểm tra cú pháp, không test được hành vi.
- **Tự viết lại cái đã có sẵn.** Ví dụ markdown renderer tự viết, không có list lồng nhau và không có mermaid.

Người dùng chọn hướng C: dùng stack Node/React đầy đủ, chấp nhận `npm install` và bước build. Lý do: còn nhiều chỗ cần cải tiến, và dùng thư viện trong hệ sinh thái Node sẽ giúp rất nhiều.

## Mục tiêu

- Frontend mới: React + TypeScript, có component, quản lý state, và test hành vi.
- Server mới: TypeScript + Fastify, git chạy bất đồng bộ, input được kiểm tra bằng schema dùng chung với web.
- Làm được **mọi thứ** board cũ đang làm (xem "Danh sách tính năng phải giữ").
- Popup nhanh và đúng: không race, diff lớn vẫn mượt, markdown đầy đủ và **render được mermaid**.
- Board luôn dùng được trong suốt quá trình chuyển. Mỗi giai đoạn merge riêng.

## Ngoài phạm vi

- Không thêm tính năng mới ngoài mermaid và các sửa hiệu năng nêu trong spec này.
- Không đổi contract với bên ngoài:
  - event JSON trong `events.jsonl`,
  - contract của các adapter Jira (`mock`, `rest`, `agent`, `script`),
  - format `status.jsonl` của skill,
  - hook của các harness,
  - các file `~/.work-monitor/*`.
- Không đổi skill trong `.agents/skills/`.
- Không đổi luồng nghiệp vụ: WIP, phase, worklog, transition, runner.

## Những điều không được xảy ra

- Ghi lên Jira khi chưa có xác nhận của người dùng. Board đề xuất, người dùng bấm.
- Một ngày làm việc mà không có board chạy được. Board cũ vẫn chạy đến khi bản mới làm được đủ mọi thứ bản cũ làm.
- Hook của harness bị chậm hoặc hỏng vì cần build hay cần dependency. Hook chạy ở mỗi event, nên phải nhẹ.
- Nội dung do agent hoặc Jira viết (markdown, mermaid, description) chạy được script hay mở link không phải http(s) trong board.
- Tải tài nguyên từ CDN: trang đang giữ POST token.
- Server lắng nghe ngoài loopback.

## Các cách đã cân nhắc

| Cách | Đánh đổi | Kết quả |
|---|---|---|
| A. Giữ JS thuần, chia thành ES module | 0 dependency, nhưng vẫn phải tự viết phần cập nhật DOM, dialog và markdown | Bỏ |
| B. Preact + htm để sẵn trong `web/vendor/`, không build | Có component và giữ được "copy là chạy", nhưng không có TypeScript và rất ít thư viện dùng được | Bỏ |
| **C. Vite + React + TS, server Fastify + TS** | Hệ sinh thái đầy đủ. Đổi lại phải `npm ci` và build, và phải viết lại phần lớn code | **Người dùng chọn** |

Trong hướng C, framework UI chọn React thay vì Svelte hay Vue: nhiều thư viện nhất cho diff và markdown, và agent viết React tốt nhất. Người dùng đồng ý.

## Stack

| Lớp | Chọn |
|---|---|
| Runtime | Node ≥ 22.12 (nhà 22.18; công ty ≥ 22.12, người dùng xác nhận). `doctor` báo `fail` nếu Node cũ hơn |
| Ngôn ngữ | TypeScript `strict` |
| Package | npm workspaces ở `package.json` gốc |
| Web | React 19, Vite, TanStack Query, Radix UI (Dialog, DropdownMenu, Tooltip, Popover), Tailwind CSS v4 |
| Markdown | react-markdown + remark-gfm; mermaid (chỉ tải khi file có khối mermaid) |
| Diff | `@git-diff-view/react` (có virtualization) |
| Server | Fastify, `@fastify/static`, zod, execa |
| Test | Vitest, Testing Library, Playwright |
| Lint/format | Biome |

## Cấu trúc thư mục (đích, sau G5)

```
package.json                 workspaces + scripts gốc (giữ tên: start, start:home, start:company, doctor*, test)
monitor/
  shared/                    zod schema + type: BoardState, Card, các request/response API, event
  server/                    Fastify (TS): routes/, jira/, runner/, board/, time/ — chuyển từ server.js + lib/*
  web/                       Vite + React (TS)
    src/app, src/api (Query + SSE), src/features/{board,dialogs,worklog,transition,agents,skill-editor,activity,notify}
  hooks/                     JS thuần (CommonJS), không dependency — giữ nguyên
  lib/hook-event.js, lib/events.js, phần taskKeyFromBranch   JS thuần mà hook dùng — giữ JS (JSDoc + checkJs)
  legacy/                    server.js + web/index.html cũ, đến khi xong G4 thì xoá
  e2e/                       Playwright
```

Các file hook vẫn ở dạng JS, vì hook chạy mà không qua bước build. Server TS import lại chính các module JS đó, nên chỉ có một bản code duy nhất.

## Luồng dữ liệu

```
Jira adapter ─┐
events.jsonl ─┼─► server ─► GET /api/state   (BoardState, kiểm bằng zod)
runner / git ─┘      └────► SSE /api/stream: gửi BoardState đầy đủ như hiện nay
                                   │
web: TanStack Query ◄──────────────┘ setQueryData('state')
     React: Card bọc trong memo, key theo issue key → chỉ thẻ đổi mới vẽ lại
     Popup: mỗi loại một query riêng (doc/log/diff/report), key theo (loại, key, file)
            → đóng popup = huỷ query; response về muộn không ghi đè popup khác (hết lớp lỗi race)
```

## Danh sách tính năng phải giữ (bản mới phải làm đủ, đây là checklist cho G4)

- **Header:** tên sprint, WIP slot/review (vượt giới hạn hoặc đầy), trạng thái kết nối SSE, 🔔 Bật thông báo, ⚙ Agents, 📋 Báo cáo (copy clipboard, nếu không copy được thì hiện để copy tay), ⏳ Tiến trình, ↻ Tải lại sprint (kèm phản hồi khi bấm). ⚠️ chưa kiểm WIP vượt giới hạn (fixture chỉ có trạng thái đầy) và quyền 🔔 thật của trình duyệt
- **Banner lỗi Jira**, trạng thái sync của adapter `agent` (đang sync, số mục đang chờ). ⚠️ fixture mock không có lỗi Jira và không dùng adapter `agent`
- **Cột và thẻ:** ⚠️ xem mục con
  - kéo thả thẻ (`/api/move`), ✅
  - phase strip của sub-task, ✅
  - nhãn bước của người, ✅
  - badge thời gian và capacity, ✅
  - cảnh báo stall/silent, ⚠️ fixture không có run treo hay thẻ bị treo; thông báo chỉ có unit test
  - link BA (Confluence) và 📄 doc của agent, ✅
  - ▶ hành động gợi ý, menu ⋯ Chạy agent (nhóm theo agent, có ↻ tiếp tục phiên và "phiên mới"), ⏹ Huỷ, 📜 Log, 🔀 Diff, 📝 Editor, ⚠️ fixture không có run đang chạy, card có log hay phiên để tiếp tục (⏹, 📜, ↻ và "phiên mới" chỉ unit test)
  - ngày nghỉ (`/api/days-off`). ✅
- **Popup:** ⚠️ xem mục con
  - Doc (markdown + mermaid). ✅
  - Log: tự tải lại mỗi 2 giây, giữ ở cuối nếu đang ở cuối. ⚠️ fixture không có log của card; tự tải mỗi 2 s chỉ unit test
  - Diff: 1 hoặc 2 cột, nhớ lựa chọn trong `localStorage` `wm.diffMode`; có ghi chú "đang chạy" và ghi chú bị cắt bớt. ⚠️ e2e kiểm chế độ cột và nhớ lựa chọn; chưa có diff đang chạy hay bị cắt bớt trong fixture
  - Báo cáo. ✅
- **Worklog:** nháp giờ (`/api/worklog-draft`), chọn sub-task đích, remaining, comment, cảnh báo vượt 1.5×OE, toast nhắc log giờ cuối ngày (bỏ qua theo ngày), trạng thái xếp hàng của adapter `agent`. ⚠️ toast nhắc cuối ngày phụ thuộc giờ thật (chỉ unit test); xếp hàng của adapter `agent` không có trong mock
- **Transition:** đề xuất đổi status sub-task, xác nhận trước khi ghi, kết quả từng mục, các mục đang chờ trong hàng đợi. ⚠️ mục đang chờ trong hàng đợi cần adapter `agent`, mock không có
- **⚙ Agents:** chọn harness, model, bật/tắt cho từng agent; cảnh báo ⚠️ quyền của harness. **✎ Sửa skill:** form có khoá tên, khoá tên mục và mục Report status. ⚠️ cảnh báo quyền harness không hiện: harness trong fixture (claude) giới hạn được quyền
- **Activity panel:** tiến trình đang chạy, xoá các mục đã xong. ✅
- **Thông báo trình duyệt:** chờ người, có thể treo (silent/stall). ⚠️ quyền thông báo thật và thẻ treo không có trong fixture; chỉ unit test
- **Bảo mật:** POST phải có token và Origin hợp lệ, server chỉ lắng nghe 127.0.0.1, không dùng CDN. ✅

## Hiệu năng (sửa trong lúc chuyển)

1. **Diff:** dùng thư viện có virtualization, chỉ vẽ phần đang nhìn thấy. File lớn (lock file, file generated, file chưa track trên 50 KB) thu gọn sẵn, bấm mới mở.
2. **Server:** git chạy bất đồng bộ (execa); `git worktree list` cache 5 giây; mọi lệnh git có timeout.
3. **`/api/doc`, `/api/log`:** kiểm tra hợp lệ dựa trên state đã tính gần nhất, không dựng lại cả board.
4. **`state()`:** đọc `events.jsonl` tăng dần (nhớ offset), không parse lại toàn bộ file mỗi lần.
5. **Mục tiêu đo bằng Playwright, CPU chậm 6 lần, trên máy dev:**
   - mở doc 200 KB đến lúc thấy nội dung: lần mở đầu tiên < 800 ms, các lần sau < 500 ms (người dùng chốt 2026-12-01, sau khi đo: lần đầu 705 ms, các lần sau 234 ms),
   - mở diff 430 KB đến lúc thấy nội dung đầu tiên: < 1 s,
   - một cập nhật SSE chỉ đổi 1 thẻ: chỉ thẻ đó render lại (kiểm bằng React Profiler hoặc bộ đếm trong test).

## Mermaid

- Khối ` ```mermaid ` trong markdown được render thành SVG bằng `mermaid.render()`. Các khối code khác giữ nguyên.
- Dùng `import()` động: chỉ tải khi file có khối mermaid.
- `securityLevel: 'strict'`.
- Theme theo chế độ sáng/tối của board.
- Lỗi cú pháp thì hiện khung báo lỗi kèm code gốc của sơ đồ. Phần còn lại của file vẫn hiển thị.

## Cài đặt và chạy

- **Máy mới:** `npm ci`, rồi `npm run build`. Hướng dẫn nằm trong `monitor/AGENT-SETUP.md` và `docs/06-setup.md`.
- `npm start` và `start:<profile>` chạy server từ bản build.
  - Chưa có `web/dist`: in lỗi rõ ràng kèm lệnh cần chạy, rồi thoát.
  - `doctor` kiểm tra có bản build chưa và bản build có mới hơn mã nguồn không.
- **Dev:** `npm run dev`, chạy Vite (HMR) cùng server ở chế độ watch.
- Tên các script gốc giữ nguyên, để không phải sửa `start-board.bat`, autostart trên Windows và AGENT-SETUP.

## Chạy server, module JS và test (bổ sung sau builder check)

- **Entry point giữ nguyên:**
  - `monitor/server.js` vẫn là file mà `start-board.bat` và các script `start*` gọi.
  - Từ G5 (đã xong bằng refactor v3, xem mục Lộ trình), file này là shim nạp server TS chạy bằng type stripping của Node (không tsup, không `server/dist`).
  - Vì vậy không phải sửa `.bat` và autostart.
- **Build thiếu hoặc cũ:**
  - Thiếu `web/dist` mà đã có `node_modules`: `start` tự chạy `npm run build` một lần, rồi chạy tiếp.
  - Chưa có `node_modules`: in lỗi kèm lệnh `npm ci && npm run build`, rồi thoát.
  - Build cũ hơn mã nguồn (sau `git pull`): **vẫn chạy bản build đang có** và in cảnh báo; `doctor` báo `warn`.
  - Không bao giờ từ chối chạy board chỉ vì build cũ.
- **Giữ JS thuần (CommonJS, không dependency, kiểu kiểm bằng JSDoc + `checkJs`):**
  - mọi thứ mà hook, `install-hooks.js` và `doctor.js` nạp: `hooks/*`, `lib/hook-event.js`, `lib/events.js`, `lib/harnesses/*`, `lib/harness-decl.js`;
  - file mới `lib/task-key.js`: tách `taskKeyFromBranch` ra khỏi `board.js`;
  - chính `doctor.js` và `install-hooks.js`, vì AGENT-SETUP chạy chúng trước khi build.
  - Phần `doctor` cần đến code TS (kiểm Jira qua adapter) nạp từ bản build. Chưa có bản build thì kiểm tra đó báo `warn` "chưa build".
- **Test:**
  - `npm test`: test nhanh, gồm `node:test` cũ, Vitest và Testing Library. Đây là cổng phải xanh sau mọi thay đổi trong `monitor/`.
  - `npm run e2e`: Playwright, chạy race và chức năng.
  - `npm run perf`: đo các mục tiêu hiệu năng, chạy tay trước khi merge G2 và G4. Không nằm trong `npm test`, để tránh test chập chờn.
  - Repo không có CI: "xanh trên Linux và Windows" nghĩa là chạy tay trên máy nhà và máy công ty.
- **Chế độ dev:**
  - Fastify chạy Vite ở middleware mode, cùng một origin và một cổng.
  - Token được chèn vào HTML giống bản chạy thật, và kiểm tra Host/Origin không bị nới lỏng.
  - Bản chạy thật cũng chèn token vào `web/dist/index.html` lúc phục vụ trang, như hiện nay.

## Lộ trình

Mỗi giai đoạn merge riêng. Board luôn chạy được.

| Giai đoạn | Nội dung | Xong khi |
|---|---|---|
| **G0. Nền** | Workspaces, TS, Vite, Vitest, Playwright, Biome. `AGENTS.md`: bỏ quy tắc "không npm dependency", thay bằng quy tắc mới (thêm dependency phải ghi lý do trong commit; không dùng CDN; hook vẫn không có dependency). AGENT-SETUP: thêm `npm ci` và build. Test `node:test` cũ vẫn chạy trong `npm test` | `npm ci && npm run build && npm test` xanh trên Linux và Windows |
| **G1. Board chỉ đọc** | Web mới phục vụ ở `/next` (server cũ phục vụ `web/dist`), dùng API cũ: header, cột, thẻ, phase strip, banner, link doc | `/next` hiện cùng nội dung với `/` trên dữ liệu mock |
| **G2. Popup** | Doc (markdown + mermaid), Log, Diff, Báo cáo. Sửa hiệu năng 1–3. Playwright có test hồi quy cho mọi kịch bản race đã tái hiện | Mọi kịch bản race 0/10 lỗi; đạt các mục tiêu hiệu năng |
| **G3. Form và tương tác** | Kéo thả, worklog, transition, chạy/huỷ agent, ⚙ Agents, ✎ Sửa skill, activity, thông báo, ngày nghỉ, toast nhắc log giờ | Checklist tính năng đã tick đủ trên `/next` |
| **G4. Chuyển hẳn** | `/` phục vụ web mới; board cũ chuyển sang `/legacy` trong 1 tuần dùng thật, sau đó xoá | Người dùng xác nhận đã dùng ở công ty một tuần không cần quay lại `/legacy` |
| **G5. Server TS** | Chuyển `server.js` và `lib/*` sang `monitor/server` (TS, Fastify) từng module; test `node:test` chuyển sang Vitest; sửa hiệu năng 4. Hook và các module JS mà hook dùng giữ nguyên | API khớp `shared/` schema; mọi test cũ đã chuyển và xanh |

**G5 đã xong bằng refactor v3** (V0–V7, 2026-12-05 → 2026-12-06; kế hoạch: `docs/superpowers/plans/2026-12-05-refactor-v3-typescript.md`). Các quyết định khác với G5 gốc:

| Chủ đề | G5 gốc | Thực tế (v3) | Lý do |
|---|---|---|---|
| Chạy TS | tsup build → `server/dist` | Type stripping của Node (`--experimental-strip-types`, Node ≥ 22.6); không có bước build | Không có build để quên hoặc để cũ, không thêm dependency, stack trace trỏ đúng file |
| HTTP | Fastify | Giữ `node:http`, tách thành `http/` và `routes/*.ts` với route table | Fastify là viết lại mọi handler cùng lúc; cách tách giữ cấu trúc mà không đổi hành vi |
| Test | Vitest | Giữ `node:test`, file đổi thành `.test.ts` | Không phải viết lại test, chỉ đổi import |
| Module JS trên đường hook | JS + JSDoc + `checkJs` | Giống kế hoạch: vẫn là JS, có `// @ts-check` | Hook chạy bằng `node` thường, không có flag |

## Những gì người dùng đã quyết

- Chọn hướng C: React + TS cho web, Fastify + TS cho server (G5 nằm trong phạm vi).
- Thêm mermaid vào markdown.
- Máy công ty `npm ci` được từ npm registry công khai và tải được trình duyệt cho Playwright.
- Bỏ bản sửa race trên `index.html` cũ (để ở nhánh `fix/doc-popup-race`, không merge). Lỗi này sẽ được sửa bằng thiết kế mới ở G2.

## Quyết định của tôi (người dùng có thể sửa)

- Dùng Biome thay cho ESLint + Prettier: chỉ một tool, nhanh hơn.
- SSE vẫn gửi toàn bộ state như hiện nay, client nạp thẳng vào cache của Query. Không đổi sang kiểu "chỉ báo có thay đổi rồi client tải lại", để không thêm round trip.
- Board cũ còn chạy ở `/legacy` một tuần sau G4.
- `web/dist` không commit; máy nào cũng phải build.
- Cache `git worktree list` 5 giây; file lớn trong diff tính từ 50 KB.
- Giao diện giữ nguyên chữ tiếng Việt và màu của bản "calm design" hiện tại: chuyển các biến CSS sang theme của Tailwind.

## Phần để builder tự quyết

- Chia component và hook cụ thể, đặt tên file trong `src/features/*`.
- Viết state cục bộ thế nào (React state hay một store nhỏ), miễn server state đi qua Query.
- Chi tiết cấu hình Vite, tsconfig, Biome.
