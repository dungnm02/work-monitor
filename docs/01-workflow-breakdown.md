# Workflow Breakdown — Làm Task & Review Code

## Cấu trúc Jira

```
Task Implement (author)                Task Review (reviewer)
├── Analyze                            ├── Review Design
├── Design                             └── Review Implementation
├── Implement
└── Self Test

Task Review  ── "relates to" ──▶  Task Implement
```

| Quy tắc | Nội dung |
|---|---|
| **Sub-task của Task Implement** | Đúng 4 cái: Analyze, Design, Implement, Self Test. Không có sub-task Integrate. |
| **Sub-task của Task Review** | Đúng 2 cái: Review Design, Review Implementation. Không có sub-task Fix Review. |
| **Liên kết** | Task Review trỏ tới Task Implement bằng issue link **"relates to"**. Task Review **không** là task cha của Task Implement. |
| **Request changes** | Không có bước riêng trong tài liệu, không có issue, **không log giờ**. Author xử lý trong buffer rồi báo reviewer; reviewer re-review ngay tại RD/RI. |
| **Buffer** | A7 cộng giờ dự phòng cho phần xử lý comment. Vượt buffer → điều chỉnh Remaining ở D8; quá 2 vòng → trao đổi trực tiếp (X4). |

## Nguyên tắc chia bước

| Tiêu chí | Áp dụng |
|---|---|
| **Minimum Executable Unit** | Mỗi bước là việc nhỏ nhất làm liền một mạch, không cần chia nhỏ thêm, kết quả kiểm chứng được. |
| **Single action-oriented verb** | Mỗi bước bắt đầu bằng **một động từ**: Nhận, Đọc, Ghi, Tạo, Chuyển, Log, Chạy, Duyệt, Sửa, Gửi... |
| **Boundaries** | Mỗi bước có **Bắt đầu khi** (trigger / input) và **Xong khi** (output kiểm chứng được). Không có output → chưa xong. |

Ký hiệu: 🔁 = vòng lặp · 👤 Author · 🔍 Reviewer · 🤖 Agent

## Phân loại mức độ AI

| Label | Tên | Khi nào gán | Người làm gì |
|---|---|---|---|
| 🟢 **FA** | Full AI Automation | Thao tác cơ học, hoặc kết quả **máy tự kiểm được** (pass/fail, status, số giờ tính từ timestamp). Sai thì rẻ, dễ phát hiện | Không xem từng lần, chỉ xem khi báo lỗi |
| 🔵 **AL** | AI Lead + Human Review | AI tạo ra sản phẩm (tóm tắt, code, văn bản), **người đọc được để bắt lỗi** trước khi dùng | Duyệt / sửa output của AI |
| 🟡 **HL** | Human Lead + AI Support | Cần **phán đoán, bối cảnh dự án, hoặc chịu trách nhiệm** (estimate, chọn giải pháp, duyệt, test tay) | Tự làm; AI gợi ý, soạn nháp, phản biện |
| 🔴 **HO** | Human Only | **Quyết định có trách nhiệm** hoặc cam kết với người khác. Không giao AI | Tự làm toàn bộ |

