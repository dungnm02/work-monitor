# Work Monitor — Thiết kế

Mục tiêu: **AI xong → bạn biết ngay**, và dùng thời gian chờ AI để làm việc khác **mà không quá tải đầu óc**.

| Quyết định | Giá trị |
|---|---|
| Người dùng | Chỉ mình bạn |
| Hiển thị | Web board chạy local trên laptop công ty (trình duyệt, `localhost`): giao diện mới ở `/`, bản cũ ở `/legacy` trong một tuần |
| Harness hỗ trợ trước | Claude Code |
| Nguồn task | Jira Cloud — sprint hằng tuần, issue giao cho bạn |
| Giới hạn WIP | 2 slot: **2 task**, hoặc **1 task + 1 review** |
| Công cụ | Node có sẵn (server là TypeScript chạy bằng type stripping, Node 22.12+ với cờ `--experimental-strip-types`; các script npm đã có cờ), **không cài thêm dependency** |

---

## 1. Cột của board

Chia theo **ai đang giữ việc**, không chia theo phase.

| Cột | Ý nghĩa | Tính WIP? |
|---|---|---|
| 📋 **Todo** | Task trong sprint, chưa bắt đầu (Jira: To Do) | ❌ |
| 🤖 **AI đang chạy** | Agent đang làm; hiện thời gian đã chạy | ✅ |
| 🙋 **Chờ bạn** | AI xong / cần duyệt / xin quyền / bị kẹt (badge ⛔). Sắp xếp theo ưu tiên | ✅ |
| 👤 **Bạn đang làm** | Việc bạn tự làm (duyệt, self test...) | ✅ |
| ⏳ **Chờ người khác** | Chờ reviewer, BA, BE; hiện thời gian chờ | ❌ |
| ✅ **Xong** | Jira: Done | ❌ |

- **Kẹt (⛔) không có cột riêng** mà là badge trong "Chờ bạn": việc bị kẹt nào cũng cần bạn quyết định, và bớt một cột thì đỡ rối mắt.
- **Ưu tiên trong "Chờ bạn"** (theo bản rebuild): ⛔ kẹt / xin quyền → duyệt phân tích / design / plan / diff → còn lại.

## 2. Luật WIP

- WIP = số thẻ trong **🤖 + 🙋 + 👤**. Task có AI đang chạy **vẫn tính**, vì nó sẽ quay lại đòi bạn xử lý.
- Tối đa **2 slot**, trong đó tối đa **1 thẻ review**.
- Kéo thẻ thứ 3 vào → board **chặn và hiển thị lý do**.
- Thẻ ở ⏳ quay lại (ví dụ reviewer comment xong) khi đã đầy slot → **đứng đầu hàng đợi**, lấy slot trống tiếp theo, không chen ngang việc đang làm.

## 3. Thẻ

| Loại thẻ | Lấy từ Jira khi | Ghi chú |
|---|---|---|
| **Task** | Task Implement trong sprint đang chạy, giao cho bạn | Thẻ chính |
| **Review** | Sub-task Review giao cho bạn, kể cả khi còn To Do | Luồng riêng, xem mục bên dưới |

Task cha có tiêu đề **bắt đầu bằng** "Review" (không có "fix") là task chứa Task Review → ẩn. Task cha chỉ nhắc "review" ở giữa tiêu đề vẫn là thẻ Task.

### Thẻ Review

Thẻ Review là luồng riêng của reviewer, không có các bước của tác giả (Analyze, Design, Implement, Self test). Thẻ hiện ngay từ cột 📋 Todo; không cần chuyển sang In Progress trước.

- Pill trên thẻ: `Review design` (tên sub-task có "design") hoặc `Review code` (còn lại).
- Thẻ Review chỉ có một hành động: **Review** (skill `reviewer`, mode `peer`). Menu không hiện các hành động của thẻ Task.
- Review code: hộp ghi chú có ô **Nhánh PR** (bắt buộc). Board lấy nhánh đó về và đưa diff vào `.agent-work/<KEY>/diff.patch`; chạy trong repo chính, không tạo worktree (docs/05).
- Review design: agent đọc trang design của Task Implement liên kết "relates to" với Task Review cha.
- Đề xuất Jira (chỉ ghi khi bạn bấm **Ghi lên Jira**, như thẻ Task):
  - Khi bắt đầu review (RD2 / RI2): sub-task To Do → In Progress; Task Review cha To Do → In Progress.
  - Khi kéo thẻ sang Xong (RD9b / RI11b, RI12): sub-task chưa Done → Done; khi mọi sub-task Review cùng cha đã Done thì Task Review cha → Done.
