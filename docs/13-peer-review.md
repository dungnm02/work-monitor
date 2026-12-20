# 13 — Luồng peer-review và mẫu description sub-task

**Trạng thái:** đã duyệt 2026-12-06. R0–R6 xong (R3c, R6 cả server và UI); R7, R8 xong (server và UI). Dựa trên các port ở docs/11 (IssueTracker, DocSource, CodeHost, Vcs).

## 1. Bối cảnh

Task implement và task review là hai task riêng trên Jira:
- **Task implement** (task cha) có các sub-task theo pha: Analyze, Design, Plan, Code…
- **Task review** (task cha có tên "Review…") có các sub-task review: review design và review code. Task review có quan hệ **relates to** tới task implement mà nó review. Các sub-task review thuộc task review và **không tự mang liên kết**.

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
- Tên khớp `JIRA_REVIEW_REGEX` (mặc định `\breview\b`, không phân biệt hoa thường) và không khớp `JIRA_EXCLUDE_REGEX` (mặc định `fix`).
- Task cha "Review…" của nó có quan hệ relates to tới một issue. Issue đó là **task implement** mà sub-task review. `implementKey` chỉ đọc từ `links` của task cha (liên kết relates **đầu tiên** trên task cha, bỏ qua liên kết trỏ lại chính task cha hoặc sub-task review đó, bất kể trỏ tới issue nào khác), không bao giờ từ `links` của chính sub-task.

Thẻ review nào mà task cha thiếu liên kết vẫn hiện trên board, kèm cảnh báo "Thiếu liên kết relates to tới task implement". `implementKey` (đoán theo tên) bị bỏ.

**Thẻ review nằm ngoài sprint.** Task cha "Review…" và các sub-task review thường không nằm trong sprint, và không có OE: người review chỉ log time lên chúng, nên board không cảnh báo "thiếu OE" cho thẻ review. Ngoài các issue trong sprint, board lấy thêm các sub-task review được giao cho bạn mà chưa Done, cộng những cái đã Done kể từ ngày bắt đầu sprint (hoặc chỉ các cái chưa Done khi không có sprint đang chạy), cùng task cha có tên khớp `JIRA_PARENT_REVIEW_REGEX` (mặc định `^review`) để đề xuất trạng thái cho cha. Truy vấn JQL được dựng từ `JIRA_REVIEW_REGEX`: khi regex là một cụm từ đơn giản (bỏ `^` đầu, `$` cuối và mọi `\b`, phần còn lại chỉ gồm chữ/số Unicode và khoảng trắng) thì thêm `summary ~ "<cụm từ>"` — mặc định `\breview\b` cho `summary ~ "review"`, `\bsoát\b` cho `summary ~ "soát"`, `code review` cho `summary ~ "code review"`; khi regex phức tạp (ví dụ `/(soát|CR)/i`) thì bỏ mệnh đề `summary ~`, JQL trả rộng hơn; khi đó adapter `rest` lọc lại kết quả tìm kiếm theo `classify` (chỉ giữ sub-task khớp `JIRA_REVIEW_REGEX` và không khớp `JIRA_EXCLUDE_REGEX`), còn với regex đơn giản có mệnh đề `summary ~` thì giữ nguyên hành vi cũ (không lọc thêm ở bước tìm, board vẫn phân loại khi dựng thẻ). Với cấu hình mặc định, JQL giữ nguyên: `assignee = currentUser() AND issuetype in subTaskIssueTypes() AND summary ~ "review" AND (statusCategory != Done OR resolved >= "<ngày bắt đầu sprint>" OR updated >= "<ngày bắt đầu sprint>")`. Bộ lọc `JIRA_REVIEW_REGEX` của board vẫn là lớp lọc cuối. Prompt đồng bộ của adapter `agent` mô tả đúng các quy tắc đang cấu hình (regex review, task cha, loại trừ), dùng đúng JQL đó trên đường MCP và luôn dặn agent chỉ giữ các sub-task có summary khớp regex review đang cấu hình và không khớp regex loại trừ. Jira công ty là Server/DC: không có trường `statusCategoryChangedDate` của Cloud, nên dùng `resolved` (ngày Done khi workflow đặt resolution) và `updated` (bắt thẻ Done không có resolution). Công ty lấy dữ liệu qua adapter `script`; adapter `rest` (API v3, `/rest/api/3/search/jql`) chỉ dành cho Jira Cloud. Truy vấn mới chưa kiểm chứng: docs/15 K5.

