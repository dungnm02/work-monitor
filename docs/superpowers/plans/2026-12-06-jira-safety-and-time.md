# Plan — An toàn khi ghi Jira và cách tính giờ

**Nguồn:** rà business logic ngày 2026-12-06. Người dùng đã duyệt các mục 1, 2, 4, 5. Mục 3 (đóng task cha khi người khác chưa xong) bị **bác**: task review do chính reviewer tạo và giữ. Người dùng báo thêm một lỗi: giờ log thẳng trên Jira không được board tính vào.

**Làm ở đâu:** nhánh mới `fix/jira-safety`, tạo từ `main` **sau khi** `refactor/services` đã gộp vào. Code đi qua các port của docs/11, ví dụ `IssueTracker`. Mỗi bước là một commit, giao cho opencode (`coder`) làm. Lead review và chạy `npm test`, typecheck, e2e.

## Hiện trạng (để đối chiếu)

| Thứ | Hiện tại | Vấn đề |
|---|---|---|
| Nháp giờ (`board/time.ts` `draftHours`) | Lấy event của **một task** trong ngày, cộng các khoảng cách dưới 30 phút, trừ số phút board đã log hôm đó | (a) chỉ trừ giờ log **qua board**, giờ log thẳng trên Jira không được trừ, nên nháp gợi ý log lại → dễ log trùng. (b) các task tự tính riêng, nên làm xen kẽ thì cùng một khoảng thời gian bị tính cho cả hai |
| "Đã log" trên header (`capacity`) | Tổng `logged` của các thẻ = `timespent` **của riêng task cha**, tính từ đầu task | Không tính giờ log trên sub-task, không phải số của **tuần này** dù đứng cạnh chữ "tuần này" |
| Chip "vượt OE" (`timeBadge`) | `logged` (riêng task cha) + `remaining` | Báo cáo lại dùng `loggedTotal` (gồm sub-task). Hai chỗ lệch nhau |
| Worklog qua agent (công ty) | Xếp vào outbox, ghi event `worklog` ngay | Sync báo `ok:false` vẫn bị coi là xong, nên giờ mất mà không ai biết |
| Chuyển trạng thái | Chọn transition **đầu tiên** cùng nhóm trạng thái (done / in progress) | Có thể chọn nhầm Cancelled, Won't Do, Blocked… |
| Log lại sau lỗi | Không có cơ chế chống trùng | Sync crash giữa chừng, hoặc mạng đứt sau khi Jira đã nhận → log hai lần |

## Bước

### J1: Worklog và transition lỗi phải hiện ra (mục 1)
- Event `worklog` và `transition` do board ghi khi xếp vào outbox sẽ mang thêm `outboxId`.
- Dòng done có `ok:false` thì board đánh dấu lỗi:
  - Thẻ có cờ ⛔ "Log 1.5h vào ABC-101 thất bại: <lý do>".
  - Chip đồng bộ hiện số lỗi.
  - Nháp **trả lại** số giờ đó, vì `draftHours` bỏ qua các worklog đã thất bại.
- Nút **Thử lại** xếp lại đúng nội dung cũ với cùng mã chống trùng (J3). Nút **Bỏ qua** ghi event để không báo lỗi nữa.
- **Test:** done có `ok:false` → có cờ và nháp được trả giờ. Thử lại → có dòng outbox mới. Bỏ qua → hết cờ.

### J2: Chọn transition theo tên trạng thái (mục 2)
- Thêm cấu hình `JIRA_DONE_STATUSES` (mặc định `Done`) và `JIRA_PROGRESS_STATUSES` (mặc định `In Progress`), viết thành danh sách cách nhau bằng dấu phẩy và xếp theo thứ tự ưu tiên.
- Adapter rest chọn transition có `to.name` khớp tên trong danh sách, không phân biệt hoa thường, theo thứ tự ưu tiên. Không khớp tên nào thì **từ chối**, lỗi liệt kê các trạng thái đích có sẵn.
- Prompt sync ở công ty (`buildSyncPrompt`, cả nhánh MCP lẫn nhánh skill) nhận cùng danh sách tên và cùng quy tắc từ chối.
- Thêm các biến mới vào `.env.example` và doctor.
- **Test:** có Done và Cancelled cùng nhóm → chọn Done. Chỉ có Cancelled → lỗi. Có cả In Progress và Blocked → chọn In Progress.

### J3: Chống log trùng (mục 4)
- Mỗi worklog có một mã `wm:<8 hex>`, gắn vào cuối comment dạng `[wm:ab12cd34]`. Log lại thì giữ nguyên mã.
- Adapter rest: trước khi POST, đọc worklog của issue từ đầu ngày được log (`GET /issue/{key}/worklog?startedAfter=…`). Đã có mã đó thì coi như thành công và không POST.
- Prompt sync: trước khi log một dòng outbox, đọc worklog của issue. Thấy mã thì ghi done `ok:true` và không log lại.
- **Test:** mạng đứt sau khi Jira đã nhận, bấm log lại → chỉ có 1 worklog. Dòng outbox chạy lại → không POST lần hai.