- WIP: thẻ Review còn To Do không tính vào giới hạn 1 review.

Nội dung thẻ: mã Jira · tiêu đề · bước hiện tại (P1–P14 / R1–R5 nếu có) · thời gian ở cột hiện tại · badge (⛔, 🔥 xin quyền) · badge thời gian.

**Badge thời gian** (WM-19, chỉ đọc Jira): `còn <remaining>h / OE <oe>h · hạn <thứ>` + lý do quan trọng nhất; rê chuột xem mọi lý do. Theo thứ tự ưu tiên: `quá hạn`, `không kịp hạn` (đỏ) · `vượt OE +N%`, `còn 0h — chưa Done?`, `lẽ ra đã bắt đầu` (vàng) · `thiếu OE (gợi ý ~Nh)`, `hạn rơi vào ngày nghỉ` (thường). Giờ làm/ngày = 8h × 70% = 5,6h. Header có **thanh capacity tuần** (còn lại / capacity còn lại của tuần, cảnh báo khi vượt; đã log tuần này; OE gốc chỉ để tham khảo) và 5 ô tick **ngày nghỉ** T2–T6 của tuần hiện tại. Logic thuần trong `monitor/server/src/board/time.ts`.

Link tài liệu dưới tiêu đề thẻ: `📘 Jira` và `📘 <tên trang>` (viền liền: tài liệu dự án, do người viết) là description, comment và các trang Confluence của task, board lấy một lần qua adapter (`JIRA_SCRIPT_CONTEXT` hoặc REST) và lưu ở `~/.work-monitor/context/<KEY>/`. Với thẻ task, bản lưu còn gồm cả sub-task các pha (Analyze, Design, Implement, Self test) và trang Confluence của chúng. Bấm để xem ngay trên board, `↗` mở trang gốc, `⚠` là trang không đọc được. **↻ Tài liệu** lấy lại. Agent đọc bản này (runner chép vào `.agent-work/<KEY>/context/`) thay vì tự gọi Jira/Confluence. Khi thẻ chưa có bản lưu, `📘 BA` / `BA 1`, `BA 2`… là trang Confluence lấy từ description Jira (mở tab mới); `✦ <file>.md` (viền nét đứt, nền xanh AI: do agent viết, cần kiểm) là file trong `.agent-work/<KEY>/` của repo nơi task chạy gần nhất, bấm để xem chỉ đọc ngay trên board, đã render markdown (WM-24).

### Pha (sub-task) trên thẻ

Task Implement có các sub-task công ty: **Analyze**, **Design**, **Implement**, **Self test**. Thẻ hiện chúng thành một dải chip theo thứ tự pha. Board chỉ đọc Jira khi hiển thị; đổi trạng thái sub-task chỉ xảy ra khi bạn xác nhận một đề xuất (xem dưới):