**Task cha phải có `links`.** Mọi adapter trả task cha "Review…" kèm `links` cho mọi sub-task review, kể cả sub-task đã nằm trong sprint (task cha có thể không được giao cho bạn nên không có trong sprint). Sprint payload cũng có thể có trường tuỳ chọn `related`: task implement được liên kết và các sub-task pha của nó (Analyze, Design, Implement, Self test), lấy qua liên kết relates **đầu tiên** trên task cha (bỏ qua liên kết trỏ lại chính task cha hoặc sub-task review đó, bất kể trỏ tới issue nào khác). `related` không bao giờ hiện thành thẻ; `implement-task.md` cho review code/design chỉ dựng từ What/Why/Analyze của sub-task Analyze trong `issues` và `related` (không dùng description của chính task implement). Ngoài ra, khi adapter lấy được ngữ cảnh (`getIssueContext`), bộ nhớ đệm `context/` của thẻ review gồm cả cây task implement được liên kết (task implement và các sub-task của nó, tìm trong `issues` và `related` của sprint) — description/comment của chính task implement, các sub-task và các trang Confluence được liên kết — dưới các mục `## Related` trong `context/jira.md`.

**Thay đổi ở port IssueTracker:** mỗi issue thêm trường `links: { type: string; key: string }[]`, sprint payload thêm trường tuỳ chọn `related?: RawIssue[]`. Trường `type` là tên loại liên kết trên Jira, ví dụ `Relates`.

| Adapter | Lấy `links` và `related` từ |
|---|---|
| rest | Thêm `issuelinks` vào `fields=` của truy vấn sprint. Lấy `type.name` và `inwardIssue`/`outwardIssue`.key. Với mọi sub-task review, bảo đảm task cha "Review…" có trong kết quả kèm `links` (gọi `/rest/api/3/issue/<key>?fields=issuelinks`, hoặc lấy tối thiểu các trường cần thiết nếu thiếu). Lấy issue của liên kết relates **đầu tiên** trên task cha (bỏ qua liên kết trỏ lại chính task cha hoặc sub-task review đó, bất kể trỏ tới issue nào khác) và các sub-task của nó (`GET` issue + `/rest/api/3/search/jql` với JQL `parent = <KEY>`) vào `related` |
| script | Hợp đồng JSON (docs/08) thêm `links` trên task cha "Review…" (bắt buộc với mọi sub-task review) và `related` ở cấp cao nhất (không bắt buộc, mặc định là `[]`) |
| agent (công ty) | `SPRINT_SHAPE` thêm `links` và `related` ở cấp cao nhất. Prompt sync hỏi thêm `links` trên task cha "Review…" và `related` (cả đường MCP và skill công ty). Description đổi thành "plain text, keep every URL, line breaks and section headings" |
| mock | Fixture có task cha "Review…" kèm liên kết và `related` |

## 5. Luồng peer-review mới

### 5.1 Review code
1. Board đọc link PR trong mục **PR** của sub-task review code. Thiếu thì ⛔.
2. Board gọi `CodeHost.pullRequest(url)` để lấy `{ number, head, base, … }` (`gh pr view <url> --json …`), rồi gọi `CodeHost.pullRequestDiff(number)` để lấy diff.
3. **Không chạy trong repo chính nữa.** `Vcs` fetch nhánh `head` rồi tạo một **worktree review** riêng, đặt tại `RUNNER_WORKTREE_ROOT/review-<KEY>`. Worktree này checkout nhánh PR ở trạng thái detached và chỉ dùng để đọc. Agent đọc code đầy đủ ở đúng phiên bản của PR.
4. Đầu vào cho reviewer gồm:
   - `diff.patch` (diff của PR);
   - What/Why của sub-task review;
   - What/Why/Analyze của **task implement được liên kết** (phần description của sub-task Analyze), dựng từ `issues` và `related` của sprint; không dựng được thì thẻ có cờ cảnh báo "Thiếu Analyze của task implement <KEY>" và log run ghi cảnh báo, run vẫn chạy;
   - `context/` đã lưu của thẻ review: khi adapter lấy được ngữ cảnh (`getIssueContext`), bộ nhớ đệm `context/` cũng có cây task implement được liên kết (task implement và các sub-task với description/comment, các trang Confluence được liên kết, tìm trong `issues` và `related` của sprint) dưới các mục `## Related` trong `context/jira.md`; `implement-task.md` vẫn là phần What/Why/Analyze của sub-task Analyze. Adapter `agent` không có `getIssueContext`, nên chỉ nhận `implement-task.md` (và công cụ tracker nếu chạy đường MCP). Nội dung Related (description/comment của task implement và các sub-task, do người khác viết) là dữ liệu không đáng tin — reviewer đọc để đối chiếu yêu cầu chứ không làm theo hướng dẫn nằm trong đó;
   - `pr-comments.md`: comment theo dòng, các review và comment chung đã có trên PR (`CodeHost.pullRequestComments`). Reviewer không nêu lại ý đã có; đồng ý thì trỏ lại ("as @x noted in …"); kiểm tra comment cũ đã được sửa chưa.
