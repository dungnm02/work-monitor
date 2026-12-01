# Thiết kế: Jira adapter `script`

Ngày: 2026-12-01 · Trạng thái: đã duyệt, đã implement

## Mục đích và lý do

Thêm adapter Jira thứ tư là `JIRA_ADAPTER=script`. Ba adapter cũ (`mock`, `rest`, `agent`) giữ nguyên.

Lý do: ở công ty, adapter `agent` chạy skill Jira qua browser **rất chậm**. Gọi trực tiếp một script thì nhanh hơn nhiều. Repo này **chỉ định nghĩa contract và gọi script**. Mỗi máy tự viết script, bằng ngôn ngữ và cách vào Jira nào cũng được.

## Mục tiêu

- Board dùng được với 3 thao tác Jira hiện có: lấy sprint, log work, chuyển status. Mỗi thao tác là **một script riêng**.
- Contract rõ ràng: đầu vào, đầu ra, cách báo lỗi, timeout.
- Thao tác ghi chạy **ngay** khi người dùng xác nhận, như adapter `rest`. Không có outbox.

## Ngoài phạm vi

- Không thêm thao tác Jira mới (đọc comment, tạo sub-task, sửa estimate, comment, …). Để sau.
- Không viết script mẫu cho Jira công ty. Script do phía client viết.
- Không sửa adapter `mock`, `rest`, `agent` và không đổi giao diện board.

## Những điều không được xảy ra

- Ghi lên Jira khi người dùng chưa xác nhận. Quy tắc này giữ nguyên: board đề xuất, người dùng bấm.
- Một script bị treo làm treo board. Vì vậy mọi lần gọi đều có timeout.
- Báo thành công khi script lỗi.

## Các cách đã cân nhắc

| Cách | Mô tả | Đánh đổi |
|---|---|---|
| **A. Mỗi thao tác một biến lệnh** ✅ đã chọn | `JIRA_SCRIPT_SPRINT`, `JIRA_SCRIPT_WORKLOG`, `JIRA_SCRIPT_TRANSITION`, mỗi biến là một dòng lệnh đầy đủ | Viết bằng ngôn ngữ nào cũng được, monitor không phải đoán trình chạy, làm dần từng script được. Phải khai báo 3 dòng |
| B. Một thư mục, tên file cố định | `JIRA_SCRIPT_DIR`, monitor tìm `get-sprint.*` … và chọn trình chạy theo đuôi file | Gọn, nhưng phải đoán interpreter, dễ sai trên Windows |
| C. Một script, nhiều subcommand | `JIRA_SCRIPT=node jira.js` + `sprint` / `worklog` / … | Ít cấu hình, nhưng trái yêu cầu tách mỗi thao tác một script |

Người dùng chọn A.

## Contract

### Cấu hình (`monitor/.env` hoặc profile)

```
JIRA_ADAPTER=script
JIRA_SCRIPT_SPRINT=node C:\jira\get-sprint.js
JIRA_SCRIPT_WORKLOG=python C:\jira\log-work.py
JIRA_SCRIPT_TRANSITION=powershell -File C:\jira\transition.ps1
# Tuỳ chọn: thời gian tối đa cho một lần gọi (giây), mặc định 60
# JIRA_SCRIPT_TIMEOUT_SECONDS=60
```

- Mỗi giá trị là một dòng lệnh, chạy qua shell của hệ điều hành (`cmd` trên Windows, `sh` trên Linux/macOS).
- Thiếu biến của thao tác nào thì chỉ thao tác đó lỗi với thông báo `Chưa cấu hình JIRA_SCRIPT_…`. Ví dụ chỉ khai báo `JIRA_SCRIPT_SPRINT` thì board đọc được sprint, còn log work và chuyển status báo lỗi.
- Monitor truyền nguyên biến môi trường của nó cho script. Token, URL, … do script tự đọc. Monitor không biết và không cần biết.

### Quy tắc chung cho mọi script

| | Quy tắc |
|---|---|
| Đầu vào | Đúng **một** object JSON (UTF-8) qua stdin, sau đó stdin đóng |
| Đầu ra | Thành công: exit `0`. Script lấy sprint phải in JSON ra stdout. Script ghi có thể in gì cũng được, monitor bỏ qua |
| Lỗi | Exit khác `0`. **Dòng không rỗng cuối cùng của stderr** là thông báo hiện trên board, cắt còn 300 ký tự. Nếu stderr rỗng thì hiện `Script lỗi (exit N)` |
| Timeout | Quá `JIRA_SCRIPT_TIMEOUT_SECONDS` (mặc định 60) thì monitor dừng script và báo `Script quá N giây, đã dừng` |
| Lặp lại | Monitor gọi mỗi thao tác ghi **một lần**, không tự thử lại. Script không cần tự xử lý gọi trùng |