- ✓ đã Done · ● đang In Progress · ○ chưa bắt đầu. Chip bấm được mở sub-task trên Jira.
- Chip của **pha hiện tại** được tô nổi (viền và màu accent). Dòng `Bước: <tên ngắn> (P7)` nằm ngay dưới dải.
- Nút ⏱ log giờ có ô **Log vào** để chọn Task cha hoặc một sub-task pha; mặc định là sub-task của pha hiện tại. Giờ vẫn ghi vào sub-task đã chọn trên Jira khi bạn bấm Log (mỗi lần log một lần bấm, board không tự ghi Jira).
- ⚠ nếu pha hiện tại chưa In Progress, hoặc một pha trước chưa Done (chỉ để nhắc, không đổi cột).
- **Đề xuất đổi trạng thái**: khi thẻ có đề xuất, thẻ hiện dòng `🔄 Đề xuất Jira: Design → Done · Implement → In Progress` và nút **Xem & xác nhận**. Bảng đề xuất theo từng hành động nằm ở mục **Đề xuất theo luồng Implement** bên dưới. Không có pha hiện tại thì không có đề xuất.
- Hộp xác nhận liệt kê từng thay đổi, đã tick sẵn. Bỏ tick mục không muốn đổi, rồi bấm **Ghi lên Jira**: chỉ lúc này board mới gửi lên Jira (tối đa 10 mục mỗi lần). Board không tự ghi và không có hẹn giờ ghi.
- Nếu có mục lỗi, thông báo đỏ nêu rõ mục nào lỗi và vì sao; mục lỗi có nút **Thử lại** trong ⏳ Tiến trình. Khi không nhận được trả lời (hết thời gian chờ, mất kết nối), không có nút thử lại: Jira có thể đã đổi, hãy kiểm tra Jira trước.
- Với `TRACKER=agent`, nút là **Xếp hàng gửi lên Jira**: thay đổi nằm trong `worklog-outbox.jsonl` và agent gửi ở lần đồng bộ tới. Thẻ chỉ đổi khi sprint được tải lại.
- Sub-task không khớp pha nào, hoặc chứa "fix" (cấu trúc cũ), bị bỏ qua. Sub-task Review là thẻ Review (xem mục Thẻ Review).

Pha hiện tại lấy từ bước (STEP_PHASE trong `monitor/server/src/board/board.ts`), hoặc từ hành động ▶ vừa chạy nếu hành động đó mới hơn bước (ACTION_PHASE). Nếu pha đó không có trên thẻ, lấy pha đầu tiên đang In Progress.

| Bước | Pha |
|---|---|
| P1, P2 | Analyze |
| P3, P4 | Design |
| P7, P8, P9 | Implement |
| P10 | Self test |

P14 và các bước R không thuộc pha nào. P6, P11–P13 là bước cũ — skills không còn ghi, board coi như không có pha. Khi đó dải dùng pha đang In Progress trên Jira.

#### Đề xuất theo luồng Implement

Board đề xuất ngay khi bạn bấm ▶ một hành động, không chờ agent báo bước. Luật này chỉ áp dụng cho thẻ Task (luồng Implement của tác giả); thẻ Review có đề xuất riêng (xem mục Thẻ Review). Board chỉ đề xuất, và chỉ khi bạn bấm **Ghi lên Jira** thì mới ghi.

| Hành động ▶ (id) | Pha hiện tại | Đề xuất |
|---|---|---|
| `analyze` | Analyze | Analyze → In Progress |
| `options`, `design` | Design | Analyze → Done · Design → In Progress |
| `plan`, `implement` | Implement | Analyze, Design → Done (Design: xem luật dưới) · Implement → In Progress |
| `test-checklist` | Self test | Implement → Done · Self test → In Progress |

Luật bổ sung (mỗi mục chỉ xuất hiện khi trạng thái Jira hiện tại đúng như điều kiện, ví dụ Design → In Progress chỉ khi Design đang To Do):

- **Task cha** (cùng thẻ, mục `Task (cha)` trong hộp xác nhận): khi thẻ có pha hiện tại và Task cha còn To Do, đề xuất Task cha → In Progress (đề xuất này xuất hiện sau các sub-task). Board không bao giờ đề xuất Done cho Task cha theo pha.
- **Design → Done** chỉ được đề xuất khi design đã được duyệt: bước P7, pha Self test, hoặc đã chạy `plan` trên thẻ. Lý do: author có thể lập plan khi design chưa chắc (E3, author tự quyết), nên lúc đó Design chưa được coi là xong.
- **Kéo thẻ sang cột Xong** (hoặc Jira đã Done): mọi sub-task pha chưa Done → Done, và Task cha chưa Done → Done (H1–H2).
- Pha đến từ bước (`P…` trong status line) hoặc từ hành động ▶, cái nào mới hơn. Bước của một lần chạy trước không thắng một hành động ▶ mới hơn.
- Thẻ không có pha hiện tại thì không có đề xuất, kể cả cho Task cha.

Chưa làm (để sau):