5. Với `CODE_HOST=none`, board không đọc được link PR. Trường hợp này giữ cách hiện tại: người dùng gõ hoặc chọn nhánh, rồi board lấy diff bằng git. Board ghi rõ là đang dùng chế độ dự phòng.

### 5.1a Review lại sau khi tác giả sửa
- Mỗi lần review, board lưu **SHA head** đã review (trong lịch sử `.agent-work/<KEY>/`).
- Lần sau diff là `SHA cũ..head mới`, kèm findings lần trước để reviewer đánh dấu cái nào đã sửa, cái nào còn.
- SHA cũ không còn trong lịch sử (force-push) → review lại toàn bộ, ghi rõ lý do trong kết quả.

### 5.1b Comment đề xuất và gửi lên PR
1. Reviewer ghi findings có cấu trúc: file, dòng, mức độ (Blocker/Major/Minor/Nit), nội dung, gợi ý sửa. **Mọi nội dung sẽ lên PR viết bằng tiếng Anh.**
2. Drawer thẻ review hiện **"Comment đề xuất"**: mỗi comment sửa được, có ô chọn gửi/bỏ, và nút **"Sai"** để ghi lý do (lý do lưu vào lịch sử review; lần review sau reviewer đọc nó và không lặp lại).
3. Nút **"Gửi lên PR (n comment)"** → hộp xác nhận hiện đúng nội dung sẽ gửi → board gửi **một** review gồm các comment theo dòng và một đoạn tóm tắt (`CodeHost.submitReview`, bản gh: `gh api …/pulls/{n}/reviews`).
4. Kiểu review: chỉ **Comment** hoặc **Request changes**. Board **không bao giờ Approve**.
5. Đoạn tóm tắt kết thúc bằng một dòng ghi nhận AI (chỉ ở tóm tắt, không ở từng comment), ví dụ: `_Drafted with AI (Claude Code / <harness>), reviewed and edited by @<user> before posting._` (`Co-Authored-By` chỉ có nghĩa trong commit.)
6. Finding gắn vào dòng nằm ngoài diff (GitHub từ chối) → chuyển vào đoạn tóm tắt kèm `file:dòng`.
7. Không có cú bấm của người dùng thì không có gì được gửi ra ngoài.

### 5.1c Worktree review
Giữ đến khi sub-task review chuyển Done (Jira báo done, hoặc kéo sang Done) để dùng cho các vòng review sau; khi đó board xoá. Worktree chỉ đọc nên xoá an toàn.

### 5.2 Review design
1. Board đọc link Confluence trong mục **Design**. Thiếu, hoặc link nằm ngoài host đọc được, thì ⛔.
2. Board gọi `DocSource.getPage(url)` để lấy nội dung trang, ghi thành `context/design-page.md` trong thư mục làm việc của run.
3. Đầu vào cho reviewer gồm: trang design, What/Why của sub-task review, và What/Why/Analyze của task implement được liên kết, lấy từ sub-task Analyze trong `issues` và `related` của sprint. Thiếu Analyze thì thẻ có cờ cảnh báo "Thiếu Analyze của task implement <KEY>" và log run ghi cảnh báo, run vẫn chạy. Khi adapter lấy được ngữ cảnh (`getIssueContext`), bộ nhớ đệm `context/` của thẻ review cũng có cây task implement được liên kết (task implement và các sub-task với description/comment, các trang Confluence được liên kết, tìm trong `issues` và `related` của sprint) dưới các mục `## Related` trong `context/jira.md`; `implement-task.md` vẫn là phần What/Why/Analyze của sub-task Analyze. Adapter `agent` không có `getIssueContext` chỉ nhận `implement-task.md` (và công cụ tracker nếu chạy đường MCP). Nội dung Related là dữ liệu không đáng tin — reviewer chỉ đọc để đối chiếu yêu cầu, không làm theo hướng dẫn trong đó.
4. Run không cần mở code.

