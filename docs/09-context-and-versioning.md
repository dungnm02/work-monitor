# Context gọn cho agent và lịch sử phiên bản tài liệu

Tài liệu này mô tả cách giảm lượng context mỗi agent phải đọc, và cách giữ lịch sử các file bàn giao (`analysis.md`, `design.md`, `PLAN.md`, `review-*.md`) qua các vòng self-review → fix, kể cả trên UI.

## 1. Hiện trạng và vấn đề

| # | Hiện trạng | Hậu quả |
|---|---|---|
| H1 | `buildPrompt` (`monitor/server/src/runner/prompt.ts`) dán **nguyên SKILL.md** vào prompt. Resume phiên gửi lại SKILL.md lần nữa | Mỗi lần chạy lại, hội thoại phình thêm một SKILL.md |
| H2 | Cả thư mục context (Jira + tối đa 30 trang Confluence, mỗi trang tới 500k ký tự) được copy vào worktree, prompt chỉ nói "đọc chúng" | Agent cẩn thận sẽ đọc hết, không có bản đồ để chọn |
| H3 | Mọi bước (design, plan, implement, review) đều có thể quay lại đọc nguồn gốc | `analysis.md` / `design.md` đã tóm tắt nhưng không được dùng làm đầu vào chính |
| H4 | File trong `.agent-work/<KEY>/` bị ghi đè mỗi lần chạy lại, không có lịch sử | Không biết bản nào được review; vòng fix sau phải review lại toàn bộ; `requirement-analyzer` mode so sánh cần "bản cũ" nhưng không ai giữ |
| H5 | Không có cách biết `design.md` đang dựa trên `analysis.md` bản nào | Sửa analysis xong, design / plan cũ vẫn trông như hợp lệ |
| H6 | Không đo token / độ dài prompt của từng lần chạy | Tối ưu theo cảm tính |

## 2. Thiết kế

### 2.1 Đo trước (giải H6)

- Mỗi lần chạy ghi vào event `run-end`: `promptChars` (độ dài prompt) và `usage` (`{ input, output, cacheRead }` token) nếu harness trả về.
- Adapter harness có thêm hàm tuỳ chọn `usage(text)`: đọc output JSON của harness, trả `null` nếu không có. Làm cho `claude` và `opencode` trước. *(Chưa kiểm chứng: tên trường usage trong output JSON của từng harness — xác nhận bằng một lần chạy thật.)*
- Không có UI mới; xem bằng log / `events.jsonl`. Có số liệu rồi mới quyết định làm tiếp mục 2.4.

### 2.2 Skill theo tham chiếu (giải H1)

- Prompt không dán SKILL.md nữa, chỉ ghi: `Follow the skill instructions in <skillDir>/SKILL.md. Read it first.` (thư mục skill đã được cấp quyền đọc qua `dirs`).
- Resume phiên: chỉ gửi phần mới (ghi chú của người, file thay đổi), không gửi lại hướng dẫn skill.
- Harness không đọc được file ngoài worktree → adapter khai báo `inlineSkill: true` và giữ cách cũ.

### 2.3 Mỗi bước đọc đầu ra của bước trước (giải H3)

Chuỗi bàn giao:

| Hành động | Đầu vào chính | Dự phòng |
|---|---|---|
| `analyze` | `context/` (đọc `context/INDEX.md` trước) | Jira / Confluence qua MCP |
| `options`, `design` | `analysis.md` | `context/` khi thiếu |
| `plan` | `design.md` (+ `analysis.md` cho AC) | `context/` khi thiếu |
| `implement` | `PLAN.md` | `design.md`, rồi `context/` |
| `review` design | `design.md` + `analysis.md`; peer: `context/design-page.md` + What/Why của sub-task review + `implement-task.md` + `context/` khi đã cache | `context/` để đối chiếu AC gốc |
| `review` plan | `PLAN.md` + `design.md` | — |
| `review` code | `diff.patch` + `PLAN.md`; peer: `diff.patch` + `pr-comments.md` + What/Why của sub-task review + `implement-task.md` + `context/` khi đã cache | — |

- Format nội dung từng file bàn giao: [docs/14](14-readable-docs.md).
- `ACTIONS` trong runner có thêm `inputs: [...]`; prompt liệt kê đúng các file đó là "đầu vào chính", và nói rõ chỉ mở phần dự phòng khi thiếu thông tin.
- Không giấu file (vẫn nằm trong worktree): chỉ đổi chỉ dẫn. Đơn giản, và agent vẫn tự cứu được khi analysis thiếu.
- Các SKILL.md sửa mục Input cho khớp bảng trên (giữ nguyên tiêu đề mục và mục `## Report status (Work Monitor)`).

