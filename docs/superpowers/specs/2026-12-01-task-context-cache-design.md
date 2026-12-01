# Ngữ cảnh task (Jira + Confluence) lấy một lần, dùng chung

## Mục đích

Ở công ty, mỗi lần agent chạy (`requirement-analyzer` và các agent khác) nó lại tự gọi tool Jira và Confluence: đọc description, đọc hết comment, mở từng trang Confluence. Việc này lặp lại ở mọi lần chạy và là phần chậm nhất.

Thay vào đó, board lấy nội dung một lần bằng script, lưu thành file markdown, rồi đưa cho agent. Trên thẻ, các trang Confluence hiện chung hàng với các 📄 doc của agent, mang tên thật của trang, và mở trong popup doc của board.

## Mục tiêu / không làm

- Mục tiêu:
  - Agent đọc file đã lưu thay vì gọi tool.
  - Thẻ hiện `📄 <tên trang>`. Bấm vào mở popup doc ngay, không cần mạng.
  - Link Confluence được lấy từ cả description lẫn comment.
- Không làm:
  - Không tự lấy lại theo giờ.
  - Không phát hiện Jira thay đổi.
  - Không ghi gì lên Jira hay Confluence (chỉ đọc).
  - Adapter `agent` không lấy ngữ cảnh (agent tự đọc như hiện tại).
- Không chấp nhận:
  - Lấy ngữ cảnh làm board chậm hoặc chặn việc poll sprint.
  - Một lần lấy lỗi làm mất bản đã lưu trước đó.

## Các hướng đã cân nhắc

- A — Chỉ lấy link (từ description và comment), agent vẫn tự mở trang. Nhanh để làm, nhưng không bỏ được phần chậm.
- **B — Script trả về cả nội dung, board lưu file, agent đọc file (anh chọn).**
- C — Dùng sync agent hiện có để lấy và lưu. Không cần script mới, nhưng vẫn chậm.

## Script mới: `JIRA_SCRIPT_CONTEXT` (docs/08, mục 4)

- Cùng quy tắc chung với 3 script đã có: chạy qua shell, nhận một JSON trên stdin, exit 0 thì stdout là kết quả, lỗi thì dòng cuối của stderr là lý do, áp dụng `JIRA_SCRIPT_TIMEOUT_SECONDS`.
- Đầu vào: `{ "key": "ABC-101" }`
- Đầu ra:

```json
{
  "key": "ABC-101",
  "description": "markdown hoặc text, giữ mọi URL",
  "comments": [{ "author": "Tên", "created": "2026-11-30T09:12:00+07:00", "body": "markdown hoặc text" }],
  "pages": [{ "title": "Đặc tả màn hình X", "url": "https://.../wiki/...", "content": "markdown hoặc text" }]
}
```

- Script tự tìm link Confluence trong description và comment, rồi lấy nội dung từng trang. Phía công ty hiểu Confluence của mình, board không đoán URL.
- `pages` có thể rỗng. Trang không đọc được thì vẫn có mặt trong danh sách, với `content: null` và `error: "<lý do>"`.
- Giới hạn: mỗi trang tối đa 500 KB (phần thừa bị cắt và ghi chú lại); tối đa 30 trang.

## Adapter

Adapter có thêm một hàm không bắt buộc: `getContext(key) -> { description, comments, pages }`.

- `script`: gọi `JIRA_SCRIPT_CONTEXT`. Thiếu biến môi trường thì không có hàm này: board không lấy ngữ cảnh, và không coi đó là lỗi.
- `rest` (`JIRA_ADAPTER=rest`):
  - Lấy description và comment qua `GET /rest/api/2/issue/<key>?fields=description,comment` (wiki text).
  - Lấy link Confluence trong cả hai bằng regex như `baLinks` hiện có.
  - Lấy nội dung trang qua `GET <wiki-root>/rest/api/content/<id>?expand=body.storage` (hoặc theo `pageId` trong URL), chuyển HTML sang text thô bằng cách bỏ thẻ.
  - Cùng token và base URL với Jira. Chỗ nào chưa kiểm chứng được trên Confluence thật thì ghi rõ "chưa kiểm chứng" (AGENTS.md rule 5).
- `mock`: dữ liệu mẫu cho ABC-101 (1 trang có mermaid, 1 trang lỗi), dùng cho test và e2e.
- `agent`: không có `getContext`.