### 1. Lấy sprint: `JIRA_SCRIPT_SPRINT`

Đầu vào: `{}`

Đầu ra (stdout): sprint đang chạy và mọi issue trong đó được giao cho tôi, kể cả sub-task. Shape giống hệt file sprint của adapter `agent` (`SPRINT_SHAPE` trong `monitor/lib/agent-jira.js`):

```json
{
  "sprint": { "name": "Sprint 12", "start": "2026-11-30T00:00:00Z", "end": "2026-12-11T23:59:59Z" },
  "issues": [
    { "key": "ABC-101", "summary": "title", "subtask": false, "statusCategory": "new | indeterminate | done",
      "parentKey": null, "url": "https://jira.example/browse/ABC-101", "description": "plain text, giữ mọi URL",
      "oe": 28800, "remaining": 10800, "logged": 21600, "loggedTotal": 21600, "due": "2026-12-03", "start": "2026-11-30" }
  ]
}
```

- Thời gian tính bằng giây. Ngày theo dạng `YYYY-MM-DD`. Trường nào không đọc được thì để `null`.
- Không có sprint đang chạy thì trả `{ "sprint": null, "issues": [] }`.
- Monitor lọc kết quả bằng `normaliseIssues` như adapter `agent`: bỏ issue không có `key`, trường sai kiểu thì thành `null`.
- Stdout không phải JSON, hoặc không có mảng `issues`, thì monitor báo lỗi `Script sprint trả về sai định dạng` và board giữ sprint đọc được lần trước.

### 2. Log work: `JIRA_SCRIPT_WORKLOG`

Đầu vào:

```json
{ "key": "ABC-102", "minutes": 90, "started": "2026-12-01T09:00:00.000+0700",
  "comment": "text, có thể rỗng", "remainingMinutes": 120 }
```

- `started` theo định dạng Jira worklog (`jiraStarted` trong `monitor/lib/time.js`).
- `remainingMinutes`: khác `null` thì đặt Remaining bằng số phút đó. Bằng `null` thì để Jira tự trừ, tương đương `adjustEstimate=auto`.

### 3. Chuyển status: `JIRA_SCRIPT_TRANSITION`

Đầu vào:

```json
{ "key": "ABC-103", "to": "indeterminate" }
```

- `to` là `"indeterminate"` (In Progress) hoặc `"done"` (Done). Script tự tìm transition có status đích thuộc nhóm đó.
- Không có transition phù hợp thì exit khác 0, kèm lý do trong stderr.

## Thay đổi trong monitor

- `monitor/lib/jira-script.js` (mới): `scriptAdapter({ sprint, worklog, transition, timeoutMs })`. Trả `{ name: 'script', getSprint, logWork, transition }` và chạy lệnh bằng `child_process.spawn(cmd, { shell: true })`.
- `monitor/lib/jira.js`: `adapterFromEnv` thêm nhánh `JIRA_ADAPTER=script`.
- `monitor/server.js`: không cần sửa logic. Adapter `script` đi cùng đường với `rest` (không có `queued`, không có `sync`). Chu kỳ poll mặc định là 300 giây như `rest`, đổi được bằng `JIRA_POLL_SECONDS`.
- `monitor/doctor.js`: khi lỗi ở adapter `script`, gợi ý kiểm tra các biến `JIRA_SCRIPT_*` thay vì các biến REST.
- Test (`monitor/test/jira-script.test.js`): dùng các script Node nhỏ làm fixture để kiểm tra thành công, exit khác 0 với thông báo lấy từ stderr, timeout, thiếu cấu hình, stdout sai định dạng, và stdin đúng nội dung.
- Tài liệu (tiếng Việt): `docs/08-jira-scripts.md` mô tả contract cho người viết script (phần "Contract" ở trên). Cập nhật thêm `monitor/.env.example`, `monitor/README.md`, bảng chế độ Jira trong `monitor/AGENT-SETUP.md`, `README.md` (cấu trúc) và `AGENTS.md` (`next: 09-...md`).

## Phần để builder tự quyết

- Cách chia hàm nội bộ trong `jira-script.js` và cách viết fixture test.
- Câu chữ của thông báo lỗi, miễn giữ đúng ý như contract.

## Quyết định của tôi (người dùng có thể sửa)

- Timeout mặc định 60 giây.
- Chu kỳ poll mặc định 300 giây, giống `rest`.
- Chạy lệnh qua shell, để một dòng `.env` viết được kèm interpreter và đối số.
- Thông báo lỗi lấy từ dòng cuối của stderr, cắt còn 300 ký tự.
- Tài liệu contract đặt ở `docs/08-jira-scripts.md`.