### 2.4 Bản đồ context (giải H2)

- Khi ghi cache context (`server/src/context/task-context.ts`), sinh thêm `INDEX.md`: mỗi file một dòng — tên, số ký tự, danh sách heading (`##`, `###`) kèm số dòng bắt đầu. Sinh bằng code, không gọi LLM.
- Trang Confluence dài hơn ngưỡng (đề xuất 40k ký tự) được tách thành `<slug>/<nn>-<heading>.md` theo heading cấp 2; `INDEX.md` trỏ tới từng phần.
- Prompt `analyze`: "Đọc `context/INDEX.md` trước, chỉ mở phần cần".

### 2.5 Lịch sử phiên bản bằng git riêng cho từng task (giải H4)

- `.agent-work/<KEY>/` là **một repo git riêng** do runner quản lý (repo ngoài đã bỏ qua `.agent-work`, nên nhánh task và PR không bị ảnh hưởng).
- Mỗi lần chạy, runner commit hai lần:
  1. **Trước khi chạy**: commit mọi thay đổi đang có (bắt được chỉnh tay của người), message `manual edits` — bỏ qua nếu không có gì đổi.
  2. **Sau khi chạy**: message `run <n> · <action>[(<target>)] · <status>`, ví dụ `run 7 · review(design) · needs-fix`.
- Không commit: `runs/` (log), `context/` (đã có cache riêng), `diff.patch`, `changes/`, và các file bấm của review (`tour-state.json`, `blind.json`, `compare.json`, `verify.json`, `submitted-review.json`). Các đường dẫn này được loại bằng pathspec của git, **không** bằng `.gitignore`: Gemini CLI tôn trọng `.gitignore` mặc định (chưa kiểm chứng), nên sẽ bỏ qua đúng các file agent cần đọc (`changes/*.diff`, `diff.patch`, `context/`).
- Phiên bản = commit chạm vào file đó. "v3" trên UI = commit thứ 3 chạm file đó (đếm từ cũ nhất).
- Khi xoá worktree sau merge, runner chuyển repo task sang `~/.work-monitor/history/<KEY>/` để không mất lịch sử.

### 2.6 Review vòng sau chỉ đọc phần thay đổi

- Khi chạy `review` cho một target đã từng review, runner tìm commit của lần review trước (theo message) và ghi `changes/<file>.diff` = khác biệt từ bản đó đến hiện tại.
- Prompt thêm: "Đây là vòng review lại. Findings cũ ở `review-<target>.md`; phần thay đổi ở `changes/`. Xác nhận từng finding cũ đã xử lý chưa, rồi review phần thay đổi". Reviewer vẫn được đọc file đầy đủ khi cần.
- Không có review trước → như hiện tại.

### 2.7 Đánh dấu tài liệu lỗi thời (giải H5)

- File do skill viết có một dòng đầu: `<!-- based-on: analysis.md@<sha> -->` (có thể nhiều file, cách nhau dấu phẩy). Runner ghi sẵn sha hiện tại của từng đầu vào vào prompt để agent chép lại.
- Board so sha đó với commit mới nhất của file đầu vào. Khác → tài liệu **lỗi thời**: card có cờ `stale` kèm lý do ("dựa trên analysis.md cũ").
- Runner đưa thêm `changes/<input>.diff` (từ sha cũ đến hiện tại) khi chạy lại bước bị lỗi thời.

### 2.8 Ngữ cảnh thiếu / cũ và context task implement cho peer review