## Lưu trữ

Thư mục: `~/.work-monitor/context/<KEY>/` (tuỳ chọn ghi đè bằng `WORK_MONITOR_CONTEXT_DIR`, dùng cho test). `<KEY>` phải khớp `KEY_RE`.

- `jira.md`:
  - tiêu đề `# <KEY> — Jira`;
  - mục `## Description`;
  - mục `## Comments`, comment cũ trước, mỗi comment có dòng `### <author> · <created>` rồi đến nội dung.
- Mỗi trang một file `<slug>.md`:
  - `slug` lấy từ tiêu đề, chỉ giữ chữ, số và `-`; trùng tên thì thêm `-2`, `-3`;
  - dòng đầu `# <title>`, dòng sau `Nguồn: <url>`, rồi đến nội dung;
  - trang lỗi thì nội dung là `Không đọc được: <error>`.
- `index.json`: `{ fetchedAt, files: [{ file, title, url|null, error|null }] }`. Đây là thứ board dùng để vẽ thẻ.
- Ghi an toàn:
  - ghi vào thư mục tạm cạnh đó;
  - đổi tên thư mục cũ sang tên phụ, đổi tên thư mục mới vào chỗ, rồi xoá thư mục cũ;
  - lần lấy lỗi thì thư mục cũ giữ nguyên;
  - có một khoảnh khắc ngắn không có thư mục: runner chép đúng lúc đó thì bỏ qua và ghi warning, chấp nhận được.

## Khi nào lấy

- Sau mỗi lần poll sprint, mỗi **thẻ trên board** (đúng key của thẻ, kể cả thẻ review — agent chạy theo key đó) chưa ở cột Done, chưa có `index.json` và chưa lỗi trong lần chạy server này được xếp vào hàng đợi. Thứ tự: thẻ ở cột you, ai, doing trước, rồi các cột còn lại. *(Quyết định của builder-check: mỗi thẻ có ngữ cảnh riêng theo key của nó; Done bị bỏ qua.)*
- Bấm **↻ Tài liệu** trên thẻ (`POST /api/context/refresh { key }`) thì lấy lại ngay. Nút có token như mọi POST khác.
- Hàng đợi chạy lần lượt từng task (không song song), chạy nền, không chặn poll sprint hay request khác. Mỗi key chỉ có tối đa một lần lấy đang chạy hoặc đang chờ.
- Kết quả:
  - Script exit 0 thì là `ok`, kể cả khi vài trang có `error`: các trang đó hiện ⚠.
  - Script lỗi thì là `error`. Nếu còn bản cũ, bản cũ vẫn được liệt kê. Nếu không có bản cũ, thẻ không có mục ngữ cảnh nào.
- Lấy lỗi thì nhớ lỗi trong bộ nhớ (trạng thái lỗi được ưu tiên hơn "chưa có `index.json`" khi lọc hàng đợi) và không tự thử lại (chỉ thử lại khi bấm ↻ hoặc khởi động lại server), để một script lỗi không bị gọi liên tục.

### Sub-task pha

- Với thẻ task (`card.type === 'task'`), ngữ cảnh lưu cả các sub-task pha của thẻ (Analyze, Design, Implement, Self test; là `card.phases` mà board đã gắn vào thẻ).
- Board gọi `getContext` một lần cho task cha, rồi mỗi sub-task một lần, tuần tự, mỗi lần một key (đầu vào vẫn là `{ "key" }`, không đổi hợp đồng script). Hàm `gatherContext(getContext, key, subtasks)` trong `lib/task-context.js` gộp kết quả:
  - lỗi của task cha làm cả lần lấy thất bại, bản cũ được giữ (như trước);
  - lỗi của một sub-task được ghi ngay trong mục của sub-task, các phần còn lại vẫn được giữ;
  - `pages` là trang của cha, rồi trang của từng sub-task, bỏ trùng theo `url` (cái đến trước thắng); trang không có `url` luôn được giữ.
- Trong `jira.md`, sau `## Comments` của task cha, mỗi sub-task có mục `## Sub-task <nhãn> · <KEY>` với `### Description` và `### Comments` (comment dùng `####`, cũ trước); sub-task lỗi thì chỉ có dòng `Không lấy được: <lỗi>`.
- Review card và sub-task Fix không đổi: chỉ lấy key của chính nó. Không có sub-task thì nội dung `jira.md` giống hệt trước.
- Runner: dòng ngữ cảnh trong prompt nhắc tới sub-task descriptions/comments.

