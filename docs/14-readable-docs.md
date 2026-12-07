# 14. Doc agent dễ đọc

> **Kết luận:** giữ đủ nội dung agent muốn truyền đạt, nhưng đổi **thứ tự và cách xếp lớp**. Phần đầu dưới 120 từ là kết luận và điều bạn phải quyết. Phần thân dùng bảng, sơ đồ mermaid và code. Phần chi tiết cho agent sau được gập lại. Từ lần chạy thứ hai, doc chỉ ghi thay đổi. Bỏ format speckit.
>
> Bản thiết kế: [canvas "Doc dễ đọc"](https://claude.ai/artifact/DeGaxswJDv7yJWTdAWcWKR). A là bản tin (lần chạy đầu), C là thay đổi trước (lần chạy lại), D là `design.md` kỹ thuật cho FE React. B (bàn quyết định có nút bấm) để sau, xem §7.

## 1. Vấn đề

- `analysis.md` của ABC-103 dài **2.158 từ** (khoảng 9 phút đọc với 238 từ/phút), trong khi đầu vào chỉ là một dòng tiêu đề Jira. 10 câu hỏi cho BA nằm ở đề mục thứ 9, sau khoảng 1.500 từ.
- Agent viết dài vì RLHF thưởng cho câu trả lời dài hơn (Singhal et al. 2023). Vì vậy độ dài không tự sửa được: phải có **ngân sách chữ ghi rõ trong skill**.

## 2. Cơ sở

| Nguyên tắc | Nguồn | Quy tắc rút ra |
|---|---|---|
| Bộ nhớ làm việc chỉ giữ được khoảng 4 nhóm thông tin | Cowan 2001, *BBS* | Tối đa 3 điểm "cần bạn quyết", danh sách dài thì gom nhóm |
| Người dùng chỉ đọc khoảng 20% số chữ; đọc được một nửa khi trang dưới 111 từ | Nielsen 2008, NN/g | Phần tóm tắt dưới 120 từ |
| Mắt lướt theo đề mục (layer-cake) khi đề mục mô tả đúng nội dung | NN/g, eye-tracking 2006–2017 | Đề mục ghi kết luận, không ghi tên mục chung chung |
| Chi tiết thừa làm hiểu kém đi; đánh dấu và chia nhỏ giúp hiểu tốt hơn | Mayer; Schneider et al. 2018; Rey et al. 2019 | Không viết mục rỗng; checklist tự kiểm để ra khỏi phần bạn đọc |
| Người đã quen việc bị chậm lại bởi thông tin họ đã biết | Kalyuga et al. 2003 | Lần chạy lại: chỉ ghi thay đổi |
| Bảng và sơ đồ giúp tìm và so sánh nhanh hơn văn xuôi | Larkin & Simon 1987 | So sánh, file, state, luồng: dùng bảng hoặc mermaid |
| Kết luận lên đầu; câu khoảng 15 từ; câu chủ động | US Army AR 25-50 | Văn phong |
| Màu được nhận ra trước khi kịp chú ý, nhưng tô quá nhiều thì mất tác dụng | Healey & Enns 2012; von Restorff | 4 loại alert cố định, mỗi màn hình tối đa 3 khối |
| Đánh dấu bằng chữ cho hiệu ứng lớn hơn đánh dấu bằng hình | Schneider et al. 2018 | Nhãn chữ là chính, màu và icon chỉ hỗ trợ |
| 4–6,5% nam giới châu Á bị mù màu đỏ–lục | Birch 2012 | Không dùng màu làm tín hiệu duy nhất |
| Icon cần nhãn chữ; emoji bị hiểu khác nhau giữa các nền tảng | NN/g; Miller et al. 2016 | Không dùng emoji; board tự vẽ icon kèm chữ |

## 3. Định dạng chung cho mọi doc

```markdown
# <Tên task hoặc kết luận ngắn>

<Tóm tắt: 2–4 câu, ≤ 120 từ. Kết luận trước, rồi phạm vi, rồi size.>

> [!IMPORTANT]
> Q2. <câu hỏi>? Giả định: <…>. Sai thì: <…>.

> [!WARNING]
> <rủi ro trong 1–2 câu>

## <Đề mục nói kết luận>
<bảng, mermaid hoặc code, không viết đoạn văn dài>

## Chi tiết
<mọi thứ agent sau cần: AC đầy đủ, FR, bằng chứng, nguồn đã đọc, checklist tự kiểm>
```

**Quy tắc:**

1. **Lớp trên cùng:** tiêu đề, tóm tắt và tối đa 3 khối alert. Tất cả phải nằm trên một màn hình.
2. **Bốn loại alert cố định**, không dùng loại nào khác:

   | Cú pháp | Board hiển thị | Icon | Màu |
   |---|---|---|---|
   | `[!IMPORTANT]` | Cần bạn quyết | người | `you` |
   | `[!WARNING]` | Rủi ro | tam giác | `danger` |
   | `[!NOTE]` | Giả định | chữ i | `chip` |
   | `[!TIP]` | Đã xong / kết quả | dấu tích | `ok` |

3. **"Cần bạn quyết":** tối đa 3 câu, chọn những câu ảnh hưởng cao. Mỗi câu ghi giả định và hậu quả nếu giả định sai. Các câu còn lại đưa xuống `## Chi tiết`.
4. **Ngân sách chữ, không tính phần `## Chi tiết`:**

   | Size | Ngân sách |
   |---|---|
   | S | ~300 từ |
   | M | ~600 từ |
   | L | ~1.000 từ |

   Code, bảng và mermaid không tính vào ngân sách.
5. **Đề mục ghi kết luận**, ví dụ "Size M, phần nặng là test bằng Excel thật". Không đặt đề mục chung chung như "Complexity".
6. **Không viết mục rỗng.** Không có nội dung thì bỏ hẳn, không ghi "Không áp dụng".
7. **Văn phong:**
   - Câu khoảng 15 từ, câu chủ động.
   - Nhắc lại bằng ID (AC-3, Q2, FR-005), không chép lại nội dung.
   - Không dùng emoji. Không in đậm cả câu.
8. **Lần chạy lại** (đã có phiên bản trước; prompt có dòng `changes/` hoặc `Current versions`):
   - Mở đầu bằng `> [!TIP]` tóm tắt điều mới.
   - Tiếp theo là `## Thay đổi so với lần trước`: bảng với cột Loại (`+ mới` / `~ đổi` / `− đóng`), cột Nội dung, cột ID.
   - Phần không đổi chỉ ghi một dòng, rồi đến `## Chi tiết`.
9. **Ngôn ngữ:** đề mục và nội dung viết bằng tiếng Việt. ID, tên file, code và từ khoá alert giữ nguyên.

## 4. Nội dung riêng của từng doc

| Doc (skill) | Lớp trên cùng | Thân | `## Chi tiết` |
|---|---|---|---|
| `analysis.md` (requirement-analyzer) | Phạm vi, size, ≤ 3 câu hỏi BA ảnh hưởng cao, rủi ro | Bảng phạm vi (trong / ngoài); bảng size 4 dòng | User story và AC đầy đủ, FR, SC, edge case, mọi câu hỏi BA kèm giả định, file liên quan, nguồn đã đọc hoặc thiếu |
| `design-options.md` (solution-designer `options`) | Phương án đề xuất và lý do trong 1 câu | Bảng so sánh: phương án × công sức × rủi ro × ảnh hưởng × estimate | Mô tả từng phương án |
| `design.md` (solution-designer `write`) | Giải pháp trong 3 câu; quyết định cần bạn chốt; rủi ro | Xem §4.1 | Phương án đã loại, đối chiếu `AGENTS.md`, bảng test → AC |
| `PLAN.md` (plan-writer) | Thay đổi gì, bao nhiêu file, có câu hỏi mở không | Cây thư mục; các bước có thứ tự; bảng test → AC | Phần ngoài phạm vi, ghi chú cho người implement |
| `review-*.md` (reviewer) | Số finding theo mức; finding chặn merge (nếu có) | Bảng: mức · file:dòng · vấn đề · đề xuất | Các mục đã kiểm và đạt; lần review lại: trạng thái từng finding cũ |
| `implement-report.md` (code-implementer) | Verify đạt hay không; điểm cần nhìn kỹ | Bảng file đã đổi; cách xử lý từng finding | Log verify khi fail |
| `test-checklist.md` (test-assistant) | Số case; case rủi ro cao nhất | Checklist theo AC | Dữ liệu test |

### 4.1 `design.md` kỹ thuật (FE React)

**Bắt buộc với task có UI:**

| Mục | Dạng |
|---|---|
| Cây component | Mermaid `flowchart TD`; class `new` / `changed` / `reused` (khác kiểu viền, không chỉ khác màu) |
| Cây thư mục | Code block `tree`; chỉ hiện nhánh có thay đổi; mỗi dòng có nhãn `+ mới` / `~ sửa` / `= dùng lại` |
| Type và hàm chính | Code block `ts`: interface props, DTO, chữ ký hàm; chú thích AC ngay cạnh |
| Contract API | Code block `http` lấy từ Swagger hoặc tài liệu BE. Chưa có thì ghi nhãn **nháp**, kèm `> [!WARNING]`, không bao giờ đoán |
| State nằm ở đâu | Bảng: state · nằm ở đâu (local / context / store / URL / server cache) · nguồn sự thật · khi nào reset |
| Ma trận trạng thái UI | Bảng: component × đang tải / rỗng / lỗi / không có quyền / dữ liệu dài |
| Luồng chính | Mermaid `sequenceDiagram` |

**Chỉ ghi khi task có liên quan:** routing; form và validate; hiệu năng (virtualize, Web Worker); dependency mới (tên gói, dung lượng, lý do); a11y; i18n và định dạng; feature flag.

Stack của dự án (store, thư viện fetch, router) lấy từ `AGENTS.md` của repo FE, không đoán.

## 5. Board hiển thị doc

| Tính năng | Cách làm | Ghi chú |
|---|---|---|
| Alert GitHub | Override component `blockquote` trong `Markdown.tsx`: dòng đầu là `[!KIND]` thì vẽ khối có icon, nhãn tiếng Việt và token màu. Loại không biết thì hiện như blockquote thường | Không thêm dependency. HTML thô vẫn tắt |
| Gập `## Chi tiết` | Từ đề mục `## Chi tiết` tới hết doc: gập lại, mặc định đóng, có nút "Xem chi tiết (N mục)" | Outline (`sections.ts`) vẫn liệt kê các mục bên trong |
| Thời gian đọc | Chip ở đầu doc: `đọc ~N phút`, tính bằng số từ ngoài `## Chi tiết` chia 238 | Brysbaert 2019 |
| Highlight code trong doc | Gắn `lowlight` vào code block của streamdown; màu token theo theme, mỗi màu ≥ 4,5:1 | Thêm `lowlight` thành dependency trực tiếp của `monitor/web` (đã có sẵn trong cây phụ thuộc qua `@git-diff-view`). Ghi lý do trong commit body |
| Highlight diff | Bật highlight của `@git-diff-view`, truyền ngôn ngữ theo đuôi file | Tên prop chưa kiểm chứng (nhớ là `diffViewHighlight`) |
| Token màu | `--color-danger-soft` (nền alert rủi ro), sáng và tối | Nhánh `feat/run-progress` cũng thêm token này: nhánh nào merge sau thì dùng lại, không thêm lần hai |

## 6. Kế hoạch

Mọi bước giao cho opencode (agent `coder`) qua skill `opencode-delegate`; tôi review diff và chạy test. Có thay đổi trong `monitor/` thì chạy `npm test`; có thay đổi UI thì chạy thêm `npm run e2e`.

| Bước | Việc | File | Xong khi |
|---|---|---|---|
| **D0** | Tài liệu này | `docs/14-readable-docs.md`, `AGENTS.md` (thêm dòng docs/14, docs tiếp theo đánh số 15) | Bạn duyệt |
| **D1** | Alert GitHub trên board | `web/app/src/features/doc/Markdown.tsx`, `Alert.tsx` mới, `index.css` (token) | Unit test 4 loại alert, loại lạ và blockquote thường; e2e: fixture có đủ 4 loại hiện đúng nhãn; sáng và tối đều qua tương phản |
| **D2** | Gập `## Chi tiết` và chip thời gian đọc | `Markdown.tsx` hoặc `sections.ts`, `features/doc/index.tsx` | Unit test: tách đúng tại `## Chi tiết`, không có đề mục đó thì hiện tất cả, số phút đúng; e2e: mở / đóng; outline vẫn có các mục |
| **D3** | Highlight code (doc và diff) | `Markdown.tsx`, `features/diff/FileDiff.tsx`, `package.json` của `monitor/web`, CSS token | Unit test ánh xạ đuôi file → ngôn ngữ; e2e: code block `ts` có span token; diff `.tsx` có màu; ngôn ngữ lạ hiện chữ thường |
| **D4** | Quy tắc viết chung trong mọi skill | 6 file `.agents/skills/*/SKILL.md`: khối "Write for the human (docs/14)" ngay đầu mục Output, giống hệt nhau ở cả 6 skill | Test: cả 6 skill chứa khối này, giống nhau từng byte; skill-form round trip vẫn đạt |
| **D5** | Template riêng từng doc (§4, §4.1) | `requirement-analyzer` (bỏ speckit), `solution-designer`, `plan-writer`, `reviewer`, `code-implementer`, `test-assistant` | Heading `## Report status (Work Monitor)` giữ nguyên; test skill-form đạt; `docs/02`, `docs/09` hết nhắc speckit, trỏ sang docs/14 |
| **D6** | Thử trên lần chạy thật | Demo 4318: chạy analyze → design → plan cho ABC-103 bằng opencode | Mỗi doc nằm trong ngân sách chữ (§3.4); phần đầu ≤ 120 từ; alert, mermaid và highlight hiện đúng; chỉnh skill theo kết quả, tối đa 2 vòng |

Thứ tự: D0 → D1 → D2 → D3 làm phía board; D4 → D5 làm phía skill, có thể chạy song song với D1–D3 vì không đụng cùng file. D6 làm sau cùng.

**Thứ tự merge với các nhánh khác:**
1. `chore/remove-unused-agents`
2. `feat/run-progress`
3. `feat/readable-docs`
4. Trạng thái "đang chờ" thay cho cột "Chờ người khác"

`feat/readable-docs` tạo từ `chore/remove-unused-agents`, nên phải rebase sau khi bước 1 vào main.

### Kết quả D6 (2026-12-07, demo 4318, opencode)

Số từ tính ngoài `## Chi tiết`, không tính code, bảng, mermaid.

| Doc | Ngoài Chi tiết | Tóm tắt | Alert | Nhận xét |
|---|---|---|---|---|
| ABC-103 `analysis.md` | 308 / ~600 (M) | 83 | 3 | Tóm tắt mở bằng thiếu sót đầu vào thay vì kết luận |
| ABC-103 `design.md` | 495 / ~600 | 99 | 2 | Đủ mục §4.1; khối `http` mở bằng comment nên board không highlight |
| ABC-103 `PLAN.md` | 575 / ~600 | 119 | 3 | Tóm tắt 6 câu, quá 2–4 câu |
| ABC-103 `design.md` chạy lại | 379 | 89 | 3 | Đúng dạng chạy lại (`[!TIP]` + bảng thay đổi); `http` đúng dạng |
| ABC-120 `analysis.md` | 263 / ~600 | 80 | 4 | Tóm tắt đúng; tách Q1–Q3 thành 3 khối `[!IMPORTANT]` |

Đã sửa sau 2 vòng:
- **Board:** dòng `based-on` (docs/09) hiện thành chữ ở đầu doc, nay đã ẩn; đề mục mỗi phần mất khoảng cách phía trên, nay đã có.
- **Skill:** tóm tắt 2–4 câu, câu đầu là kết luận; khối `http` bắt đầu bằng dòng request hoặc `HTTP/1.1 200 OK`; mỗi loại alert tối đa một khối.

Quy tắc "mỗi loại alert một khối" được kiểm lại ở mục dưới.

### Kiểm lại quy tắc alert (2026-12-07)

Chạy 2 hành động trên demo 4318 (opencode), cùng thẻ ABC-120: `analyze`, rồi `design` đọc `analysis.md` vừa sinh. Không sửa skill. Lần D6 trước, `analysis.md` của ABC-120 có 3 khối `[!IMPORTANT]`; lần này gộp thành 1.

| Doc | Alert | Tóm tắt (từ) | Ngoài Chi tiết (từ, không tính code, bảng, đề mục) | Kết quả |
|---|---|---|---|---|
| ABC-120 `analysis.md` | 1 IMPORTANT, 1 WARNING | 72 | 231 / ~600 (M) | Đạt |
| ABC-120 `design.md` | 1 IMPORTANT, 1 WARNING | 68 | 422 / ~600 (M) | Đạt |

Quy tắc "mỗi loại alert tối đa một khối" đạt trên cả hai doc. Tóm tắt dưới 120 từ và là kết luận. Chỉ kiểm 2 doc của 1 thẻ, nên chưa đo trên reviewer hay doc chạy lại.

## 7. Câu hỏi mở và để sau

- **B · bàn quyết định (xong):** dưới nội dung doc có panel "Quyết định" với mỗi câu của khối `[!IMPORTANT]` một dòng và nút "Giữ giả định / Sửa / Gửi BA", lưu vào `.agent-work/<KEY>/decisions.json`; lần chạy sau đọc file này (`/api/doc/decisions`, `/api/doc/decision`).
- **Template Confluence của team:** `solution-designer` vẫn ưu tiên template trong `AGENTS.md` của repo FE khi publish lên Confluence. Định dạng ở đây áp dụng cho `design.md` trong `.agent-work`.
- **Ngân sách chữ và ngưỡng 120 từ** suy ra từ nghiên cứu, chưa đo trên chính người dùng. D6 sẽ chỉnh lại.
- **Tốc độ đọc tiếng Việt** chưa kiểm chứng; con số 238 từ/phút là của tiếng Anh.
