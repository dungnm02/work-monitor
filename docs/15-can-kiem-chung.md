# 15 — Cần kiểm chứng

Danh sách những gì đã code nhưng **chưa kiểm chứng trên môi trường thật** (Jira/Confluence công ty, harness thật, máy thật). Test tự động không thay được các mục này.

**Cho agent kiểm tra**
- Làm từng mục có trạng thái `OPEN`, theo cột *Cách kiểm* và so với *Kỳ vọng*.
- Chỉ dùng thao tác đọc trên Jira/Confluence/GitHub. Mục nào cần ghi (log work, chuyển trạng thái, comment) thì hỏi người dùng trước.
- Không in token, email hay dữ liệu nhạy cảm vào file này.
- Kiểm xong, sửa *Trạng thái* thành `PASS`, `FAIL` hoặc `BLOCKED`, ghi ngày và bằng chứng ngắn vào *Kết quả*. `FAIL` thì ghi kết quả thật và bước tái hiện ngắn nhất.
- Không xoá mục. Mục `PASS` giữ lại làm lịch sử.

**Cho người/agent code**: mỗi thay đổi có phần chưa kiểm chứng thì thêm mục vào đây trong cùng commit. ID tăng dần `K1`, `K2`…

| ID | Ngày thêm | Commit | Cần kiểm | Cách kiểm | Kỳ vọng | Trạng thái | Kết quả |
|---|---|---|---|---|---|---|---|
| K1 | 2026-12-08 | 20f316f | JQL lấy sub-task review ngoài sprint (`reviewJql()` trong `monitor/server/src/jira/index.ts`) chạy được trên Jira công ty | Chạy JQL trong ô tìm kiếm nâng cao của Jira, thay ngày bắt đầu sprint hiện tại: `assignee = currentUser() AND issuetype in subTaskIssueTypes() AND summary ~ "review" AND (statusCategory != Done OR statusCategoryChangedDate >= "<YYYY-MM-DD>")` | Không lỗi cú pháp; ra đúng các sub-task review của mình ngoài sprint (chưa Done, hoặc Done từ ngày bắt đầu sprint) | FAIL | 2026-12-08: `statusCategoryChangedDate` chỉ có trên Jira Cloud; Jira công ty dùng `resolved` / `updated`. Đã sửa JQL, kiểm lại ở K5 |
| K2 | 2026-12-08 | 20f316f | Adapter `rest`: endpoint `GET /rest/api/3/search/jql` (phân trang `nextPageToken` / `isLast`) và trường `parent.fields.summary` / `parent.fields.status` có trong kết quả | Với `TRACKER=rest`, mở board, bấm tải lại sprint | Thẻ review ngoài sprint hiện trên board; task cha "Review…" không hiện thành thẻ nhưng vẫn được đề xuất chuyển trạng thái | FAIL | 2026-12-08: không áp dụng cho công ty. Jira công ty chỉ có API v2, phân trang `startAt` / `maxResults`; adapter `rest` (API v3) chỉ dành cho Jira Cloud, công ty dùng adapter `script` |
| K3 | 2026-12-08 | 20f316f | Adapter `agent` (MCP Atlassian): lần sync làm đúng bước 2 mới (search thứ hai bằng JQL review, thêm task cha "Review…") | Với `TRACKER=agent`, bấm sync, mở `sprint.json` agent ghi ra | File có các sub-task review ngoài sprint và task cha của chúng, không trùng key | FAIL | 2026-12-08: không áp dụng cho công ty, công ty chỉ dùng adapter `script` (không dùng `agent`). Kiểm phần script ở K6 |
| K4 | 2026-12-08 | 20f316f | Thẻ review không có OE: log time hoạt động | Mở hộp log time của một thẻ review không có OE, xem nháp (chưa gửi) | Không cảnh báo thiếu OE, OE hiện "—", không bắt nhập remaining. Gửi thật chỉ khi người dùng đồng ý | PASS | 2026-12-08: người dùng xác nhận OK |
| K5 | 2026-12-08 | sau 1e990df | JQL review mới, chỉ dùng trường có trên Jira Server/DC (`reviewJql()` trong `monitor/server/src/jira/index.ts`) | Chạy trong ô tìm kiếm nâng cao của Jira công ty, thay ngày bắt đầu sprint hiện tại: `assignee = currentUser() AND issuetype in subTaskIssueTypes() AND summary ~ "review" AND (statusCategory != Done OR resolved >= "<YYYY-MM-DD>" OR updated >= "<YYYY-MM-DD>")` | Không lỗi cú pháp; ra các sub-task review của mình ngoài sprint: chưa Done, hoặc Done từ ngày bắt đầu sprint (có thể kèm vài thẻ Done được sửa sau ngày đó: chấp nhận được) | OPEN | |
| K6 | 2026-12-08 | sau 1e990df | Script sprint của công ty (`JIRA_SCRIPT_SPRINT`) trả thêm sub-task review ngoài sprint và task cha "Review…" theo hợp đồng docs/08 §1 | Chạy script sprint (chỉ đọc), xem JSON in ra; rồi mở board với `TRACKER=script` | JSON có các sub-task review ngoài sprint (không có `oe`) và task cha "Review…", không trùng key; board hiện thẻ review, task cha không thành thẻ | OPEN | |