## Trên board (state + UI)

- `card.docs` có thêm các mục ngữ cảnh: `{ label: <title>, file: 'context/<file>', href: <url>|null, source: 'context' }`. `jira.md` có nhãn `Jira`. Các mục này đứng trước 📄 doc của agent.
  - `DocLinkSchema` trong `shared` thêm `source` (không bắt buộc).
  - Link 📘 BA lấy từ description vẫn giữ khi task chưa có ngữ cảnh. Khi đã có thì ẩn đi, vì ngữ cảnh đã chứa các trang đó (trang không đọc được thì vẫn có mục ⚠ kèm `↗`).
- `card.context`: `{ status: 'none' | 'fetching' | 'ok' | 'error', fetchedAt?, error? }`.
- `/api/doc?key=&file=context/<file>` đọc từ thư mục ngữ cảnh. Kiểm tra giống doc hiện có: chỉ file đang được liệt kê trong `card.docs` mới đọc được, áp giới hạn `DOC_MAX`.
- UI (`board/DocLinks.tsx`):
  - mục ngữ cảnh hiện `📄 <title>`, mở popup doc như các doc khác;
  - nếu có `href` thì kèm một nút nhỏ `↗` mở trang gốc (chỉ http(s));
  - trang lỗi hiện `⚠ <title>`, tooltip là lý do.
- `state.jira.context: boolean` cho biết adapter có `getContext` hay không. Mock luôn có, nên e2e thấy nút.
- Trên thẻ: nút **↻ Tài liệu** chỉ hiện khi `state.jira.context` là true.
  - Khi `fetching` thì hiện `⏳ Đang lấy tài liệu`.
  - Khi `error` thì hiện `⚠ Không lấy được tài liệu: <error>`, kèm thời điểm của bản cũ nếu còn.
- Board cũ (`/legacy`) không cần hiện các mục này.

## Runner và skill

- Trước mỗi lần chạy, runner chép `~/.work-monitor/context/<KEY>/` vào `<worktree>/.agent-work/<KEY>/context/`:
  - ghi đè;
  - bỏ qua nếu chưa có ngữ cảnh;
  - không ném lỗi, sự cố thì ghi warning vào run log, giống `copyLocalFiles`.
- `buildPrompt` thêm một dòng khi có ngữ cảnh: `Jira description, comments and linked Confluence pages (fetched <fetchedAt>) are in .agent-work/<KEY>/context/. Read them instead of calling Jira/Confluence tools; call the tools only for something missing there.`
- Các skill nhắc tới việc đọc Jira hoặc Confluence (`requirement-analyzer` mục Input, và skill nào grep ra được) thêm cùng ý: đọc `.agent-work/<KEY>/context/` trước. Không đổi heading, không đổi mục `## Report status (Work Monitor)`.

## Kiểm thử

- Adapter script: đúng định dạng thì đọc được; sai định dạng hoặc timeout thì lỗi rõ ràng; thiếu biến thì không có `getContext`.
- Lưu trữ:
  - slug trùng tên;
  - cắt trang 500 KB;
  - lỗi giữa chừng không mất bản cũ;
  - key xấu (`../`) bị từ chối.
- Hàng đợi:
  - một key không chạy hai lần cùng lúc;
  - task mới được lấy sau poll;
  - lỗi không tự thử lại.
- Server: `/api/doc` với `context/...` chỉ đọc được file đang liệt kê; chặn traversal; `POST /api/context/refresh` cần token.
- Runner: chép vào worktree; prompt có dòng ngữ cảnh khi có, không có khi không.
- Web (Vitest): DocLinks hiện tên, `↗`, ⚠; nút ↻ gọi đúng API.
- E2e (mock): ABC-101 có `📄 Jira` và trang mẫu; mở popup thấy nội dung và sơ đồ mermaid; bấm ↻ thì thấy ⏳ rồi xong.

## Để builder tự quyết

- Tên file và module cụ thể. Gợi ý: `lib/task-context.js` cho lưu trữ và hàng đợi, `getContext` đặt trong từng adapter.
- Cách chuyển HTML sang text cho adapter REST: thuần JS, không thêm dependency, vì `lib/*` vẫn là JS thuần cho tới G5.
