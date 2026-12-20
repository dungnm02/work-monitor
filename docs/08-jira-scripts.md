# Jira qua script (`TRACKER=script`)

Ngày: 2026-12-01 · Thiết kế: [superpowers/specs/2026-12-01-jira-script-adapter-design.md](superpowers/specs/2026-12-01-jira-script-adapter-design.md)

## Mục đích

Ở công ty, adapter `agent` chạy skill Jira qua browser nên **rất chậm**. Chế độ `script` cho phép gọi thẳng một script để đọc sprint, log work và chuyển status. Monitor **chỉ định nghĩa contract và gọi script**. Script do bạn tự viết, bằng ngôn ngữ và cách vào Jira nào cũng được. Repo này không chứa script Jira của công ty.

Chế độ này chạy như `rest`: không có hàng đợi (`queued`) và không có bước đồng bộ (`sync`). Thao tác ghi chạy **ngay** khi bạn bấm xác nhận trên board.

## Cấu hình

Thêm vào `monitor/.env` hoặc `monitor/profiles/<profile>.env`:

```
TRACKER=script
JIRA_SCRIPT_SPRINT=node C:\jira\get-sprint.js
JIRA_SCRIPT_WORKLOG=python C:\jira\log-work.py
JIRA_SCRIPT_TRANSITION=powershell -File C:\jira\transition.ps1
# Tuỳ chọn: lấy ngữ cảnh task (mục 4). Không khai báo thì board không lấy ngữ cảnh
# JIRA_SCRIPT_CONTEXT=node C:\jira\get-context.js
# Tuỳ chọn: nguồn tài liệu cho các link trong description/comment (mục 5).
# Mặc định: confluence-rest khi TRACKER=rest; script khi có DOCS_SCRIPT_PAGE; ngược lại none.
# DOCS=script
# DOCS_SCRIPT_PAGE=node C:\jira\get-page.js
# Tuỳ chọn: thời gian tối đa cho một lần gọi (giây), mặc định 60
# JIRA_SCRIPT_TIMEOUT_SECONDS=60
```

- Mỗi giá trị là **một dòng lệnh đầy đủ**, có thể kèm interpreter và đối số. Lệnh chạy qua shell của hệ điều hành: `cmd` trên Windows, `sh` trên Linux/macOS. Nếu đường dẫn có dấu cách, hãy đặt trong dấu ngoặc kép.
- Thiếu biến của thao tác nào thì chỉ thao tác đó lỗi, với thông báo `Chưa cấu hình JIRA_SCRIPT_…`. Ví dụ chỉ khai báo `JIRA_SCRIPT_SPRINT` thì board đọc được sprint, còn log work và chuyển status báo lỗi.
- Monitor truyền nguyên biến môi trường của nó cho script. Token, URL… do script tự đọc. Monitor không biết và không cần biết.

## Quy tắc chung cho mọi script

| | Quy tắc |
|---|---|
| Đầu vào | Đúng **một** object JSON (UTF-8) qua stdin, sau đó stdin đóng |
| Đầu ra | Thành công: exit `0`. Script lấy sprint phải in JSON ra stdout. Script ghi có thể in gì ra stdout/stderr, monitor bỏ qua |
| Lỗi | Exit khác `0`. **Dòng không rỗng cuối cùng của stderr** là thông báo hiện trên board, cắt còn 300 ký tự. Nếu stderr rỗng thì hiện `Script lỗi (exit N)` |
| Timeout | Quá `JIRA_SCRIPT_TIMEOUT_SECONDS` (mặc định 60) thì monitor dừng script cùng mọi process con của nó và báo `Script quá N giây, đã dừng`. Script ghi có thể đã gửi lên Jira trước khi bị dừng: kiểm tra Jira trước khi bấm lại |
| Lặp lại | Monitor gọi mỗi thao tác ghi **một lần**, không tự thử lại. Script không cần tự xử lý gọi trùng |

## 1. Lấy sprint: `JIRA_SCRIPT_SPRINT`

Đầu vào: `{}`

Đầu ra (stdout): sprint đang chạy và mọi issue trong đó được giao cho bạn, kể cả sub-task. Shape giống hệt file sprint của adapter `agent`:

```json
{
  "sprint": { "name": "Sprint 12", "start": "2026-11-30T00:00:00Z", "end": "2026-12-11T23:59:59Z" },
  "issues": [
    { "key": "ABC-101", "summary": "title", "subtask": false, "statusCategory": "new | indeterminate | done",
      "parentKey": null, "url": "https://jira.example/browse/ABC-101", "description": "plain text, giữ mọi URL",
      "links": [{ "type": "Relates", "key": "ABC-095" }],
      "oe": 28800, "remaining": 10800, "logged": 21600, "loggedTotal": 21600, "due": "2026-12-03", "start": "2026-11-30",
      "myWorklogs": [{ "started": "2026-12-01T09:00:00.000+0700", "minutes": 30, "comment": "worklog text" }] },
    { "key": "ABC-110", "summary": "Review ABC-090 Upload avatar", "subtask": false, "statusCategory": "indeterminate",
      "parentKey": null, "url": "https://jira.example/browse/ABC-110", "description": "plain text, giữ mọi URL",
      "links": [{ "type": "Relates", "key": "ABC-090" }] }
  ],
  "related": [
    { "key": "ABC-090", "summary": "Implement upload avatar", "subtask": false, "statusCategory": "indeterminate",
      "parentKey": null, "description": "plain text, giữ mọi URL" },
    { "key": "ABC-091", "summary": "Analyze upload avatar", "subtask": true, "statusCategory": "done",
      "parentKey": "ABC-090", "description": "*What needs to be done:* …\n*Why it must be done:* …\n*Analyze:* …" }
  ]
}
```

- Thời gian tính bằng **giây**. Ngày theo dạng `YYYY-MM-DD`. Trường nào không đọc được thì để `null`.
- `links` (không bắt buộc, mặc định `[]`): mọi liên kết issue của issue đó, cả hai chiều. Mỗi phần tử có `type` là tên loại liên kết trên Jira (ví dụ `Relates`) và `key` là issue còn lại. Phần tử thiếu `type` hoặc `key` bị bỏ; `links` sai kiểu thành `[]`. Monitor không bao giờ lỗi vì `links`.
- **Task cha "Review…" phải có `links`:** với mỗi sub-task review, script phải trả task cha "Review…" kèm `links`, kể cả khi sub-task đã nằm trong sprint mà task cha thì không. Sub-task review không cần `links`; board chỉ đọc `links` của task cha và lấy liên kết relates **đầu tiên** trên task cha, bỏ qua liên kết trỏ lại chính task cha hoặc sub-task review đó (bất kể trỏ tới issue nào khác).
- `related` (không bắt buộc, mặc định `[]`): mảng cùng shape với issue, gồm task implement được liên kết và các sub-task pha của nó (Analyze, Design, Implement, Self test). Lấy issue đích của liên kết relates **đầu tiên** trên task cha "Review…" (bỏ qua liên kết trỏ lại chính task cha hoặc sub-task review đó, bất kể trỏ tới issue nào khác), rồi lấy issue đó và các sub-task có `parent = <KEY>` (gợi ý cho Jira Server/DC: JQL `parent = <KEY>`). `related` **không bao giờ thành thẻ**; board chỉ dùng các mục What/Why/Analyze trong description của sub-task Analyze trong `related` (không dùng description của chính task implement) để dựng `implement-task.md` cho review code/design. Thêm nữa, khi cấu hình `JIRA_SCRIPT_CONTEXT`, bộ nhớ đệm `context/` của thẻ review cũng gom các key trong cây task implement được liên kết (description/comment của task implement, sub-task và trang Confluence được liên kết) dưới các mục `## Related` trong `context/jira.md`. Thiếu hoặc sai kiểu thì thành `[]`; phần tử sai định dạng bị bỏ giống `issues`. Script hiện có cần thêm `links` trên task cha và `related` có sub-task Analyze mới dựng được `implement-task.md`.
- `myWorklogs` **không bắt buộc**: worklog của **chính bạn** từ thứ Hai tuần này. `started` giữ nguyên định dạng worklog của Jira (có offset), `minutes` là số phút đã log, `comment` là nội dung worklog **giữ nguyên** (kể cả mã `[wm:...]` nếu có). Không có thì `[]` hoặc bỏ trường. Board trừ các phút này khỏi giờ nháp của ngày tương ứng, nên script nên trả đủ; sai định dạng thì từng worklog bị bỏ.
- **Sub-task review ngoài sprint:** script cũng trả sub-task review được giao cho bạn nhưng không nằm trong sprint (tên khớp `JIRA_REVIEW_REGEX`, mặc định `\breview\b`, và không khớp `JIRA_EXCLUDE_REGEX`, mặc định `fix`): mọi cái chưa Done, cộng những cái đã Done kể từ ngày bắt đầu sprint, cùng task cha nếu tên cha khớp `JIRA_PARENT_REVIEW_REGEX` (mặc định `^review`). Thẻ review không có OE, nên chỉ có `remaining`, `logged` và `myWorklogs` (nếu có). Truy vấn gợi ý cho Jira Server/DC (API v2, phân trang `startAt` / `maxResults`; không dùng trường `statusCategoryChangedDate` của Cloud), xem docs/13 §4: `assignee = currentUser() AND issuetype in subTaskIssueTypes() AND summary ~ "review" AND (statusCategory != Done OR resolved >= "<ngày bắt đầu sprint>" OR updated >= "<ngày bắt đầu sprint>")`. Board phân loại thẻ review bằng `JIRA_REVIEW_REGEX` (mặc định `\breview\b`, loại trừ bởi `JIRA_EXCLUDE_REGEX`); truy vấn gợi ý trên dành cho quy tắc mặc định, nên script dùng regex tuỳ chỉnh cần áp dụng cùng quy tắc đó (regex đơn giản có thể thành `summary ~ "<cụm từ>"`, regex phức tạp thì lọc lại kết quả trong script). Issue đã có trong sprint thì không lặp lại.
- Không có sprint đang chạy thì trả `{ "sprint": null, "issues": [<sub-task review chưa Done>] }`: `sprint` là `null`, và chỉ các sub-task review còn mở được trả về.
- Monitor lọc kết quả như adapter `agent`: bỏ issue không có `key`, trường sai kiểu thành `null`.
- Stdout không phải JSON, hoặc không có mảng `issues`, thì monitor báo `Script sprint trả về sai định dạng` và board giữ sprint đọc được lần trước.