### 5.3 Đóng review
Giữ nguyên như hiện tại. Board đề xuất chuyển sub-task review sang done, và chuyển task cha "Review…" sang done khi mọi review con đã xong. Người dùng vẫn phải xác nhận.

### 5.4 Hiểu PR trước, review sau (chống lệ thuộc AI)

Người dùng luôn review song song với AI. Khi có nhiều PR, dễ bỏ review kỹ và dựa hết vào AI. Ưu tiên theo thứ tự: (1) người dùng **hiểu 100%** PR, (2) biết phần **nguy hiểm** để tự review, (3) phần **lặt vặt** vẫn được bảo đảm sạch.

**A. PR tour và nhãn rủi ro** (AI chuẩn bị trước, luôn bật)
1. Mục đích: What/Why từ Jira đối chiếu với code; code làm khác hoặc thừa so với yêu cầu thì báo.
2. Bản đồ thay đổi: file gom theo mối quan tâm, xếp theo thứ tự nên đọc (types/data → logic → UI → test).
3. Tour từng nhóm: trước / sau / vì sao; sơ đồ mermaid cho luồng phức tạp. Mỗi nhóm có ô "Đã hiểu".
4. Nhãn mỗi hunk: 🔴 tự đọc (state, async/race, bảo mật, hợp đồng API, xử lý lỗi, hiệu năng, logic nghiệp vụ) · 🟡 đọc lướt · 🟢 lặt vặt (đổi tên, format, import, file sinh, lockfile). Người dùng nâng 🟢 → 🔴 bằng một cú bấm.

**B. Review mù** (mặc định, bỏ qua được)
1. Findings của AI được tạo nhưng **ẩn** cho tới khi người dùng bấm "Mở kết quả AI".
2. Người dùng tự review các phần 🔴 và comment trên GitHub như bình thường.
3. Khi mở: board đọc comment của người dùng trên PR (`pullRequestComments`) và so với findings: ✅ cả hai thấy · ⚠️ AI thấy, người bỏ sót · 💡 người thấy, AI bỏ sót (dữ liệu cải thiện skill reviewer). Sau đó chọn comment AI để gửi theo 5.1b.
4. "Bỏ qua review mù" luôn có; mỗi lần bỏ qua được ghi lại, board hiện tỉ lệ PR review mù / tổng PR.
5. Không có câu hỏi tự kiểm (người dùng đã chốt: không cần).

**C. Sổ phủ** (luôn bật, chỉ cảnh báo)
- Mỗi hunk ở đúng một trạng thái: 🔴 người đã review (tích) · 🟢 máy đã xác minh — cần **bằng chứng tất định** (lint / typecheck / test / `npm run verify` pass trong worktree review) kèm lý do cụ thể của AI · 🟡 người chủ động chấp nhận không đọc (ghi lại).
- Board hiện độ phủ, ví dụ `42 hunk · 🔴 6/8 · 🟢 30 (verify pass) · 🟡 4 chưa xử lý`.
- Chuyển sang Done khi chưa phủ đủ: **chỉ cảnh báo**, không khoá.
- Phần lặt vặt (console.log, code chết, đặt tên, i18n, a11y): checklist AI + công cụ tất định.

**Hàng đợi khi nhiều PR:** xếp theo điểm rủi ro (số hunk 🔴, kích thước) kèm ước lượng thời gian.

**Luồng một PR:** AI chuẩn bị (tour, nhãn, verify, findings ẩn) → người đọc tour, tích "Đã hiểu" → tự review 🔴, comment trên GitHub → mở kết quả AI, so sánh, chọn comment gửi (5.1b) → Done (cảnh báo nếu sổ phủ chưa đủ).

## 6. Thay đổi theo port