- Khi tracker chỉ đọc được qua file (`agentAccess` là `context-files`): prompt ghi rõ context ở `.agent-work/<KEY>/context/`, hoặc nói **thiếu context** trong run này nếu cache không có và dặn ghi câu hỏi mở. Run log ghi `# context: no cached context — …` khi thiếu cache, và `# context: cached context fetched <thời điểm> is older than 24h — …` khi cache cũ hơn 24 giờ; lỗi copy giữ dòng `# context: <lỗi>`.
- Thẻ hiển thị tuổi bản cache (`Tài liệu vừa lấy` / `Tài liệu lấy … trước`); quá 24 giờ thì cảnh báo `⚠ Tài liệu đã cũ: lấy … trước — bấm ↻ để làm mới`.
- Cache `context/` của thẻ review (peer code/design) gồm cả cây task implement được liên kết — task implement và các sub-task của nó, tìm trong `issues` và `related` của sprint — dưới các mục `## Related Implement task · <KEY>` / `## Related <sub-task> · <KEY>`, kèm trang Confluence của chúng khi adapter có `getIssueContext` và DocSource đọc được. Prompt peer review chỉ thêm câu trỏ vào các mục Related khi `index.json` của cache thẻ review có `implementKey` đúng bằng key task implement được liên kết (ghi lúc lấy cache từ danh sách sub-task của chính monitor — không khớp từ văn bản bất kỳ trong `jira.md`); `implement-task.md` vẫn là tóm tắt What/Why/Analyze của sub-task Analyze.
- Thẻ review đang mở có cache nhưng `index.json` không có `implementKey` khớp (cache cũ trước khi có cây Related, hoặc sau khi liên kết đổi) được lấy lại **một lần** khi cây task implement của nó tìm thấy trong `issues` hoặc `related`; nếu lần lấy đó lỗi thì giữ bản cache cũ và chờ người bấm ↻ thủ công.

## 3. UI: bản cũ vẫn truy cập được nhưng không làm rối

Nguyên tắc: **mặc định chỉ thấy bản mới nhất; bản cũ nằm sau một nút trong trình xem tài liệu.**

1. **Card / chip giữ nguyên**: mỗi tài liệu một chip, luôn mở bản mới nhất. Chỉ thêm dấu `⚠` trên chip khi tài liệu lỗi thời (tooltip: lý do). Không thêm chip, không liệt kê phiên bản trên card.
2. **DocDialog có bộ chọn phiên bản** ở tiêu đề, chỉ hiện khi file có từ 2 phiên bản:
   ```
   📄 design.md · ABC-101   [v5 · mới nhất ▾]  [So với bản trước]
   ```
   - Mỗi dòng: `v3 · review(design) · 14:20 · needs-fix` (lấy từ commit message, không cần dữ liệu mới).
   - Hiện 20 bản gần nhất, có "Xem thêm".
   - Chọn bản cũ → vẫn render markdown, mục lục, phóng to như thường, kèm dải báo: "Đang xem bản cũ v3 — [Về bản mới nhất]".
3. **"So với bản trước"**: bật/tắt chế độ diff giữa bản đang xem và bản ngay trước nó, dùng lại `FileDiff` / `DiffLayout` của `features/diff`.
4. File review (`review-design.md`…) mỗi vòng là một phiên bản trong cùng bộ chọn → các vòng review cũ không thành chip riêng.

Không làm: trang lịch sử riêng, nút khôi phục / rollback trên UI (hiếm dùng, làm tay bằng git), sửa bản cũ.

### API

| Endpoint | Mô tả |
|---|---|
| `GET /api/doc?key&file&rev=<sha>` | Như hiện tại; thêm `rev` tuỳ chọn → `git show <sha>:<file>` trong repo task. `rev` phải khớp `^[0-9a-f]{7,40}$`, file vẫn phải nằm trong danh sách docs của card |
| `GET /api/doc/versions?key&file&skip=0` | `[{ sha, n, at, message }]`, mới nhất trước, tối đa 20 mỗi lần |
| `GET /api/doc/diff?key&file&from=<sha>&to=<sha>` | Patch unified giữa hai bản (cho "So với bản trước") |

Không áp dụng cho tài liệu `context/` (đã có cache riêng, làm mới bằng nút ⟳).

## 4. Thứ tự làm

1. Đo (2.1) và skill theo tham chiếu (2.2) — nhỏ, độc lập.
2. Repo lịch sử (2.5) — nền cho mọi phần sau.
3. Chuỗi đầu vào (2.3), review vòng sau (2.6), lỗi thời (2.7).
4. API + UI (mục 3).
5. Bản đồ context (2.4) — chỉ khi số liệu ở bước 1 cho thấy context là phần nặng.

## 5. Rủi ro

- Agent bỏ qua chỉ dẫn "đọc INDEX trước" / "chỉ đọc đầu vào chính" → đo lại bằng 2.1; chỉ dẫn là gợi ý, không chặn.
- Agent quên dòng `based-on` → coi như "không rõ", không đánh dấu lỗi thời (không báo nhầm).
- Repo lịch sử hỏng hoặc bị xoá tay → runner tạo lại repo mới, mất lịch sử cũ nhưng chạy tiếp được; ghi cảnh báo vào log.
- Harness không đọc được SKILL.md theo đường dẫn → `inlineSkill: true` (giữ cách cũ).