## 2. Log work: `JIRA_SCRIPT_WORKLOG`

Đầu vào:

```json
{ "key": "ABC-102", "minutes": 90, "started": "2026-12-01T09:00:00.000+0700",
  "comment": "text, có thể rỗng", "remainingMinutes": 120 }
```

- `started` theo định dạng worklog của Jira (`jiraStarted` trong `monitor/lib/time.js`).
- `remainingMinutes`: khác `null` thì đặt Remaining bằng số phút đó. Bằng `null` thì để Jira tự trừ (tương đương `adjustEstimate=auto`).

## 3. Chuyển status: `JIRA_SCRIPT_TRANSITION`

Đầu vào:

```json
{ "key": "ABC-103", "to": "indeterminate" }
```

- `to` là `"indeterminate"` (In Progress) hoặc `"done"` (Done). Script nhận `to`, không nhận tên trạng thái: tự chọn transition có **status đích theo tên**, so tên không phân biệt hoa thường, không lấy transition đầu tiên cùng nhóm (nhóm Done có thể chứa Cancelled, Closed; nhóm In Progress có thể chứa Blocked, In Review).
- Monitor truyền nguyên môi trường (mục "Quy tắc chung cho mọi script") nên script đọc được hai biến danh sách của board: `JIRA_DONE_STATUSES` (mặc định `Done`) và `JIRA_PROGRESS_STATUSES` (mặc định `In Progress`), cách nhau bằng dấu phẩy, thứ tự ưu tiên. Biến trống thì dùng mặc định đó.
- Không có transition khớp tên nào trong danh sách ưu tiên thì exit khác `0`, kèm lý do ở dòng cuối stderr.

## 4. Ngữ cảnh task: `JIRA_SCRIPT_CONTEXT` (tuỳ chọn)

Board lấy một lần nội dung của mỗi thẻ, lưu thành file markdown trong `~/.work-monitor/context/<KEY>/`, rồi đưa cho agent đọc thay vì tự gọi Jira. Với thẻ task, board gọi script cho task cha và từng sub-task pha, mỗi lần một key. Biến này **không bắt buộc**: không khai báo thì board không lấy ngữ cảnh và không báo lỗi.

Script chỉ trả **phần issue**. Board tự tìm mọi link `http(s)` trong description và comment, rồi hỏi nguồn tài liệu (mục 5) để lấy từng trang.

Đầu vào: `{ "key": "ABC-101" }`

Đầu ra (stdout):

