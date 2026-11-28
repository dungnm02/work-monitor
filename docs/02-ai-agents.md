# Danh sách AI Agents

Thiết kế từ các bước đã gắn label trong [workflow-breakdown.md](01-workflow-breakdown.md). Mọi bước 🟢 / 🔵 / 🟡 đều có agent phụ trách. Các bước 🔴 không giao agent nào.

## Tiêu chí đánh giá

| Tiêu chí | Giá trị |
|---|---|
| **Chạy tự động?** | ⚡ **Tự động**: sự kiện kích hoạt, chạy xong không cần ai · 🔶 **Bán tự động**: tự chạy, **dừng chờ người duyệt** output · 🖐 **Theo yêu cầu**: người gọi khi cần |
| **Quy luật** | 📏 **Cố định**: cùng input luôn cho cùng output → nên viết **script / Jira Automation, không cần LLM** · 📐 **Khung cố định, nội dung thay đổi**: LLM + prompt template · 🎲 **Thay đổi mỗi lần**: cần phán đoán theo từng task |
| **Grouping** | Gom các bước **cùng mục đích** hoặc **cùng kiểu dữ liệu** (Jira issue, worklog, tài liệu, code, PLAN.md, API contract, PR...) |
| **Naming** | `<đối tượng>-<vai trò>`: đọc tên là biết agent làm việc với cái gì |
| **Capabilities** | **Động từ + Cái gì + Bằng cách nào** |

## Tổng quan