> **Điều kiện để 🟢 FA thật sự chạy được:**
> - Thao tác Jira (tạo task, chuyển status, log time) cần **Jira API / Jira Automation / MCP** cho agent.
> - Log time tự động cần **timestamp được ghi lại** ở các mốc (xem Ghi chú cải tiến #1).
>
> Chưa có các điều kiện này thì những bước FA tạm thời vẫn làm tay. Khi đó chúng là ứng viên tự động hoá đầu tiên.

---

## PHẦN 1 — LUỒNG LÀM TASK (Author 👤)

### Phase A — Tiếp nhận & Phân tích

| # | Hành động | Bắt đầu khi | Xong khi | Mức AI |
|---|---|---|---|---|
| A1 | **Nhận** yêu cầu | Có yêu cầu được giao (ticket/tin nhắn) | Ghi lại link yêu cầu + **thời điểm nhận** (dùng để log time Analyze) | 🔴 HO |
| A2 | **Đọc** BA docs | A1 xong | Có danh sách yêu cầu nghiệp vụ / acceptance criteria | 🔵 AL — AI trích AC, người đối chiếu bản gốc |
| A3 | **Đọc** UI docs | A1 xong | Có danh sách màn hình / component bị ảnh hưởng | 🔵 AL — AI liệt kê, người kiểm tra lại |
| A4 | **Đọc** Design docs hiện có | A1 xong | Biết kiến trúc / luồng hiện tại liên quan | 🔵 AL — AI tóm tắt phần liên quan |
| A5 | **Đọc** source code liên quan | A2–A4 xong | Có danh sách module/file bị ảnh hưởng | 🔵 AL — AI tìm file ảnh hưởng (việc agent làm tốt nhất) |
| A6 | **Gửi** câu hỏi mở cho BA/PO | A2–A5 xong | Câu hỏi đã gửi, mỗi câu kèm **giả định tạm** (hoặc ghi "không có"). Không chờ trả lời | 🟡 HL — AI soạn nháp câu hỏi, người chọn và gửi |
| A7 | **Ước lượng** thời gian | A5–A6 xong | Có số giờ cho từng phần: Analyze, Design, Implement, Self Test + **buffer cho việc xử lý comment review** — dựa trên giả định ở A6 | 🟡 HL — người chịu trách nhiệm, AI gợi ý độ phức tạp |

> Ngoài phạm vi Phase A: không thiết kế giải pháp chi tiết (thuộc Phase D).

### Phase B — Tạo task & sub-task

| # | Hành động | Bắt đầu khi | Xong khi | Mức AI |
|---|---|---|---|---|
| B1 | **Tạo** Task Implement | A7 xong | Task tồn tại, có mô tả + link yêu cầu + estimate (gồm buffer) | 🔵 AL — AI soạn mô tả từ kết quả Phase A |
| B2 | **Tạo** sub-task Analyze | B1 xong | Sub-task tồn tại dưới Task Implement | 🟢 FA |
| B3 | **Tạo** sub-task Design | B1 xong | Như trên | 🟢 FA |
| B4 | **Tạo** sub-task Implement | B1 xong | Như trên | 🟢 FA |
| B5 | **Tạo** sub-task Self Test | B1 xong | Như trên | 🟢 FA |
| B6 | **Tạo** Task Review | B1 xong | Task tồn tại, assign reviewer | 🟢 FA |
| B7 | **Tạo** sub-task Review Design (🔍) | B6 xong | Assign reviewer | 🟢 FA |
| B8 | **Tạo** sub-task Review Implementation (🔍) | B6 xong | Assign reviewer | 🟢 FA |
| B9 | **Liên kết** Task Review với Task Implement bằng **"relates to"** | B1, B6 xong | Link hiển thị ở cả 2 task | 🟢 FA |

> **Không tạo sub-task Fix Review** (design lẫn implement). Comment review author xử lý ngoài workflow, trong buffer; không log giờ, không mở lại sub-task đã Done.
> B2–B9 giống hệt nhau ở mọi task → một template + Jira Automation là thay được cả 8 bước.

### Phase C — Đóng Analyze

| # | Hành động | Bắt đầu khi | Xong khi | Mức AI |
|---|---|---|---|---|
| C1 | **Chuyển** Analyze: Todo → In Progress | B9 xong | Status = In Progress | 🟢 FA |
| C2 | **Log** time Analyze | C1 xong | Đã log = (thời điểm xong A7) − (thời điểm nhận A1) | 🟢 FA — tính từ timestamp |
| C3 | **Chuyển** Analyze: In Progress → Done | C2 xong | Status = Done | 🟢 FA |

### Phase D — Design

| # | Hành động | Bắt đầu khi | Xong khi | Mức AI |
|---|---|---|---|---|
| D1 | **Chuyển** Design: Todo → In Progress | C3 xong | Status = In Progress, ghi thời điểm bắt đầu | 🟢 FA |
| D2 | **Phân tích** giải pháp mới | D1 xong | Có phương án chọn + lý do (so với phương án loại) | 🟡 HL — AI đề xuất phương án và trade-off, người chọn |
| D3 | **Cập nhật** design lên Confluence | D2 xong | Trang Confluence có link, phản ánh đủ D2 | 🔵 AL — AI viết trang theo D2, người duyệt |
| D4 | **Log** time Design | D3 xong | Đã log = D1 → D3 | 🟢 FA |
| D5 | **Chuyển** Design: In Progress → In Review | D4 xong | Status = In Review | 🟢 FA |
| D6 | **Gửi** yêu cầu review design cho reviewer | D5 xong | Reviewer đã nhận link Confluence + link Task Review (→ sang luồng R-D) | 🟢 FA — tự gửi khi đổi status |

> Request changes (RD9a): author xử lý **ngoài tài liệu này**, trong buffer; Design giữ In Review. Reviewer re-review tại RD.

**Đóng Phase D**

| # | Hành động | Bắt đầu khi | Xong khi | Mức AI |
|---|---|---|---|---|
| D7 | **Chuyển** Design → Done | Review Design = Done | Status = Done | 🟢 FA |
| D8 | **Cập nhật** Remaining time của Task Implement trên Jira | D7 xong | Remaining phản ánh giải pháp đã duyệt; phần xử lý comment vượt buffer → trừ ở đây | 🟡 HL — người chốt số, AI gợi ý từ design |

### Phase E — Implement + tích hợp BE

> Bộ công cụ dùng chung cho mọi agent: 8 skill trong [.agents/skills/](../.agents/skills/) (cài bằng `npx skills add`), `AGENTS.md`, `npm run verify` + pre-commit hook — xem [templates/README.md](../templates/README.md).

> Author tự quyết khi design đủ chắc để bắt đầu plan (E3).

| # | Hành động | Bắt đầu khi | Xong khi | Mức AI |
|---|---|---|---|---|
| E1 | **Chuyển** Implement: Todo → In Progress | D6 xong | Status = In Progress, ghi thời điểm bắt đầu | 🟢 FA |
| E2 | **Xác nhận** câu hỏi BA (A6) đã có trả lời | E1 xong | Mọi câu đã trả lời; giả định sai → đã cập nhật design / estimate | 🟡 HL — AI so câu trả lời với giả định, người xác nhận |
| E3 | **Chạy** skill `plan-writer` | E2 xong | 🤖 Agent ghi xong `PLAN.md` (bối cảnh, file sẽ sửa, cách làm, câu hỏi mở, kế hoạch test) | 🔵 AL — duyệt ở E5 |
| E4 | **Trả lời** câu hỏi mở trong `PLAN.md` | E3 xong | Không còn câu hỏi mở, agent đã cập nhật plan | 🟡 HL — cần bối cảnh nghiệp vụ |
| E5 | **Duyệt** `PLAN.md` | E4 xong | Plan khớp AC (A2) + design (D3), không có thay đổi ngoài phạm vi. Sai → quay lại E3/E4 | 🟡 HL — người duyệt, có thể nhờ agent khác phản biện |
| E6 | **Chạy** skill `code-implementer` | E5 xong | 🤖 Agent code xong theo plan và tự báo `npm run verify` pass | 🔵 AL — duyệt ở E9 |
| E7 | **Chạy** `npm run verify` (tự chạy, không tin lời agent) | E6 xong | Lint + type check + unit test pass | 🟢 FA |
| E8 | **Chạy** skill `reviewer` (target=code) bằng **agent khác / phiên mới** | E7 xong | 🤖 Có danh sách finding theo mức độ | 🟢 FA — output là đầu vào cho E9 |
| E9 | **Duyệt** diff + finding | E8 xong | Có danh sách lỗi cần sửa (hoặc "không có") | 🟡 HL — người đọc diff, finding của AI hỗ trợ |
| E10 | 🔁 **Sửa** lỗi từ E9 (giao agent) | E9 có lỗi | Lặp E7–E10 đến khi E9 = "không có" | 🔵 AL |
| E11 | **Xác nhận** API BE đã sẵn sàng | E10 xong | API đã deploy lên môi trường dev/staging + có tài liệu (Swagger/OpenAPI) | 🟡 HL — AI gọi thử endpoint, người xác nhận với BE |
| E12 | **Đối chiếu** API contract với code FE | E11 xong | Request/response, field, kiểu dữ liệu, mã lỗi khớp với mock FE; chỗ lệch đã ghi lại | 🔵 AL — AI so Swagger với type/mock |
| E13 | **Chuyển** FE từ mock sang API thật | E12 xong | FE gọi endpoint thật, mock đã gỡ / tắt | 🔵 AL |
| E14 | **Chạy** luồng chính với BE thật | E13 xong | Luồng chính chạy end-to-end, hoặc có danh sách lỗi | 🟡 HL — người thao tác, AI đọc network/log |
| E15 | 🔁 **Sửa** lỗi tích hợp phía FE | E14 có lỗi FE | Lỗi FE đã sửa, chạy lại E14 pass | 🔵 AL |
| E16 | 🔁 **Báo** BE lỗi phía BE | E14 có lỗi BE | BE đã nhận ticket/tin nhắn có request, response, bước tái hiện. Chờ BE fix → E14 | 🔵 AL — AI soạn bug report, người gửi |
| E17 | **Log** time Implement | E14–E16 xong | Đã log = E1 → E16 (trừ thời gian chờ BE fix) | 🟢 FA |
| E18 | **Chuyển** Implement → Done | E17 xong | Status = Done | 🟢 FA |

> Ranh giới: phase này chỉ **phát hiện và báo** lỗi BE, không sửa code BE. Nếu BE chưa sẵn sàng ở E11 → báo lead, có thể tạo PR với mock để review sớm phần UI (ghi rõ "chưa integrate" trong PR).
> Plan sai ở E5 → sửa plan, không sửa code. Code chỉ bắt đầu khi plan đã duyệt.

### Phase I — Self Test (FE)

| # | Hành động | Bắt đầu khi | Xong khi | Mức AI |
|---|---|---|---|---|
| I1 | **Chuyển** Self Test: Todo → In Progress | E18 xong | Status = In Progress, ghi thời điểm bắt đầu | 🟢 FA |
| I2 | **Self test** theo acceptance criteria | I1 xong | Từng AC (A2) có kết quả Pass/Fail; Fail → sửa lỗi trong buffer rồi test lại (không mở lại sub-task, không log giờ) | 🟡 HL — AI sinh checklist test từ AC, người test |
| I3 | **Self test** các trường hợp biên | I2 pass | Đã kiểm tra: loading, empty, API lỗi/timeout, phân quyền, validate form, responsive, các trình duyệt cần hỗ trợ | 🟡 HL |
| I4 | **Ghi** bằng chứng test | I3 pass | Có screenshot/video luồng chính để đính kèm PR | 🟡 HL |
| I5 | **Log** time Self Test | I4 xong | Đã log = I1 → I4 | 🟢 FA |
| I6 | **Chuyển** Self Test → Done | I5 xong | Status = Done | 🟢 FA |

> Test lại sau comment review không mở lại sub-task — ghi kết quả vào comment PR.
> I2–I4 có thể lên 🔵 AL nếu sau này có E2E test (Playwright/Cypress): AI viết test theo AC, test tự chạy và chụp màn hình.

### Phase F — Bàn giao code

| # | Hành động | Bắt đầu khi | Xong khi | Mức AI |
|---|---|---|---|---|
| F1 | **Commit** thay đổi | I6 xong | Pre-commit hook pass; commit message theo convention, có mã task | 🟢 FA — hook kiểm tra |
| F2 | **Push** branch | F1 xong | Branch có trên remote | 🟢 FA |
| F3 | **Tạo** PR | F2 xong | PR có mô tả, link Task Implement, link design, bằng chứng test (I4) | 🔵 AL — AI viết mô tả PR |
| F4 | **Gửi** yêu cầu review PR cho reviewer | F3 xong | Reviewer đã được assign trên PR (→ sang luồng R-I) | 🟢 FA |

### Phase H — Đóng task

| # | Hành động | Bắt đầu khi | Xong khi | Mức AI |
|---|---|---|---|---|
| H1 | **Kiểm tra** mọi sub-task của Task Implement | PR được Approve | Analyze, Design, Implement, Self Test đều Done | 🟢 FA |
| H2 | **Chuyển** Task Implement (cha) → Done | H1 xong | Status = Done | 🟢 FA |

> Task Review do reviewer đóng ở RI12. Ngoài phạm vi: merge, deploy (không thuộc trách nhiệm author).

---

## PHẦN 2 — LUỒNG REVIEW (Reviewer 🔍) — *suy luận bổ sung*

> Task Review là task riêng, liên kết Task Implement bằng **"relates to"**. Hai sub-task: Review Design, Review Implementation. Không có sub-task fix — comment review author xử lý ngoài workflow, trong buffer.
>
> Trên Work Monitor, RD5 và RI6 do skill `reviewer` (mode `peer`) chạy từ nút Review của thẻ Review; các bước còn lại vẫn do người làm.

### R-D — Review Design

| # | Hành động | Bắt đầu khi | Xong khi | Mức AI |
|---|---|---|---|---|
| RD1 | **Nhận** yêu cầu review design | Author gửi (D6) | Có link Confluence + link Task Implement | 🟢 FA |
| RD2 | **Chuyển** Review Design: Todo → In Progress | RD1 xong | Status Review Design = In Progress; Task Review (cha) cũng sang In Progress nếu còn Todo | 🟢 FA |
| RD3 | **Đọc** BA docs / acceptance criteria | RD2 xong | Nắm được yêu cầu gốc (không chỉ đọc design) | 🔵 AL — AI tóm tắt AC |
| RD4 | **Đọc** design trên Confluence | RD3 xong | Hiểu giải pháp đề xuất | 🟡 HL — người phải tự hiểu, AI giải thích chỗ khó |
| RD5 | **Đối chiếu** design với checklist | RD4 xong | Đã check từng mục (xem Checklist Design) | 🔵 AL — AI chạy checklist, người xác nhận |
| RD6 | **Ghi** comment trên Confluence | RD5 xong | Mỗi vấn đề là 1 comment, có mức độ: Blocker / Major / Minor / Nit | 🔵 AL — AI soạn, người chọn và đăng |
| RD7 | **Quyết định** kết quả | RD6 xong | Approve (không còn Blocker/Major) **hoặc** Request changes | 🔴 HO |
| RD8 | **Log** time Review Design | RD7 xong | Đã log thời gian vòng review này | 🟢 FA |
| RD9a | **Báo** author cần sửa | RD7 = Request changes | Author nhận thông báo → xử lý ngoài workflow (buffer) | 🟢 FA |
| RD9b | **Chuyển** Review Design → Done | RD7 = Approve | Status = Done, báo author (D7) | 🟢 FA |

**🔁 Re-review:** khi author báo đã xử lý → chỉ **Đọc** phần thay đổi + **Kiểm tra** từng comment cũ đã được xử lý → RD7.

**Checklist Design**
- [ ] Đáp ứng đủ acceptance criteria, không thừa phạm vi
- [ ] Nhất quán với kiến trúc / pattern hiện có
- [ ] Ảnh hưởng tới module khác, API, DB (migration, backward compatibility)
- [ ] Xử lý lỗi, edge case, dữ liệu rỗng / lớn
- [ ] Bảo mật: phân quyền, dữ liệu nhạy cảm
- [ ] Hiệu năng: query, tải, cache
- [ ] Có kế hoạch test
- [ ] Estimate hợp lý so với giải pháp

### R-I — Review Implement

| # | Hành động | Bắt đầu khi | Xong khi | Mức AI |
|---|---|---|---|---|
| RI1 | **Nhận** yêu cầu review PR | Author gửi (F4) | Có link PR | 🟢 FA |
| RI2 | **Chuyển** Review Implementation: Todo → In Progress | RI1 xong | Status = In Progress, ghi thời điểm bắt đầu | 🟢 FA |
| RI3 | **Kiểm tra** CI của PR | RI2 xong | CI pass (fail → báo author ngay, dừng review) | 🟢 FA |
| RI4 | **Đọc** mô tả PR + design đã duyệt | RI3 xong | Biết PR phải làm gì | 🔵 AL — AI tóm tắt PR + design |
| RI5 | **Đọc** diff theo thứ tự: model/DB → logic → API → UI → test | RI4 xong | Đã đọc hết file trong diff | 🟡 HL — người đọc, AI giải thích đoạn khó |
| RI6 | **Đối chiếu** code với checklist | RI5 xong | Đã check từng mục (xem Checklist Code) | 🔵 AL — AI chạy skill `reviewer` (target=code), người xác nhận |
| RI7 | **Chạy** thử local (nếu thay đổi có logic/UI quan trọng) | RI6 xong | Đã xác nhận luồng chính chạy đúng | 🟡 HL |
| RI8 | **Ghi** comment trên PR | RI6–RI7 xong | Mỗi vấn đề 1 comment, có mức độ + gợi ý sửa | 🔵 AL — AI soạn, người chọn và đăng |
| RI9 | **Quyết định** kết quả | RI8 xong | Approve **hoặc** Request changes trên PR | 🔴 HO |
| RI10 | **Log** time Review Implement | RI9 xong | Đã log thời gian vòng review này | 🟢 FA |
| RI11a | **Báo** author đã comment xong | RI9 = Request changes | Author nhận thông báo → xử lý ngoài workflow (buffer) | 🟢 FA |
| RI11b | **Chuyển** Review Implementation → Done | RI9 = Approve | Status = Done, báo author (H1) | 🟢 FA |
| RI12 | **Chuyển** Task Review → Done | Review Design + Review Implementation = Done | Status = Done | 🟢 FA |

**🔁 Re-review:** khi author báo đã xử lý → **Kiểm tra** CI → **Đọc** chỉ commit mới → **Kiểm tra** từng comment cũ (resolve nếu ổn) → RI9.

**Checklist Code**
- [ ] Đúng logic so với spec / acceptance criteria
- [ ] Đúng design đã duyệt; lệch design phải có lý do
- [ ] Edge case: null, rỗng, giới hạn, lỗi mạng / timeout
- [ ] Xử lý lỗi không nuốt exception, không mất dữ liệu
- [ ] Bảo mật: validate input, phân quyền, không lộ secret / log dữ liệu nhạy cảm
- [ ] Hiệu năng: N+1 query, vòng lặp nặng, thiếu index
- [ ] Có test cho logic mới / bug fix; test có ý nghĩa
- [ ] Không có code thừa, code chết, debug log
- [ ] Theo convention: đặt tên, cấu trúc thư mục, commit message
- [ ] Code do agent sinh: kiểm tra kỹ phần "trông đúng" — import lạ, API không tồn tại, test giả pass

---

## Tổng hợp mức độ AI

| Label | Author (57 bước) | Reviewer (23 bước) | Tổng (80) |
|---|---|---|---|
| 🟢 FA — Full AI Automation | 29 (51%) | 12 (52%) | **41 (51%)** |
| 🔵 AL — AI Lead + Human Review | 14 (25%) | 6 (26%) | **20 (25%)** |
| 🟡 HL — Human Lead + AI Support | 13 (23%) | 3 (13%) | **16 (20%)** |
| 🔴 HO — Human Only | 1 (2%) | 2 (9%) | **3 (4%)** |

> Tính theo **số bước**, không theo thời gian. Bước 🟡 HL tuy ít nhưng chiếm phần lớn thời gian thực tế (estimate, duyệt, self test).

**Nhận xét**
1. **Phần lớn bước 🟢 FA là thao tác Jira** (tạo task, chuyển status, log time, thông báo). Đây là phần tốn công nhưng không tạo giá trị → **ưu tiên tự động hoá số 1**.
2. **🔵 AL tập trung ở việc đọc tài liệu, viết code, soạn văn bản** (design, PR, bug report). Đầu ra luôn có một bước người duyệt ngay sau đó.
3. **🟡 HL là các cổng chất lượng**: estimate, chọn giải pháp, duyệt plan/diff, self test. Đây là nơi bạn nên dồn thời gian vào.
4. **🔴 HO chỉ còn 3 bước**: nhận yêu cầu và 2 quyết định Approve/Request changes. Lý do giữ: đây là trách nhiệm giải trình, không phải vì AI không làm được.

---

## Tổng quan luồng

```mermaid
flowchart TD
  A[A. Tiếp nhận & Phân tích] --> B[B. Tạo 4 sub-task + Task Review + link relates to]
  B --> C[C. Đóng Analyze]
  B -. relates to .-> RT[Task Review]
  C --> D[D. Design]
  D --> RD{R-D Review Design}
  RT --> RD
  RD -- Approve --> E[E. Implement + tích hợp BE]
  E --> I[I. Self Test]
  I --> F[F. Commit / Push / PR]
  F --> RI{R-I Review Implement}
  RT --> RI
  RI -- Approve --> H[H. Đóng Task Implement]
  RI -- Approve --> RT
```

> Request changes không có nhánh trong sơ đồ: author xử lý ngoài workflow, trong buffer, rồi reviewer re-review tại RD/RI.

## Ghi chú cải tiến

1. **Thời điểm cần ghi lại** để log time chính xác: A1 (nhận), A7 (xong phân tích), D1, D3, D5, E1, E17, I1, I4.
2. **Status cha:** chuyển Task Implement sang In Progress ở C1; Task Review sang In Progress lần đầu ở RD2. Đóng ở H2 (Implement) và RI12 (Review).
3. Thay speckit (≈ 12 bước, 4 lần duyệt) bằng bộ công cụ không phụ thuộc agent: 1 lần duyệt `PLAN.md` + cổng tự động `npm run verify` + review chéo bằng agent khác. Vẫn giữ **format tài liệu** của speckit (spec / design / plan, mã FR · AC · SC, `[NEEDS CLARIFICATION]`), chỉ bỏ số bước và số lần duyệt.
4. Thêm **E7 (verify)**, **Phase I (Self Test)** và **RI3 (check CI)** để tránh vòng review lãng phí. Bỏ sub-task Integrate: tích hợp BE nằm trong Phase E (E11–E16).
5. Câu hỏi BA gửi ở **A6** (không chờ, estimate theo giả định), chặn lại ở **E2** trước khi cho agent viết plan.
6. **TODO (bước sau):** giảm thao tác quản lý — tự động hoá các bước 🟢 FA trên Jira, phân loại task S/M/L.
7. Danh sách agent phụ trách từng bước: [ai-agents.md](02-ai-agents.md).
8. **Bỏ hoàn toàn vòng fix:** không sub-task Fix Review, không các bước fix design / fix code (D7–D10 và Phase G của bản cũ). Comment review author xử lý ngoài workflow, trong buffer, không log giờ, không mở lại sub-task đã Done. Cấu trúc Jira còn 6 sub-task cố định mỗi cặp task.

---

## Phụ lục — Ánh xạ bản cũ → bản mới

| Bản cũ | Bản mới |
|---|---|
| B5 sub-task Integrate | B5 sub-task **Self Test**; tích hợp BE chuyển vào E11–E16 |
| B6–B8 tạo Task Review + 2 sub-task Review, B11 link | B6–B9, link đổi thành **"relates to"** |
| B9 Fix Review Design, B10 Fix Review Implement | **Bỏ** — fix ở buffer |
| D7–D10 vòng fix design bản cũ (đọc comment / sửa / log / báo) | **Bỏ hoàn toàn** — author xử lý ngoài workflow, trong buffer |
| Phase G bản cũ (G1–G12) fix comment code | **Bỏ hoàn toàn** — author xử lý ngoài workflow, trong buffer |
| H1 Fix Review Implement → Done | **Bỏ**; H1 = kiểm tra sub-task, H2 = đóng Task Implement |
| I1–I7 Integrate | I2–I7 → E11–E16; I1 (mở sub-task) bỏ |
| I11, I12 (log / đóng Integrate) | E17, E18 |
| I8–I10 Self test | I2–I4 (Phase I đổi tên từ "Integrate BE + Self test" thành "Self Test") |
| Tổng 99 bước (76 author, 23 reviewer) | **80 bước (57 author, 23 reviewer)** |