```json
{
  "key": "ABC-101",
  "description": "markdown hoặc text, giữ mọi URL",
  "comments": [{ "author": "Tên", "created": "2026-11-30T09:12:00+07:00", "body": "markdown hoặc text" }]
}
```

- `description` là chuỗi hoặc `null`. `comments` là mảng, có thể rỗng.
- **Không còn `pages`.** Script còn trả `pages` thì board báo `Script context: "pages" đã chuyển sang DOCS_SCRIPT_PAGE (docs/08 mục 4)` và giữ bản đã lưu. Chuyển phần lấy trang sang mục 5.
- Stdout không phải JSON, thiếu `comments`, hoặc `description` sai kiểu, thì board báo `Script context trả về sai định dạng`. Bản đã lưu trước đó vẫn được giữ.
- Board chỉ đọc. Script không được ghi gì lên Jira.
- Lấy ngữ cảnh chạy nền, từng task một, sau mỗi lần đọc sprint. Lỗi của một task không chặn các task khác và không tự thử lại; bấm **↻ Tài liệu** trên thẻ để lấy lại.

## 5. Trang tài liệu: `DOCS_SCRIPT_PAGE` (tuỳ chọn)

Khi `DOCS=script`, board gọi lệnh này để đọc một trang tài liệu (thường là Confluence) được link trong description hoặc comment. Script quyết định URL nào đọc được; board đưa mọi link `http(s)` và bỏ qua trang script báo lỗi.

Đầu vào: `{ "url": "https://.../wiki/..." }`

Đầu ra (stdout):

```json
{ "title": "Đặc tả màn hình X", "markdown": "nội dung trang" }
```

- `title` là chuỗi hoặc `null`; `null` thì board lấy URL làm tên. `markdown` là chuỗi, có thể rỗng.
- Trang không đọc được (không có quyền, bị xoá…): exit khác `0`, dòng cuối stderr là lý do. Board vẫn lưu trang đó dưới URL của nó, với ⚠ kèm lý do. Không tự thử lại.
- Stdout không phải JSON, hoặc `title`/`markdown` sai kiểu, thì board báo `Script trang trả về sai định dạng`.
- Mỗi URL được gọi **một lần** cho mỗi task (gộp cả sub-task). Timeout dùng chung `JIRA_SCRIPT_TIMEOUT_SECONDS`.
- Giới hạn: mỗi trang tối đa 500 000 ký tự (phần thừa bị cắt, board ghi chú lại); tối đa 30 trang mỗi task (trang thừa bị bỏ và ghi chú trong `jira.md`).

Với Confluence Cloud, dùng `DOCS=confluence-rest` thay cho script; khi đó `CONFLUENCE_BASE_URL` / `CONFLUENCE_EMAIL` / `CONFLUENCE_TOKEN` mặc định lấy theo `JIRA_*`.

## Ví dụ: `get-sprint.js` (chỉ minh hoạ I/O)

Skeleton này chỉ cho thấy cách đọc stdin và in stdout đúng shape. Nó không gọi Jira:

```js
// get-sprint.js — đọc stdin (JSON), in JSON ra stdout
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  // Chỗ này: gọi Jira bằng cách của bạn (token đọc từ biến môi trường)
  const result = { sprint: null, issues: [] };
  process.stdout.write(JSON.stringify(result));
});
```

Lỗi thì ghi một dòng ra stderr rồi thoát khác `0`:

```js
process.stderr.write('Không đăng nhập được Jira\n');
process.exit(1);
```

## Kiểm tra

- `npm run doctor` (hoặc `doctor:<profile>`) chạy thử lệnh `JIRA_SCRIPT_SPRINT`. Lỗi hiện ở dòng Jira kèm gợi ý.
- Chạy thử lệnh trong terminal trước: `echo {} | <lệnh JIRA_SCRIPT_SPRINT>` rồi kiểm tra stdout có JSON đúng shape.
- Với ngữ cảnh: `echo {"key":"ABC-101"} | <lệnh JIRA_SCRIPT_CONTEXT>` rồi kiểm tra stdout có `description` và `comments`, không có `pages`.
- Với trang tài liệu: `echo {"url":"https://..."} | <lệnh DOCS_SCRIPT_PAGE>` rồi kiểm tra stdout có `title` và `markdown`.

> ⚠️ Chưa thử với Jira công ty. Contract này được kiểm tra bằng script fixture trong `monitor/test/jira-script.test.js`.