- **Design → In Review** (D5): cần thêm đích `review` vào hợp đồng transition (script, REST, agent).
- **Self Test → Done** (I6) tự chuyển ngay trước khi mở PR (F1–F3): chờ có hành động mở PR; hiện được gộp vào lúc kéo thẻ sang Xong.
- **Sub-task Fix Review Design / Fix Review Implement**: cấu trúc cũ, đã bỏ khỏi workflow; `JIRA_EXCLUDE_REGEX` vẫn loại nếu Jira còn sót.

Tên pha và regex khớp tên sub-task đổi được bằng `JIRA_PHASES` trong `monitor/.env`, dạng `Nhãn=regex;Nhãn=regex` (mặc định: `Analyze=analy[sz];Design=design;Implement=implement;Self test=self[\s-]?test|integrat`). Regex sai thì bỏ qua và dùng mặc định, server ghi cảnh báo ra console.

## 4. Trạng thái thẻ được quyết định thế nào

**Jira quyết định nhóm lớn, sự kiện local quyết định cột chi tiết:**

| Jira status | Cột |
|---|---|
| To Do | 📋 Todo |
| Done | ✅ Xong |
| Các status còn lại (In Progress, In Review...) | Theo **sự kiện local mới nhất** (bảng dưới); chưa có sự kiện → 👤 Bạn đang làm |

| Sự kiện local | Thẻ chuyển sang |
|---|---|
| Claude Code `UserPromptSubmit` | 🤖 AI đang chạy |
| Claude Code `Stop` | 🙋 Chờ bạn ("AI đã dừng"; nếu lượt này không có status thì giữ bước của status gần nhất: "AI đã dừng · P10 · …") |
| Claude Code `Notification` | 🙋 Chờ bạn + 🔥 ("AI đang xin quyền") — **thông báo ngay** |
| Skill ghi `status.jsonl` (giai đoạn M3) | 🙋 / ⛔ / ✅ kèm bước tiếp theo |
| Bạn kéo thẻ trên board | Cột bạn chọn (👤, ⏳...) |

**Gắn sự kiện với thẻ:** hook nhận `cwd` → lấy tên nhánh git → trích mã task bằng regex `[A-Z][A-Z0-9]+-\d+` (nhánh luôn có mã task, ví dụ `feature/ABC-123-login`). Không phải gõ tay.

### Cảnh báo phiên tương tác treo (`WATCH_STALL_MIN`)

Thẻ ở 🤖 AI đang chạy do hook (bạn gõ lệnh trong terminal, không phải run của board) mà không có tin mới trong `WATCH_STALL_MIN` phút (mặc định 20) thì hiện ⚠ "AI chạy N phút chưa có tin". Đây **chỉ là cảnh báo**: board không dừng được phiên tương tác, bạn vào terminal bấm Esc / Ctrl+C. Không ảnh hưởng cột của thẻ. Run do board chạy có cảnh báo riêng (`RUNNER_SILENT_MIN`, docs/05).

## 5. Kiến trúc

```mermaid
flowchart LR
  J[Jira adapter<br/>mock / REST] -->|poll| SV
  H[Claude Code hooks<br/>monitor/hooks/] -->|append| E[(~/.work-monitor/events.jsonl)]
  S[Skill status.jsonl<br/>M3] -->|append| E
  E -->|watch| SV[Board server<br/>monitor/server/src/main.ts]
  SV -->|SSE| B[Trình duyệt localhost]
  B -->|kéo thẻ| SV
  SV -->|append| E
  B --> N[🔔 Browser Notification]
```

- **Hook chỉ ghi thêm 1 dòng vào file.** Server tắt thì sự kiện không mất; bật lại là đọc tiếp. Hook phải chạy nhanh vì Claude Code chờ hook chạy xong.
- **Log sự kiện chung** ở `~/.work-monitor/events.jsonl`, để gom được mọi repo FE.
- **Thao tác kéo thẻ cũng được ghi thành sự kiện**, nên toàn bộ trạng thái dựng lại được từ log.
- **Thông báo** dùng Notification API của trình duyệt (chạy được trên localhost, không cần cài gì), chỉ bắn khi thẻ **vào cột 🙋**.

Định dạng một sự kiện:

```json
{"ts":"2026-11-29T10:02:11Z","source":"claude-hook","event":"Stop","task":"ABC-123","cwd":"C:/work/fe-app","session":"…"}
```

