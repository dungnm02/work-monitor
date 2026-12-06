# 13 — Luồng peer-review và mẫu description sub-task

**Trạng thái:** đã duyệt 2026-12-06, đang làm (R0). Dựa trên các port ở docs/11 (IssueTracker, DocSource, CodeHost, Vcs).

## 1. Bối cảnh

Task implement và task review là hai task riêng trên Jira:
- **Task implement** (task cha) có các sub-task theo pha: Analyze, Design, Plan, Code…
- **Task review** (task cha có tên "Review…") có các sub-task review: review design và review code. Mỗi sub-task review có quan hệ **relates to** tới task implement mà nó review.

Hiện tại board đang có 5 vấn đề:
1. **Nhận diện review sai trong một số trường hợp.** Board chỉ dựa vào tên: regex `/review/i` khớp cả "Preview".
2. **Phải đoán task implement.** Board tìm mã task trong tên thẻ review (`implementKey`) thay vì dùng liên kết.
3. **Review code bắt người dùng tự gõ nhánh.** Nhánh được gõ hoặc chọn bằng tay. Agent sau đó chạy ngay trong repo chính (`RUNNER_REPO`), không có worktree.
4. **Review design thiếu đầu vào.** `design.md` và `analysis.md` là file của người viết, không có trên máy người review.
5. **Context không có chuẩn.** Description viết tự do, nên agent thiếu gì thì không ai biết.

## 2. Mẫu description (chỉ cho sub-task, task cha không cần)

```
**What needs to be done:**

**Why it must be done:**

**Analyze:**

**Related documents:**
- BA:
- UI:
- Design:

**PR:**
```

**Quy tắc đọc:**
- Một mục được nhận ra theo **chữ** của tiêu đề, không phân biệt hoa thường. Cách đọc bỏ qua `*`, `**`, `h3.` (Jira REST v2 trả wiki markup: chữ đậm là `*…*`). Viết "What need to be done" cũng được chấp nhận.
- Nội dung của một mục là phần nằm giữa tiêu đề đó và tiêu đề kế tiếp. BA, UI và Design là các dòng `- BA:`, `- UI:`, `- Design:`.
- `N/A`, viết riêng một mình, nghĩa là cố ý để trống. Khi đó mục được tính là đã điền.
- Mục **Design** và **PR** phải chứa một URL. Với Design, URL phải là link Confluence (thuộc host mà `DocSource.canRead()` chấp nhận). Với PR, URL phải là link pull request.

## 3. Mục bắt buộc theo loại sub-task

✅ bắt buộc, thiếu thì chỉ cảnh báo · ⛔ bắt buộc, thiếu thì chặn chạy · ➖ không cần · N/A được chấp nhận ở những ô có ghi.

| Mục | Analyze | Design | Implement | Self test | Review design | Review code |
|---|---|---|---|---|---|---|
| What needs to be done | ✅ | ➖ \* | ➖ \* | ➖ \* | ✅ | ✅ |
| Why it must be done | ✅ | ➖ \* | ➖ \* | ➖ \* | ✅ | ✅ |
| Analyze | ✅ người dùng tự điền trước khi chạy Analyze | ➖ | ➖ | ➖ | ➖ | ➖ |
| BA | ✅ (được N/A) | ➖ | ➖ | ➖ | ➖ | ➖ |
| UI | ✅ (được N/A) | ➖ | ➖ | ➖ | ➖ | ➖ |
| Design | ➖ | ✅ trước khi chạy Plan (task size S được N/A) | ➖ | ➖ | ⛔ link Confluence | ➖ |
| PR | ➖ | ➖ | ✅ khi chuyển sang review | ➖ | ➖ | ⛔ link PR |

Cột là **pha** của sub-task (`JIRA_PHASES`, mặc định Analyze, Design, Implement, Self test). Jira không có sub-task Plan riêng (Plan chạy trong pha Implement): link Design nằm ở sub-task Design — nơi design được viết — và được kiểm trước khi chạy Plan. Pha đặt thêm qua `JIRA_PHASES` không có mục bắt buộc ngoài What/Why (lấy từ Analyze khi trống).

\* Để trống được: board lấy What/Why từ sub-task Analyze của cùng task (đã chốt).

**Thời điểm kiểm tra:** mỗi sub-task chỉ được kiểm tra **ngay trước khi chạy hành động của nó** (Analyze, Plan, Review…). Board không báo trước những mục chưa tới lượt. Riêng PR của sub-task Code được kiểm khi thẻ chuyển sang bước review.

**Cách cảnh báo:**
- **Trên thẻ:** chip ⚠ ghi sub-task nào thiếu mục nào, ví dụ "Plan: thiếu Design". Chip không chỉ dùng màu để báo (WCAG 1.4.1).
- **Trong drawer:** danh sách các mục thiếu, kèm link mở thẳng sub-task đó trên Jira. Board **không ghi** vào description trên Jira.
- **Khi chạy:** ô ✅ thì board vẫn cho chạy và ghi cảnh báo vào log run. Ô ⛔ thì nút bị vô hiệu, kèm lý do.

## 4. Nhận diện thẻ peer-review

Một sub-task là thẻ review khi thoả cả hai điều kiện:
- Tên có **từ** review đứng riêng (`\breview\b`, không phân biệt hoa thường) và không có từ fix.
- Có quan hệ relates to tới một issue. Issue đó là **task implement** mà sub-task review.

Thẻ review nào thiếu liên kết vẫn hiện trên board, kèm cảnh báo "Thiếu liên kết relates to tới task implement". `implementKey` (đoán theo tên) bị bỏ.