### J4: Giờ log thẳng trên Jira là nguồn sự thật (lỗi người dùng báo)
- Port `IssueTracker`: mỗi issue thêm trường `myWorklogs: { started: string; minutes: number; comment?: string }[]`, chỉ gồm worklog của mình từ thứ Hai tuần này.
  - rest: lấy qua `/issue/{key}/worklog?startedAfter=<thứ Hai>`, lọc theo `author.accountId` của mình (`/myself`).
  - agent: `SPRINT_SHAPE` thêm `myWorklogs`.
  - script: hợp đồng (docs/08) thêm trường này, không bắt buộc.
- Nháp theo ngày = giờ hoạt động (J5) **trừ** worklog trên Jira trong ngày đó, gồm cả trên thẻ và các sub-task của thẻ, **cộng** các worklog còn nằm trong outbox chưa sync. Worklog có mã `[wm:]` trùng với một dòng outbox thì không bị trừ hai lần.
- Header đổi thành **"đã log tuần này"** = tổng `myWorklogs` của tuần. Hộp Log ngày hiện thêm cột "đã log trên Jira" cho từng task.
- **Test:** log 2h thẳng trên Jira → nháp ngày đó giảm 2h, header tăng 2h. Log qua board, chưa sync → không bị trừ hai lần.

### J5: Tính nháp trên một dòng thời gian chung (mục 5)
- Lấy mọi event có task trong ngày, sắp theo thời gian. Mỗi khoảng dưới 30 phút giữa hai event liên tiếp gán cho **task của event đứng trước**, vì việc đang làm tiếp diễn cho tới event kế tiếp.
- Tổng nháp trong ngày ≤ thời gian thực có hoạt động.
- Hai agent chạy song song trên hai task: mỗi khoảng chỉ tính một lần, theo task của event đứng trước.
- **Test:** A lúc 9:00, B lúc 9:10, A lúc 9:25 → A được 10 + 0 phút, B được 15 phút, tổng 25 phút, không phải 35.

### J6: Chip giờ tính cả sub-task (lỗi người dùng báo: chip không tính giờ log thủ công)
- **Nguyên nhân:** chip trên thẻ lấy OE, còn lại và đã log của **riêng task cha** (`board.ts` dùng `issue.oe / remaining / logged`). Người dùng log thủ công trên **sub-task** (Implement, Self test…), mà board cũng log mặc định vào đó, nên chip không đổi. Chip vượt OE dùng `logged` riêng của cha, còn báo cáo dùng `loggedTotal`, nên hai chỗ lệch nhau.
- **Cách người dùng làm:** estimate và log giờ **chỉ ở sub-task**; task cha chỉ là vỏ chứa. Vì vậy cờ "thiếu OE" hay hiện trên task cha dù sub-task đã có OE (`timeBadge` chỉ xem `card.oe` của cha).
- **Sửa:** thẻ có sub-task pha → OE, còn lại, đã log = **tổng các sub-task** trong `card.phases`; số riêng của task cha bị bỏ qua. Thẻ không có sub-task pha → dùng số của task cha như hiện tại. Không cần thêm trường Jira nào, nên chạy được với cả rest, script lẫn agent.
  - Chip, cờ vượt OE / không kịp hạn / còn 0h, capacity và báo cáo cùng dùng một hàm `cardTotals(card)`.
  - Cờ "thiếu OE" chỉ hiện khi **tổng OE của sub-task** = 0; nếu chỉ vài sub-task thiếu OE thì cờ ghi rõ sub-task nào.
- Phần "tuần này" lấy từ J4.
- **Lưu ý cho người dùng:** log thủ công trên Jira thì board chỉ thấy sau lượt poll kế tiếp (rest: 5 phút) hoặc sau lượt sync (agent, công ty). Bấm "Tải lại sprint" để thấy ngay.
- **Test:** log 2h trên sub-task Implement → chip "đã log" và "còn lại" của thẻ đổi theo, báo cáo ra cùng số. Cha không có OE, sub-task có OE → không còn cờ "thiếu OE". Cha có OE riêng → bị bỏ qua, không cộng hai lần.

## Thứ tự
J2 → J6 → J1 → J3 → J4 → J5. J2 độc lập và nguy hiểm nhất; J6 rẻ và sửa lỗi người dùng đang gặp hằng ngày. J3 tạo mã mà J1 (thử lại) và J4 (chống trừ hai lần) dùng, nên J1 làm phần cờ lỗi trước, phần "Thử lại" dùng mã của J3 khi J3 đã có.

## Chưa kiểm chứng
- Tên trạng thái Done / In Progress trong workflow Jira công ty.
- `startedAfter` của API worklog và quyền đọc worklog trên Jira công ty. Skill trình duyệt ở công ty có đọc được worklog của mình không.