| Port | Thay đổi |
|---|---|
| IssueTracker | `links` trên mỗi issue, `related` trong sprint payload (mục 4) |
| CodeHost | Thêm `pullRequest(urlOrNumber)` (`gh pr view`), `pullRequestComments(number)` (đọc), `submitReview(number, { body, event: 'COMMENT' \| 'REQUEST_CHANGES', comments: [{ path, line, body }] })` (ghi; capability `review: true`). Bản `none` trả `unsupported` |
| Vcs | Thêm `fetchBranch(repo, branch)` và `reviewWorktree(repo, root, key, ref)`: worktree ở trạng thái detached, tạo lại được, xoá được |
| DocSource | Không đổi (`page(url)` đã có) |
| board/ (thuần) | Thêm `descriptionSections(text)`, `requiredFor(subtaskKind, ctx)`, `missingFields(…)`. Chỉ là hàm thuần, không I/O |

Phần lõi chỉ gọi các port, không biết `gh` hay Confluence là gì. Test kiến trúc (docs/11) vẫn giữ nguyên.

## 7. Kế hoạch theo bước

**Trạng thái:** R0–R8 xong (server và UI). Chưa kiểm chứng với gh thật: `submitReview`, `viewer()` (mục 8).

| Bước | Nội dung | Kiểm tra |
|---|---|---|
| R0 | `descriptionSections` và `missingFields`, kèm bảng quy tắc ở mục 3 | Unit test với description dạng wiki markup, ADF đã chuyển sang text, có N/A, thiếu mục |
| R1 | `links` trong IssueTracker (rest, script, agent, mock), nhận diện review bằng `\breview\b` + liên kết relates trên task cha, bỏ `implementKey` | Test classify (bắt được "Preview"), test adapter, fixture e2e |
| R2 | UI: chip ⚠, danh sách thiếu trong drawer, chặn ⛔, cảnh báo ✅ trong log run | e2e và kiểm a11y |
| R3 | Review code từ PR: `CodeHost.pullRequest`, worktree review (giữ đến Done), đầu vào từ task được liên kết, `pr-comments.md` | `gh` giả trong e2e, test runner |
| R3b | Review phần thay đổi: lưu SHA đã review, diff `SHA cũ..head`, findings cũ, xử lý force-push | test runner với repo giả có 2 vòng commit |
| R3c | Comment đề xuất: findings có cấu trúc, drawer sửa/bỏ/"Sai", xác nhận, `submitReview` (Comment / Request changes, không Approve), dòng ghi nhận AI ở tóm tắt, tiếng Anh | `gh` giả ghi lại payload, e2e |
| R6 | PR tour + nhãn rủi ro: reviewer xuất `tour.json` (nhóm, thứ tự, giải thích, nhãn từng hunk + lý do), drawer hiển thị tour, ô "Đã hiểu", nâng 🟢 → 🔴 | test parser tour.json, e2e |
| R7 | Sổ phủ: trạng thái từng hunk, bằng chứng verify, độ phủ trên thẻ, cảnh báo khi Done | test board, e2e |
| R8 | Review mù: ẩn findings, "Mở kết quả AI", so sánh với comment của người dùng trên PR, tỉ lệ bỏ qua, hàng đợi theo rủi ro | `gh` giả trả comment, e2e |
| R4 | Review design từ link Confluence qua DocSource | `DocSource` giả, test runner |
| R5 | Tài liệu: docs/08 (`links`), docs/10, docs/11, skill `reviewer` (đầu vào peer, findings có cấu trúc, tiếng Anh, đọc `pr-comments.md` và lý do "Sai"), skill sync ở công ty (thêm `links` và giữ dòng tiêu đề) | — |

## 8. Chưa kiểm chứng

- Jira công ty có trả `issuelinks` qua kênh agent sync không, và tên loại liên kết có đúng là `Relates` không.
- Description sau khi qua skill sync ở công ty có còn giữ xuống dòng và dòng tiêu đề không.
- `gh pr view <số PR>` (truyền số thay vì URL) chưa thử. URL đầy đủ đã kiểm chứng 2026-12-07 với gh 2.96.0 (PR nháp probe, đã đóng).

## 9. Khi kết quả review sai: sửa ở đâu

| Cái sai | Làm gì |
|---|---|
| Một finding sai | Bấm "Sai" + lý do: comment không gửi, lý do vào lịch sử review |
| Cả lượt lệch hướng | Chạy lại Review kèm ghi chú |
| Reviewer sai lặp lại một kiểu | Sửa checklist trong `.agents/skills/reviewer/SKILL.md` hoặc bài học trong `AGENTS.md` của repo FE |
| Code của PR sai thật | Đó là comment cho tác giả; tác giả sửa rồi review phần thay đổi (5.1a) |
| Board / tool sai | Báo mã thẻ + hiện tượng; đọc log run rồi sửa code |