**Thay đổi ở port IssueTracker:** mỗi issue thêm trường `links: { type: string; key: string }[]`. Trường `type` là tên loại liên kết trên Jira, ví dụ `Relates`.

| Adapter | Lấy liên kết từ |
|---|---|
| rest | Thêm `issuelinks` vào `fields=` của truy vấn sprint. Lấy `type.name` và `inwardIssue`/`outwardIssue`.key |
| script | Hợp đồng JSON (docs/08) thêm `links` (không bắt buộc, mặc định là `[]`) |
| agent (công ty) | `SPRINT_SHAPE` thêm `links`. Description đổi thành "plain text, keep every URL, line breaks and section headings" |
| mock | Fixture thêm liên kết cho các thẻ review |

## 5. Luồng peer-review mới

### 5.1 Review code
1. Board đọc link PR trong mục **PR** của sub-task review code. Thiếu thì ⛔.
2. Board gọi `CodeHost.pullRequest(url)` để lấy `{ number, head, base, … }` (`gh pr view <url> --json …`), rồi gọi `CodeHost.pullRequestDiff(number)` để lấy diff.
3. **Không chạy trong repo chính nữa.** `Vcs` fetch nhánh `head` rồi tạo một **worktree review** riêng, đặt tại `RUNNER_WORKTREE_ROOT/review-<KEY>`. Worktree này checkout nhánh PR ở trạng thái detached và chỉ dùng để đọc. Agent đọc code đầy đủ ở đúng phiên bản của PR.
4. Đầu vào cho reviewer gồm:
   - `diff.patch` (diff của PR);
   - What/Why của sub-task review;
   - What/Why/Analyze của **task implement được liên kết** (phần description của sub-task Analyze);
   - các comment có sẵn trên PR. Phần này là bước sau, thuộc mục 9.
5. Với `CODE_HOST=none`, board không đọc được link PR. Trường hợp này giữ cách hiện tại: người dùng gõ hoặc chọn nhánh, rồi board lấy diff bằng git. Board ghi rõ là đang dùng chế độ dự phòng.

### 5.2 Review design
1. Board đọc link Confluence trong mục **Design**. Thiếu, hoặc link nằm ngoài host đọc được, thì ⛔.
2. Board gọi `DocSource.page(url)` để lấy nội dung trang, ghi thành `context/design-page.md` trong thư mục làm việc của run.
3. Đầu vào cho reviewer gồm: trang design, What/Why của sub-task review, và What/Why/Analyze cùng BA/UI của task implement được liên kết.
4. Run không cần mở code.

### 5.3 Đóng review
Giữ nguyên như hiện tại. Board đề xuất chuyển sub-task review sang done, và chuyển task cha "Review…" sang done khi mọi review con đã xong. Người dùng vẫn phải xác nhận.

## 6. Thay đổi theo port

| Port | Thay đổi |
|---|---|
| IssueTracker | `links` trên mỗi issue (mục 4) |
| CodeHost | Thêm `pullRequest(urlOrNumber): Promise<PullRequest>`. Bản `gh` dùng `gh pr view`. Bản `none` trả `unsupported` |
| Vcs | Thêm `fetchBranch(repo, branch)` và `reviewWorktree(repo, root, key, ref)`: worktree ở trạng thái detached, tạo lại được, xoá được |
| DocSource | Không đổi (`page(url)` đã có) |
| board/ (thuần) | Thêm `descriptionSections(text)`, `requiredFor(subtaskKind, ctx)`, `missingFields(…)`. Chỉ là hàm thuần, không I/O |

Phần lõi chỉ gọi các port, không biết `gh` hay Confluence là gì. Test kiến trúc (docs/11) vẫn giữ nguyên.

## 7. Kế hoạch theo bước

| Bước | Nội dung | Kiểm tra |
|---|---|---|
| R0 | `descriptionSections` và `missingFields`, kèm bảng quy tắc ở mục 3 | Unit test với description dạng wiki markup, ADF đã chuyển sang text, có N/A, thiếu mục |
| R1 | `links` trong IssueTracker (rest, script, agent, mock), nhận diện review bằng `\breview\b` + relates to, bỏ `implementKey` | Test classify (bắt được "Preview"), test adapter, fixture e2e |
| R2 | UI: chip ⚠, danh sách thiếu trong drawer, chặn ⛔, cảnh báo ✅ trong log run | e2e và kiểm a11y |
| R3 | Review code từ PR: `CodeHost.pullRequest`, worktree review, đầu vào từ task được liên kết | `gh` giả trong e2e, test runner |
| R4 | Review design từ link Confluence qua DocSource | `DocSource` giả, test runner |
| R5 | Tài liệu: docs/08 (`links`), docs/10, docs/11, skill `reviewer` (đầu vào peer), skill sync ở công ty (thêm `links` và giữ dòng tiêu đề) | — |

## 8. Chưa kiểm chứng

- Jira công ty có trả `issuelinks` qua kênh agent sync không, và tên loại liên kết có đúng là `Relates` không.
- Description sau khi qua skill sync ở công ty có còn giữ xuống dòng và dòng tiêu đề không.
- `gh pr view <url> --json number,headRefName,baseRefName,…` khi truyền vào một URL đầy đủ (lượt test H5 ở docs/12 kiểm tra một phần).

## 9. Để sau

- Đọc các comment có sẵn trên PR để làm đầu vào.
- Đẩy kết quả review lên PR (`gh pr review`). Việc này cần quyết định riêng vì là thao tác ghi ra bên ngoài.