Sự kiện do board ghi: `move` (kéo thẻ), `days-off` (ngày nghỉ của tuần, không có `task`, dòng mới nhất của tuần thắng), `worklog` (sau khi log vào Jira thành công; `remainingMinutes` khi có set remaining, `reason` = comment khi remaining được set cao hơn mức Jira tự trừ — dùng cho báo cáo estimate) và `transition` (mỗi sub-task đổi trạng thái thành công sau khi xác nhận; `issue` là sub-task, `to` là `indeterminate` hoặc `done`; không đổi cột thẻ):

```json
{"ts":"2026-11-29T10:05:00Z","source":"board","event":"days-off","week":"2026-11-30","days":["2026-12-01"]}
{"ts":"2026-11-29T16:00:00Z","source":"board","event":"worklog","task":"WM-21","date":"2026-11-29","minutes":90,"remainingMinutes":240,"reason":"API đổi format"}
```

## 6. Jira adapter

Một interface chung: `getSprint() → { sprint: {name, start, end}, issues: [{key, title, type, status, parent?}] }`.

Từ WM-19, adapter REST lấy thêm (chỉ đọc) `timeoriginalestimate`, `timeestimate`, `timespent` (giây), `duedate` và Start date (`customfield_10015`, đổi bằng `JIRA_START_FIELD`; **chưa xác minh** id này trên Jira công ty). Mỗi issue thô có thêm `oe`, `remaining`, `logged`, `due`, `start`.

| Adapter | Khi nào | Ghi chú |
|---|---|---|
| **mock** | Ở nhà, phát triển | Đọc `monitor/mock/sprint.json` |
| **rest** | Laptop công ty | Jira Cloud REST API (`/rest/agile/1.0/...`, `/rest/api/3/search`), xác thực bằng **API token cá nhân** (email + token). Không cần MCP, không cần quyền admin |
| *cookie (dự phòng)* | Nếu công ty chặn API token | Gọi cùng REST API bằng cookie phiên đăng nhập của trình duyệt. Mong manh hơn (cookie hết hạn) |

> **Không dùng cách GET trang và lấy dữ liệu từ HTML**: Jira Cloud là ứng dụng một trang, HTML trả về gần như chỉ có khung, dữ liệu được tải sau qua REST API. *(Đánh giá chung, chưa thử trên Jira của công ty.)*
>
> **Chưa xác minh:** công ty có cho phép tạo API token cá nhân không; endpoint cụ thể cần thử trên Jira thật.

## 7. Lộ trình

| Giai đoạn | Nội dung | Kiểm tra được bằng | Trạng thái (2026-11-29) |
|---|---|---|---|
| **M1** | Server + board UI + mock sprint + kéo thẻ + luật WIP | Mở `localhost`, kéo thẻ, thấy bị chặn ở thẻ thứ 3 | ✅ Test + chạy thử server |
| **M2** | Claude Code hooks → events → thẻ tự chuyển cột + browser notification | Chạy Claude Code trong repo có nhánh `ABC-123`, thẻ tự nhảy cột | ✅ Chạy thật `claude -p` trên nhánh `feature/ABC-101-e2e` |
| **M3** | Hợp đồng `status.jsonl` trong 8 skill → thẻ hiện bước tiếp theo (P7, P8...) | Chạy `plan-writer`, thẻ hiện "P7 Duyệt PLAN.md" | ✅ Chạy thật skill `test-assistant` → thẻ hiện `P10` |
| **M4** | Jira REST adapter trên laptop công ty | Board tự tải sprint thật | ✅ Chạy thật với Jira Cloud cá nhân (project `WM`, board scrum); chưa thử Jira công ty |
| Sau | Hook cho Codex / Gemini · thời gian trong từng cột · ghi ngược lên Jira | — | — |

## 8. Câu hỏi còn mở

- [ ] Công ty có cho tạo **Jira API token cá nhân** và chạy server trên localhost không?
- [x] Hook Claude Code cài **global** (`~/.claude/settings.json`) — đã chốt.
- [ ] Mã status Jira thật của team (tên "In Review", "Done"... có thể khác) → cấu hình mapping ở M4.