| # | Agent | Gom theo | Chạy | Quy luật | Bước phụ trách |
|---|---|---|---|---|---|
| 1 | `jira-flow-agent` | Dữ liệu: Jira issue | ⚡ | 📏 | B1–B11, C1, C3, D1, D5, D6, D10, D11, E1, E12, I1, I12, F4, G1, G12, H1–H3, RD1, RD2, RD9a, RD9b, RI1, RI2, RI11a, RI11b, RI12 |
| 2 | `time-log-agent` | Dữ liệu: worklog / thời gian | 🔶 | 📏 | C2, D4, D9, E11, I11, G11, RD8, RI10, D12 (gợi ý) |
| 3 | `quality-gate` | Mục đích: chặn lỗi bằng máy | ⚡ | 📏 | E7, G6, F1 (hook), RI3 |
| 4 | `requirement-analyzer` | Dữ liệu: tài liệu yêu cầu + code hiện có | 🔶 | 📐 | A2–A5, A6, A7 (gợi ý), E2 |
| 5 | `solution-designer` | Dữ liệu: design doc | 🖐 | 🎲 | D2, D3, D7, D8 |
| 6 | `plan-writer` | Dữ liệu: `PLAN.md` | 🔶 | 🎲 | E3, E4 (đặt câu hỏi), E5 (phản biện), G4 (cập nhật plan) |
| 7 | `code-implementer` | Mục đích: sửa code | 🔶 | 🎲 | E6, E10, I4, I6, G5 |
| 8 | `code-reviewer` | Mục đích: review code | 🔶 | 📐 | E8, E9 (hỗ trợ), G7 (hỗ trợ), RI4, RI5, RI6, RI8 |
| 9 | `design-reviewer` | Mục đích: review design | 🔶 | 📐 | RD3, RD4, RD5, RD6 |
| 10 | `api-integrator` | Dữ liệu: API contract / HTTP | 🔶 | 📐 | I2, I3, I5, I7 |
| 11 | `test-assistant` | Mục đích: self test | 🖐 | 📐 | I8, I9, I10, G8, RI7 |
| 12 | `pr-manager` | Dữ liệu: git / Pull Request | 🔶 | 📐 | F1, F2, F3, G2, G3, G9, G10 |
| 13 | `exception-router` *(thêm ở Rebuild)* | Mục đích: xử lý ngoại lệ | ⚡ | 📏 (+ LLM khi cần phân loại) | X1–X17 trong [workflow-rebuild.md](03-workflow-rebuild.md#6-exception-routing) |

**Không giao agent (🔴 Human Only):** A1 (nhận yêu cầu), RD7 và RI9 (quyết định Approve / Request changes).

> **3 agent đầu (📏 Cố định) không cần LLM.** Viết bằng Jira Automation rule, script hoặc CI sẽ rẻ hơn, nhanh hơn và không bao giờ "bịa". Gọi là agent cho thống nhất danh sách, nhưng triển khai là automation.

---

## Chi tiết từng agent

### 1. `jira-flow-agent` — Điều phối task trên Jira

| | |
|---|---|
| **Mục đích** | Thay toàn bộ thao tác Jira lặp lại: tạo task, chuyển status, gửi thông báo |
| **Input → Output** | Sự kiện (task được giao, status đổi, PR mở/approve) → Jira issue đúng status + thông báo đúng người |
| **Chạy tự động?** | ⚡ Có. Trigger theo sự kiện Jira / GitHub webhook |
| **Quy luật** | 📏 Cố định: cùng template task, cùng luật chuyển status |
| **Người can thiệp khi** | Đổi template task / quy trình · Rule báo lỗi (thiếu quyền, sai workflow Jira) · Task đặc biệt không theo template |
| **Công cụ** | Jira Automation (ưu tiên) hoặc Jira REST API + GitHub webhook |

**Capabilities**
- **Tạo** Task Implement + 4 sub-task + Task Review + 4 sub-task **từ template** qua Jira API, điền estimate từ `requirement-analyzer` (B1–B10)
- **Liên kết** Task Review với Task Implement **bằng issue link** (B11)
- **Chuyển** status sub-task **theo sự kiện**: plan được duyệt → Implement In Progress; PR mở → Implement Done; PR approve → Review Done... (C1, C3, D1, D5, D11, E1, E12, I1, I12, H1, RD2, RD9b, RI2, RI11b, RI12)
- **Đóng** Task cha **khi kiểm tra thấy** mọi sub-task đã Done (H2–H3)
- **Gửi** thông báo cho reviewer/author **khi status đổi** (D6, D10, F4, G1, G12, RD1, RD9a, RI1, RI11a)

---

### 2. `time-log-agent` — Log time tự động

| | |
|---|---|
| **Mục đích** | Log time cho mọi sub-task mà không phải nhớ thời điểm |
| **Input → Output** | **Lịch sử chuyển status trong Jira (changelog)** → worklog trên đúng sub-task |
| **Chạy tự động?** | 🔶 Bán tự động. Tính tự động khi sub-task đổi status; **author duyệt worklog 1 lần cuối ngày** rồi mới ghi lên Jira (tránh rủi ro tự log thay người) |
| **Quy luật** | 📏 Cố định: thời gian = (lúc rời In Progress) − (lúc vào In Progress), **chỉ tính giờ làm việc** |
| **Người can thiệp khi** | Thời gian tính ra **> 1,5 × estimate** hoặc **kéo dài qua nhiều ngày** → hỏi xác nhận trước khi log · Có thời gian chờ cần trừ (ví dụ chờ BE fix ở I11) |
| **Công cụ** | Jira REST API (changelog + worklog), script chạy định kỳ hoặc Jira Automation |

**Capabilities**
- **Tính** thời gian làm từng sub-task **từ changelog status Jira**, cắt theo giờ làm việc (C2, D4, D9, E11, I11, G11, RD8, RI10)
- **Ghi** worklog vào sub-task **qua Jira API** sau khi author duyệt cuối ngày (P14 trong [workflow-rebuild.md](03-workflow-rebuild.md))
- **Gợi ý** Remaining time cho Task Implement **bằng cách lấy estimate trừ thời gian đã log** (D12, người chốt số)

> Agent này **giải quyết luôn việc "ghi lại timestamp"**: Jira đã lưu sẵn thời điểm chuyển status, không cần ghi tay.

---

### 3. `quality-gate` — Cổng kiểm tra tự động

| | |
|---|---|
| **Mục đích** | Chặn code lỗi trước khi tới người review, không phụ thuộc agent nào đã viết code |
| **Input → Output** | Code thay đổi → Pass / Fail + log lỗi |
| **Chạy tự động?** | ⚡ Có. Pre-commit hook + CI trên PR |
| **Quy luật** | 📏 Cố định: lint + type check + unit test |
| **Người can thiệp khi** | Fail sau khi `code-implementer` đã sửa 2 lần · Test flaky · Cần đổi luật lint |
| **Công cụ** | `npm run verify`, husky + lint-staged, CI (GitHub Actions...) |

**Capabilities**
- **Chạy** lint + type check + unit test **bằng `npm run verify`** sau mỗi lần agent code xong (E7, G6)
- **Chặn** commit lỗi **bằng pre-commit hook** (F1)
- **Báo** trạng thái CI **trên PR** để reviewer biết trước khi đọc code (RI3)

---

### 4. `requirement-analyzer` — Phân tích yêu cầu

| | |
|---|---|
| **Mục đích** | Đọc mọi tài liệu và code liên quan, trả về bản phân tích để bạn estimate |
| **Input → Output** | Link ticket + BA docs, UI docs, design hiện có, repo → **bản phân tích**: AC, màn hình/component, luồng hiện tại, file bị ảnh hưởng, câu hỏi mở + giả định, độ phức tạp |
| **Chạy tự động?** | 🔶 Bán tự động. Tự chạy khi ticket được giao cho bạn, **dừng chờ bạn đọc** bản phân tích |
| **Quy luật** | 📐 Khung output cố định, nội dung khác nhau mỗi task |
| **Người can thiệp khi** | Đối chiếu AC với bản gốc · Chọn câu hỏi nào gửi BA · Chốt estimate (A7) · Xác nhận câu trả lời của BA (E2) |
| **Công cụ** | LLM có quyền đọc Confluence / Jira / Figma (MCP hoặc dán nội dung) + repo |

**Capabilities**
- **Trích** acceptance criteria **từ BA docs** thành danh sách đánh số (A2)
- **Liệt kê** màn hình và component bị ảnh hưởng **từ UI docs** (A3)
- **Tóm tắt** phần kiến trúc / luồng liên quan **từ design docs hiện có** (A4)
- **Tìm** module và file bị ảnh hưởng **bằng cách tìm kiếm trong repo** (A5)
- **Soạn** câu hỏi mở cho BA, mỗi câu **kèm một giả định tạm** (A6)
- **Đánh giá** độ phức tạp từng phần **dựa trên số file và loại thay đổi** để gợi ý estimate (A7)
- **So sánh** câu trả lời của BA **với giả định ban đầu**, đánh dấu giả định sai (E2)

---

### 5. `solution-designer` — Thiết kế giải pháp

| | |
|---|---|
| **Mục đích** | Đề xuất giải pháp và viết trang design trên Confluence |
| **Input → Output** | Bản phân tích từ `requirement-analyzer` → các phương án + trade-off → trang Confluence |
| **Chạy tự động?** | 🖐 Theo yêu cầu. Bạn gọi khi bắt đầu Design |
| **Quy luật** | 🎲 Thay đổi mỗi lần, phụ thuộc bối cảnh dự án |
| **Người can thiệp khi** | **Chọn phương án** (D2) · Duyệt trang trước khi gửi review (D3) · Duyệt nội dung sửa theo comment (D8) |
| **Công cụ** | LLM + quyền đọc repo + quyền ghi Confluence (hoặc xuất markdown để dán) |

**Capabilities**
- **Đề xuất** 2–3 phương án **kèm trade-off** (công sức, rủi ro, ảnh hưởng code dùng chung) (D2)
- **Viết** trang design **theo template Confluence của team** từ phương án đã chọn (D3)
- **Tổng hợp** comment của reviewer **thành danh sách điểm cần sửa** (D7)
- **Sửa** trang design **theo từng comment**, soạn câu trả lời cho comment không sửa (D8)

---

### 6. `plan-writer` — Lập kế hoạch code

| | |
|---|---|
| **Mục đích** | Biến design đã duyệt thành `PLAN.md` mà agent code nào cũng làm theo được |
| **Input → Output** | Design đã duyệt + AC + repo → `PLAN.md` (theo skill `plan-writer`) |
| **Chạy tự động?** | 🔶 Bán tự động. Chạy ngay khi Review Design = Done (hoặc từ D6 cho phần UI), **dừng chờ duyệt plan** |
| **Quy luật** | 🎲 Nội dung thay đổi mỗi task, khung `PLAN.md` cố định |
| **Người can thiệp khi** | **Trả lời câu hỏi mở** (E4) · **Duyệt plan** (E5) · Duyệt plan cập nhật cho comment loại Thiết kế (G4) |
| **Công cụ** | Agent code bất kỳ + `AGENTS.md` + skill `plan-writer` |

**Capabilities**
- **Viết** `PLAN.md` **theo skill `plan-writer`**: file sẽ sửa, cách làm, API, kế hoạch test, ngoài phạm vi (E3)
- **Đặt** câu hỏi mở **thay vì tự giả định** khi tài liệu không rõ (E4)
- **Phản biện** plan **bằng một phiên/agent khác**: tìm thiếu sót, phạm vi thừa (E5)
- **Cập nhật** `PLAN.md` **theo comment review loại Thiết kế** (G4)

---

### 7. `code-implementer` — Viết và sửa code

| | |
|---|---|
| **Mục đích** | Viết code theo plan đã duyệt và sửa lỗi |
| **Input → Output** | `PLAN.md` / danh sách lỗi → code thay đổi + `npm run verify` pass + báo cáo |
| **Chạy tự động?** | 🔶 Bán tự động. Chạy hết plan không cần hỏi, **dừng khi cần sửa file ngoài plan** hoặc xong việc |
| **Quy luật** | 🎲 Thay đổi mỗi lần; bị giới hạn bởi luật trong `AGENTS.md` |
| **Người can thiệp khi** | Agent muốn sửa file ngoài plan / thêm dependency · `quality-gate` fail sau 2 lần sửa · Duyệt diff (E9, G7) |
| **Công cụ** | Agent code bất kỳ (Claude Code, Codex, Cursor, Copilot...) + skill `code-implementer` |

**Capabilities**
- **Viết** code và test **theo `PLAN.md`**, chỉ trong các file được liệt kê (E6)
- **Sửa** lỗi **từ danh sách finding / diff review** cho đến khi `quality-gate` pass (E10, G5)
- **Chuyển** FE từ mock sang API thật **theo contract đã đối chiếu** (I4)
- **Sửa** lỗi tích hợp phía FE **từ log network do `api-integrator` cung cấp** (I6)

---

### 8. `code-reviewer` — Review code

| | |
|---|---|
| **Mục đích** | Review diff theo checklist trước người: cho author tự review (E8), cho reviewer review PR (RI) |
| **Input → Output** | Diff + `PLAN.md` / design + `AGENTS.md` → bảng finding (Blocker/Major/Minor/Nit) + comment soạn sẵn |
| **Chạy tự động?** | 🔶 Bán tự động. Tự chạy khi `quality-gate` pass hoặc khi PR mở, **người quyết định finding nào hợp lệ** |
| **Quy luật** | 📐 Checklist cố định, finding khác nhau mỗi lần |
| **Người can thiệp khi** | Lọc finding sai (false positive) · Chọn comment để đăng · **Quyết định Approve** (RI9, 🔴) |
| **Công cụ** | **Agent khác với agent đã viết code** (hoặc phiên mới) + skill `code-reviewer` |

**Capabilities**
- **Review** diff **theo skill `code-reviewer`**, đọc cả code xung quanh chỗ sửa (E8, RI6)
- **Đánh dấu** finding **theo mức độ** để người đọc diff tập trung vào chỗ có rủi ro (E9, G7)
- **Tóm tắt** PR và design **thành vài dòng** "PR này làm gì" cho reviewer (RI4)
- **Giải thích** đoạn code khó **khi reviewer hỏi** (RI5)
- **Soạn** comment PR **kèm mức độ và gợi ý sửa** (RI8)

---

### 9. `design-reviewer` — Review design

| | |
|---|---|
| **Mục đích** | Giúp reviewer đối chiếu design với yêu cầu gốc và checklist |
| **Input → Output** | Trang design + BA docs → bảng kết quả Checklist Design + comment soạn sẵn |
| **Chạy tự động?** | 🔶 Bán tự động. Tự chạy khi Design chuyển sang In Review |
| **Quy luật** | 📐 Checklist cố định |
| **Người can thiệp khi** | Reviewer tự đọc hiểu giải pháp (RD4) · Chọn comment để đăng · **Quyết định Approve** (RD7, 🔴) |
| **Công cụ** | LLM + quyền đọc Confluence / BA docs |

**Capabilities**
- **Tóm tắt** acceptance criteria **từ BA docs** để reviewer đối chiếu với yêu cầu gốc (RD3)
- **Giải thích** phần design khó hiểu **khi reviewer hỏi** (RD4)
- **Kiểm tra** design **theo Checklist Design**, ghi Đạt / Không đạt / Không rõ cho từng mục (RD5)
- **Soạn** comment Confluence **kèm mức độ** cho từng mục Không đạt (RD6)

---

### 10. `api-integrator` — Tích hợp API BE

| | |
|---|---|
| **Mục đích** | Phát hiện lệch giữa FE và BE trước khi bạn test tay |
| **Input → Output** | Swagger/OpenAPI + type/mock FE + log network → báo cáo chỗ lệch contract + bug report cho BE |
| **Chạy tự động?** | 🔶 Bán tự động. Chạy khi bắt đầu Integrate; phần đối chiếu contract có thể chạy lại tự động khi Swagger thay đổi |
| **Quy luật** | 📐 Cách so sánh cố định, kết quả khác nhau |
| **Người can thiệp khi** | Xác nhận với BE là API đã sẵn sàng (I2) · Phân xử lỗi thuộc FE hay BE · Gửi bug report cho BE |
| **Công cụ** | LLM + quyền đọc Swagger + gọi HTTP tới môi trường dev; HAR file / log network |

**Capabilities**
- **Gọi thử** các endpoint **trong Swagger** trên môi trường dev để xác nhận API đã deploy (I2)
- **So sánh** Swagger **với type / mock FE**: field, kiểu dữ liệu, mã lỗi (I3)
- **Phân tích** log network / HAR **khi luồng chính lỗi**, chỉ ra request nào sai và sai ở phía nào (I5)
- **Soạn** bug report cho BE **kèm request, response, bước tái hiện** (I7)

---

### 11. `test-assistant` — Hỗ trợ self test

| | |
|---|---|
| **Mục đích** | Biến AC thành checklist test, không để sót trường hợp biên |
| **Input → Output** | AC + `PLAN.md` + diff → checklist test (luồng chính + trường hợp biên) → (sau này) E2E test + screenshot |
| **Chạy tự động?** | 🖐 Theo yêu cầu. Hiện tại người vẫn là người test |
| **Quy luật** | 📐 Danh mục trường hợp biên cố định (loading, empty, lỗi, phân quyền, responsive...), case cụ thể thay đổi |
| **Người can thiệp khi** | **Thực hiện test và ghi Pass/Fail** · Chụp bằng chứng (cho đến khi có E2E) |
| **Công cụ** | LLM; sau này thêm Playwright / Cypress |

**Capabilities**
- **Sinh** checklist test **từ từng AC**, mỗi AC có các bước và kết quả mong đợi (I8)
- **Bổ sung** case biên **từ danh mục cố định** và từ các file trong diff (I9)
- **Khoanh** phạm vi test lại **từ diff vòng fix** để không phải test lại toàn bộ (G8, RI7)
- *(Sau này)* **Viết** E2E test **bằng Playwright** theo checklist và **chụp** screenshot làm bằng chứng (I10). Khi đó I8–I10 lên mức 🔵

---

### 12. `pr-manager` — Quản lý Pull Request

| | |
|---|---|
| **Mục đích** | Xử lý mọi thứ quanh PR: commit, tạo PR, kéo và phân loại comment, trả lời comment |
| **Input → Output** | Code đã qua `quality-gate` + bằng chứng test → commit + PR; comment review → bảng phân loại + reply soạn sẵn |
| **Chạy tự động?** | 🔶 Bán tự động. Commit, push, kéo comment tự động; **phân loại và reply chờ duyệt** |
| **Quy luật** | 📐 Commit/PR theo convention cố định, nội dung thay đổi |
| **Người can thiệp khi** | **Duyệt bảng phân loại comment** (G4) · Duyệt reply trước khi đăng (G9) |
| **Công cụ** | git, `gh` CLI, script `pr-comments.sh` (đóng gói trong skill `pr-manager`) |

**Capabilities**
- **Commit** thay đổi **với message theo convention, có mã task** (F1, G10)
- **Push** branch **và tạo PR** với mô tả, link task, link design, bằng chứng test (F2, F3)
- **Kéo** toàn bộ comment PR **bằng script `pr-comments.sh` đóng gói trong skill** (G2)
- **Phân loại** từng comment thành Nhỏ / Thiết kế / Không sửa / Đã xử lý **theo skill `pr-manager` (triage)** (G3)
- **Soạn** reply cho từng comment **từ những gì đã sửa** để bạn đăng (G9)

---

### 13. `exception-router` — Điều hướng ngoại lệ *(thêm ở Rebuild)*

| | |
|---|---|
| **Mục đích** | Nhận ngoại lệ từ mọi agent, chuyển cho agent xử lý hoặc cho người kèm bối cảnh |
| **Input → Output** | Sự kiện ngoại lệ `{loại, task, dữ liệu}` → giao agent xử lý **hoặc** tin nhắn vào Inbox của người |
| **Chạy tự động?** | ⚡ Có. Agent khác phát sự kiện là router chạy |
| **Quy luật** | 📏 So khớp theo `exception-routes.yaml`; chỉ gọi LLM khi cần phân loại nội dung (ví dụ lỗi thuộc FE hay BE) |
| **Người can thiệp khi** | Luật yêu cầu chuyển người · Agent tự xử lý vượt số lần cho phép · Ngoại lệ chưa có trong bảng luật |
| **Công cụ** | Script + `exception-routes.yaml` + Slack / Jira comment làm Inbox |

**Capabilities**
- **So khớp** ngoại lệ **với bảng luật** `exception-routes.yaml` (X1–X17)
- **Giao** việc cho agent phụ trách **kèm giới hạn số lần thử**
- **Chuyển** ngoại lệ cho người **qua một Inbox duy nhất**, kèm chuyện gì xảy ra, agent đã thử gì, đề xuất xử lý
- **Ghi** ngoại lệ chưa có luật **vào danh sách chờ bổ sung luật**

---

## Capability bổ sung sau Rebuild (Proactive)

| Agent | Capability mới |
|---|---|
| `requirement-analyzer` | **Chạy** phân tích **ngay khi ticket được giao**, trước khi author mở · **Gợi ý** estimate **từ các task tương tự đã log** · **Kiểm tra** hàng ngày BA đã trả lời chưa (X1) · **So sánh** phiên bản tài liệu khi Confluence / Figma đổi (X3) |
| `solution-designer` | **Soạn** 2–3 phương án **kèm estimate** song song với phân tích |
| `design-reviewer` | **Chạy** checklist **trên design của author trước khi gửi reviewer** |
| `api-integrator` | **Kiểm tra** BE sẵn sàng **ngay sau khi chọn phương án**, chạy lại **khi Swagger thay đổi** |
| `test-assistant` | **Sinh** checklist test **ngay khi có AC**, không đợi code xong |
| `code-reviewer` | **Đánh dấu** PR **có cần reviewer chạy local không** |
| `pr-manager` | **Gom** comment PR cũ **thành "bài học"** hàng tuần, cập nhật `AGENTS.md` / skill `code-reviewer` · **Soạn** mô tả PR trong lúc author self test |
| `time-log-agent` | **Cảnh báo** khi dùng 80% estimate (X15) · **Soạn** báo cáo tiến độ cuối ngày |

---

## Agent trong luồng

```mermaid
flowchart LR
  T([Ticket được giao]) --> RA[requirement-analyzer]
  RA -->|estimate| JF[jira-flow-agent]
  JF --> SD[solution-designer]
  SD --> DR[design-reviewer]
  DR -->|Approve 🔴| PW[plan-writer]
  PW -->|plan đã duyệt| CI[code-implementer]
  CI --> QG[quality-gate]
  QG --> CR[code-reviewer]
  CR --> AI[api-integrator]
  AI --> TA[test-assistant]
  TA --> PR[pr-manager]
  PR -->|comment| PR
  PR -->|Approve 🔴| JF
  JF -. mỗi lần đổi status .-> TL[time-log-agent]
```

## Thứ tự triển khai đề xuất

| Đợt | Agent | Lý do |
|---|---|---|
| 1 | `quality-gate`, `pr-manager` (commit, kéo comment) | Đã có template sẵn trong [templates/](../templates/README.md), cài trong 1 buổi |
| 2 | `jira-flow-agent`, `time-log-agent` | Bỏ được 52 bước thao tác tay. Cần quyền Jira Automation / API |
| 3 | `plan-writer`, `code-implementer`, `code-reviewer` | Dùng prompt sẵn có, chỉ cần điền `AGENTS.md` |
| 4 | `requirement-analyzer`, `api-integrator`, `test-assistant` | Cần cấp quyền đọc Confluence / Figma / Swagger cho agent |
| 5 | `solution-designer`, `design-reviewer` | Giá trị cao nhưng phụ thuộc template design của team, nên làm sau cùng |
