# Workflow Rebuild

Xây lại luồng trong [workflow-breakdown.md](01-workflow-breakdown.md) với các agent trong [ai-agents.md](02-ai-agents.md), theo 4 nguyên tắc:

| Nguyên tắc | Câu hỏi đặt ra cho từng bước | Kết quả |
|---|---|---|
| **Reactive → Proactive** | Agent có thể chuẩn bị **trước khi người cần** không? | 10 việc được làm sẵn (mục 3) |
| **Parallelization** | Bước này có **thật sự phải chờ** bước trước không? | 4 giai đoạn chạy song song (mục 4) |
| **Step Consolidation** | Người có **cần chạm vào** bước này không? | 99 bước → **19 điểm chạm của người** (mục 5) |
| **Exception Routing** | Khi lệch luồng chuẩn, **ai xử lý, tự động tới đâu**? | 17 ngoại lệ có đường đi sẵn (mục 6) |

## 1. Trước và sau

| Chỉ số | Trước | Sau |
|---|---|---|
| Tổng số bước | 99 | 99 việc vẫn diễn ra, nhưng **80 việc do agent / automation làm** |
| Điểm người phải chạm | 99 (kể cả thao tác Jira làm tay) | **19** (author 14, reviewer 5) |
| Thao tác Jira làm tay (tạo task, status, log time, thông báo) | 52 | **0** (worklog chỉ còn duyệt 1 lần/ngày — P14) |
| Implement bắt đầu khi | Review design xong | **Ngay khi gửi design đi review** (phần UI) |
| Biết BE chưa sẵn sàng khi | Lúc bắt đầu integrate | **Ngay sau khi chọn phương án** |
| Xử lý khi lệch luồng | Tự nhớ, tự xử lý | Router chuyển đúng agent / đúng người |

---

## 2. Luồng mới

Người chỉ làm các bước dưới đây. Mọi việc khác chạy ở cột "Agent chuẩn bị trước" và cột "Tự động sau khi xong".

### Author 👤

| # | Hành động của người | Trigger | Agent chuẩn bị trước (Proactive) | Tự động sau khi xong | Mức |
|---|---|---|---|---|---|
| P1 | **Nhận** yêu cầu | Ticket được giao | — | `jira-flow-agent` tạo bộ task · `requirement-analyzer` phân tích · `solution-designer` soạn phương án | 🔴 |
| P2 | **Duyệt** bản phân tích | Bản phân tích sẵn sàng | AC, màn hình, file ảnh hưởng, câu hỏi BA kèm giả định — đã soạn xong | Gửi câu hỏi đã chọn cho BA · Analyze → Done + log time | 🟡 |
| P3 | **Chọn** phương án giải pháp | P2 xong | 2–3 phương án, **mỗi phương án kèm estimate** (gợi ý từ task tương tự đã làm) | Điền estimate vào Jira · `api-integrator` kiểm tra BE sẵn sàng · `test-assistant` sinh checklist từ AC | 🟡 |
| P4 | **Duyệt** trang design | Design draft sẵn sàng | Design viết sẵn theo phương án + **`design-reviewer` đã tự check trước** (sửa lỗi trước khi reviewer thấy) | Đăng Confluence · Design → In Review · báo reviewer · log time · `plan-writer` viết plan phần UI | 🔵 |
| P5 | **Duyệt** `PLAN.md` phần UI | Plan UI sẵn sàng | Plan đã được phiên agent khác phản biện | `code-implementer` code UI → `quality-gate` → `code-reviewer` | 🟡 |
| P6 | 🔁 **Duyệt** bản sửa design | Reviewer request changes | `solution-designer` đã sửa theo từng comment + soạn reply | Cập nhật Confluence · báo reviewer · log time | 🔵 |
| P7 | **Duyệt** `PLAN.md` phần logic | Review Design = Done | Plan logic viết sẵn, contract API đã đối chiếu | `code-implementer` code logic → `quality-gate` → `code-reviewer` | 🟡 |
| P8 | 🔁 **Duyệt** diff kèm finding | Code qua `quality-gate` | Finding đã xếp theo mức độ; chỗ cần xem kỹ đã đánh dấu | Lỗi → `code-implementer` sửa → lặp · Hết lỗi → Implement Done + log time | 🟡 |
| P9 | **Chạy** luồng chính với BE thật | Implement Done + BE sẵn sàng | Đã chuyển sang API thật; contract đã khớp | Lỗi → router (X8) | 🟡 |
| P10 | **Self test** theo checklist | P9 pass | Checklist AC + case biên sinh sẵn từ P3 | Checklist pass → commit, push, **mở PR có mô tả + bằng chứng** · Integrate Done + log time · báo reviewer | 🟡 |
| P11 | 🔁 **Duyệt** bảng phân loại comment | Reviewer comment xong | Comment đã kéo về và phân loại; comment Thiết kế đã có plan cập nhật | `code-implementer` sửa → `quality-gate` | 🟡 |
| P12 | 🔁 **Duyệt** diff vòng fix kèm reply | Fix qua `quality-gate` | Reply soạn sẵn cho từng comment | Push · đăng reply · log time · báo reviewer | 🟡 |
| P13 | 🔁 **Self test** phạm vi bị ảnh hưởng | P12 xong | `test-assistant` khoanh sẵn case cần test lại từ diff | (đi cùng P12 trước khi push) | 🟡 |
| P14 | 🔁 **Duyệt** worklog trong ngày | Cuối mỗi ngày làm việc | `time-log-agent` đề xuất worklog cho mọi sub-task đổi status trong ngày, đánh dấu chỗ bất thường (X16) | Ghi worklog lên Jira | 🔵 |

PR được Approve → `jira-flow-agent` đóng mọi sub-task và Task cha.

### Reviewer 🔍

| # | Hành động của người | Trigger | Agent chuẩn bị trước | Tự động sau khi xong | Mức |
|---|---|---|---|---|---|
| R1 | **Duyệt** design với kết quả checklist | Design In Review | `design-reviewer`: tóm tắt AC, checklist Đạt/Không đạt, comment soạn sẵn | Đăng comment đã chọn | 🟡 |
| R2 | **Quyết định** Approve / Request changes cho design | R1 xong | — | Status + thông báo + log time | 🔴 |
| R3 | **Duyệt** PR với finding | PR mở + CI pass | `code-reviewer`: tóm tắt PR, finding theo mức độ, comment soạn sẵn, **đánh dấu có cần chạy local không** | Đăng comment đã chọn | 🟡 |
| R4 | **Chạy** thử local *(chỉ khi R3 đánh dấu cần)* | R3 xong | Checklist test lấy từ `test-assistant` | — | 🟡 |
| R5 | **Quyết định** Approve / Request changes cho PR | R3 (R4) xong | — | Status + thông báo + log time | 🔴 |

---

## 3. Reactive → Proactive

| # | Làm sẵn | Khi nào | Agent | Thay cho việc |
|---|---|---|---|---|
| 1 | Phân tích tài liệu + code **trước khi bạn mở ticket** | Ticket được giao | `requirement-analyzer` | Tự đọc A2–A5 |
| 2 | **Gợi ý estimate từ task tương tự** đã log | Cùng lúc với #1 | `requirement-analyzer` + dữ liệu `time-log-agent` | Estimate bằng cảm giác |
| 3 | Soạn **phương án design kèm estimate** song song với phân tích | Cùng lúc với #1 | `solution-designer` | Phân tích xong mới nghĩ giải pháp |
| 4 | **Tự review design trước khi gửi** reviewer | Trước P4 | `design-reviewer` | Đợi reviewer bắt lỗi → thêm vòng sửa |
| 5 | **Kiểm tra BE sẵn sàng + đối chiếu contract** từ sớm | Sau P3, lặp lại khi Swagger đổi | `api-integrator` | Đến lúc integrate mới phát hiện |
| 6 | **Sinh checklist test** ngay khi có AC | Sau P3 | `test-assistant` | Code xong mới nghĩ test gì |
| 7 | **Dự đoán comment reviewer**: gom comment PR cũ thành "bài học", đưa vào `AGENTS.md` và skill `code-reviewer` | Hàng tuần | `pr-manager` | Reviewer comment lại cùng một lỗi |
| 8 | **Soạn sẵn mô tả PR** trong lúc bạn self test | Trong P10 | `pr-manager` | Viết PR sau khi test |
| 9 | **Cảnh báo trễ hạn** khi đã dùng 80% estimate | Liên tục | `time-log-agent` | Phát hiện trễ lúc đã trễ |
| 10 | **Soạn sẵn báo cáo tiến độ** (xong gì, còn gì, rủi ro) để gửi sếp | Cuối ngày / khi được hỏi | `time-log-agent` + `jira-flow-agent` | Tự tổng hợp khi sếp hỏi |

> #2 và #10 giải quyết một phần vấn đề "phải báo sếp sớm": estimate có cơ sở từ ngày đầu, và tiến độ luôn có sẵn để báo.

---

## 4. Parallelization

```mermaid
flowchart TD
  P1([P1 Nhận yêu cầu]) --> G1

  subgraph G1[Giai đoạn 1 — ngay khi nhận]
    direction LR
    a1[Tạo bộ task Jira]
    a2[Phân tích tài liệu]
    a3[Tìm file ảnh hưởng]
    a4[Soạn phương án + estimate]
  end

  G1 --> P2P3([P2 Duyệt phân tích · P3 Chọn phương án · P4 Duyệt design])
  P2P3 --> G2

  subgraph G2[Giai đoạn 2 — trong lúc review design]
    direction LR
    b1[🔍 Reviewer review design]
    b2[Plan + code phần UI]
    b3[Sinh checklist test]
    b4[Kiểm tra BE + contract]
  end

  G2 --> G3

  subgraph G3[Giai đoạn 3 — sau khi design duyệt]
    direction LR
    c1[Plan + code phần logic]
    c2[Theo dõi Swagger thay đổi]
    c3[Soạn mô tả PR]
  end

  G3 --> P9([P9–P10 Integrate + Self test → PR])
  P9 --> G4

  subgraph G4[Giai đoạn 4 — trong lúc review PR]
    direction LR
    d1[🔍 Reviewer review PR]
    d2[👤 Author nhận ticket tiếp theo → P1]
  end
```

| Giai đoạn | Chạy song song | Điều kiện để song song an toàn |
|---|---|---|
| 1. Ngay khi nhận | Tạo task · đọc tài liệu · tìm file · soạn phương án | Các việc chỉ đọc, không phụ thuộc nhau |
| 2. Trong lúc review design | Reviewer review · code UI · checklist test · kiểm tra BE | Chỉ code phần **design không quyết định** (layout, component, mock data) |
| 3. Sau khi design duyệt | Code logic · theo dõi Swagger · soạn PR | Plan logic đã được duyệt (P7) |
| 4. Trong lúc review PR | Reviewer review · **author làm task tiếp theo** | Mỗi task một branch; vòng fix (P11–P13) được ưu tiên hơn task mới |

---

## 5. Step Consolidation

**Quy tắc:** bước **📏 cố định** → chuyển hẳn sang automation, bỏ khỏi luồng của người · nhiều bước **duyệt liên tiếp** → gộp thành 1 lần duyệt · bước **kiểm tra định kỳ** → thay bằng router, chỉ báo khi có ngoại lệ.

| Bước cũ | Bước mới | Cách xử lý |
|---|---|---|
| A1 | P1 | Giữ |
| A2–A6 | P2 | Gộp: agent đọc + soạn, người duyệt 1 lần; gửi câu hỏi tự động sau khi duyệt |
| A7 + D2 | P3 | Gộp: chọn phương án = chọn estimate (estimate sau khi biết giải pháp → chính xác hơn) |
| B1–B11, C1–C3 | — | Bỏ khỏi luồng người → `jira-flow-agent` |
| D1, D4–D6, D9–D11 | — | Bỏ → `jira-flow-agent` + `time-log-agent` |
| D3 | P4 | Giữ (duyệt) |
| D7–D8 | P6 | Gộp: agent tổng hợp + sửa, người duyệt 1 lần |
| D12 | — | Bỏ bước định kỳ: Remaining = estimate − đã log (tự động). **Hỏi author chốt lại estimate** khi design bị request changes (X4) hoặc khi lệch (X15) |
| E1, E3, E6, E7, E8, E10–E12 | — | Bỏ → agent / automation |
| E2 | — | Thay bằng router (X1, X2) |
| E4 + E5 | P5, P7 | Gộp: trả lời câu hỏi mở ngay trong lúc duyệt plan. Tách 2 lần duyệt vì song song (UI / logic) |
| E9 | P8 | Giữ |
| I1, I3, I4, I11, I12 | — | Bỏ → agent / automation |
| I2 | — | Chuyển thành Proactive #5 + router X6 |
| I5 | P9 | Giữ |
| I6, I7 | — | Thay bằng router X8 |
| I8 + I9 + I10 | P10 | Gộp: test theo 1 checklist sinh sẵn, screenshot là output của bước này |
| F1–F4 | — | Bỏ → tự động khi checklist P10 pass |
| G1–G3, G5, G6, G10–G12 | — | Bỏ → agent / automation |
| G4 | P11 | Giữ |
| G7 + G9 | P12 | Gộp: duyệt diff và reply cùng lúc |
| G8 | P13 | Giữ |
| H1–H3 | — | Bỏ → `jira-flow-agent` |
| RD1, RD2, RD8, RD9a/b | — | Bỏ → automation |
| RD3–RD6 | R1 | Gộp |
| RD7 | R2 | Giữ |
| RI1–RI3, RI10–RI12 | — | Bỏ → automation |
| RI4–RI6, RI8 | R3 | Gộp |
| RI7 | R4 | Giữ nhưng **chỉ chạy khi cần** |
| RI9 | R5 | Giữ |

> **Không bỏ cấu trúc sub-task Jira.** Sau khi tự động hoá, việc tạo và cập nhật sub-task không còn tốn công của người, nên giữ nguyên để báo cáo của team không bị ảnh hưởng.

---

## 6. Exception Routing

### Cách router hoạt động

```mermaid
flowchart LR
  S[Agent / automation<br/>phát hiện ngoại lệ] --> R{exception-router}
  R -->|có luật tự xử lý| A[Agent xử lý<br/>tối đa N lần]
  A -->|thành công| OK([Quay lại luồng chính])
  A -->|vượt N lần| H
  R -->|cần người| H[📥 Inbox của người<br/>kèm bối cảnh + đề xuất]
  H --> OK
```

- **Một nguồn luật:** bảng dưới được viết thành file `exception-routes.yaml`. Router so khớp theo luật (📏), chỉ dùng LLM khi cần phân loại nội dung không có cấu trúc (ví dụ X8: lỗi thuộc FE hay BE).
- **Mọi lần tự xử lý đều có giới hạn số lần thử.** Vượt giới hạn → chuyển người, không lặp vô hạn.
- **Một Inbox duy nhất** (comment Jira hoặc tin nhắn Slack). Mỗi tin có: chuyện gì xảy ra, agent đã thử gì, đề xuất xử lý, link.

### Bảng ngoại lệ

| # | Ngoại lệ | Phát hiện bằng | Tự động xử lý | Chuyển người khi |
|---|---|---|---|---|
| X1 | BA chưa trả lời câu hỏi | `requirement-analyzer` kiểm tra hàng ngày | Nhắc BA sau 1 ngày; plan tiếp tục theo giả định, đánh dấu "chưa xác nhận" | Quá 2 ngày, hoặc giả định ảnh hưởng tới API / luồng dữ liệu → author |
| X2 | Câu trả lời BA khác giả định | `requirement-analyzer` so sánh | Đánh dấu phần design / plan / code bị ảnh hưởng; `solution-designer` soạn bản sửa | Luôn chuyển author duyệt |
| X3 | Tài liệu BA / UI thay đổi giữa chừng | Theo dõi version Confluence / Figma | So sánh 2 phiên bản, liệt kê phần bị ảnh hưởng | Luôn → author (thay đổi phạm vi, cần báo sếp) |
| X4 | Design bị request changes | Status Jira | `solution-designer` soạn bản sửa → P6 · `time-log-agent` tính lại Remaining theo bản sửa | Author chốt Remaining mới (đi cùng P6) · Quá 2 vòng → author đề xuất trao đổi trực tiếp |
| X5 | Reviewer chưa review quá SLA | Thời gian ở trạng thái In Review | Nhắc reviewer | Quá 2 × SLA → lead |
| X6 | BE API chưa sẵn sàng | `api-integrator` gọi thử endpoint | Giữ mock, tiếp tục code; kiểm tra lại hàng ngày | Quá ngày BE hẹn → author báo lead / BE |
| X7 | Contract API lệch | `api-integrator` so Swagger với FE | Lệch nhỏ (đổi tên, kiểu dữ liệu) → `code-implementer` sửa FE | Thiếu field / sai nghiệp vụ → bug report soạn sẵn → author gửi BE |
| X8 | Lỗi khi integrate | Log network ở P9 | Phân loại FE / BE: FE → `code-implementer` sửa; BE → soạn bug report | Không phân loại được → author |
| X9 | `quality-gate` fail | Kết quả verify | `code-implementer` tự sửa, tối đa 2 lần | Sau 2 lần → author |
| X10 | Agent cần sửa file ngoài plan / thêm dependency | Agent dừng theo luật `AGENTS.md` | `plan-writer` đề xuất cập nhật plan | Luôn → author duyệt |
| X11 | Test flaky | Cùng code mà kết quả test khác nhau | Chạy lại 1 lần, đánh dấu test flaky | Lặp lại lần sau → author |
| X12 | CI trên PR fail | CI | `pr-manager` kéo log; lỗi do code → `code-implementer` sửa | Lỗi môi trường CI → author / DevOps |
| X13 | Conflict với nhánh gốc | git | `code-implementer` rebase + `quality-gate` chạy lại | Conflict logic (cả 2 bên cùng sửa 1 hàm) → author |
| X14 | Comment review loại Thiết kế | `pr-manager` phân loại | `plan-writer` cập nhật plan | Luôn → author duyệt (P11) |
| X15 | Đã dùng 80% estimate, chưa xong | `time-log-agent` | Tính Remaining mới + soạn tin báo sếp | Luôn → author quyết định gửi |
| X16 | Log time bất thường (> 1,5 × estimate, kéo dài nhiều ngày) | `time-log-agent` | Giữ lại, chưa log | Đánh dấu nổi bật trong P14 để author xác nhận |
| X17 | Automation Jira lỗi | Rule báo lỗi | Thử lại 1 lần | Vẫn lỗi → author |

---

## 7. Điều kiện để chạy được luồng mới

| Cần có | Phục vụ | Chưa có thì |
|---|---|---|
| Jira Automation / API | Bỏ 52 thao tác Jira, X15–X17 | Vẫn chạy luồng mới, thao tác Jira làm tay như cũ |
| Quyền đọc Confluence / Figma / Swagger cho agent | Proactive #1, #3, #5, X3, X6, X7 | Dán nội dung tài liệu vào cho agent |
| Kênh thông báo (Slack / Jira comment) | Inbox của router | Router ghi ra file, người kiểm tra thủ công |
| Lịch sử log time vài chục task | Proactive #2 (gợi ý estimate) | Bỏ qua gợi ý estimate, estimate như cũ |
| `exception-routes.yaml` + script router | Mục 6 | Dùng bảng ngoại lệ ở trên làm checklist tay |

---

## 8. Đánh giá khả thi

**Kết luận: làm được nếu triển khai dần từng phần, không làm được nếu triển khai một lần cho tất cả.** Phần lõi (template, prompt, verify, vòng code bằng agent) làm được ngay và mang lại nhiều giá trị nhất. Bản đầy đủ với 13 agent tự chạy theo sự kiện, router và Inbox thực chất là một hệ thống phần mềm, cần hạ tầng và sự ủng hộ của team.

### 8.1. Mức khả thi theo từng phần

| Phần | Khả thi | Lý do |
|---|---|---|
| Template, `AGENTS.md`, các prompt, verify, pre-commit hook | ✅ Ngay (1–2 ngày) | Chỉ là file trong repo, không cần xin quyền |
| Vòng code: plan → implement → review chéo → fix comment | ✅ Ngay | Người tự gọi agent bằng tay; thay được speckit |
| Tạo bộ sub-task, chuyển status, gửi thông báo | ✅ Vài ngày, **nếu có quyền tạo rule Jira Automation** | Tính năng có sẵn của Jira, không cần code |
| `time-log-agent` | ⚠️ Chỉ bán tự động | Thời gian tính từ lịch sử status là giờ đồng hồ trôi qua, không phải giờ làm thật; tự log thay người có rủi ro bị coi là khai gian giờ làm → **đã đổi thành duyệt worklog cuối ngày (P14)** |
| Agent tự chạy khi có sự kiện (⚡ / 🔶) | ⚠️ Khó | Cần nơi chạy (n8n, GitHub Actions, server) và agent chạy được không cần giao diện (headless). Cursor / Copilot không tự kích hoạt từ webhook được → thực tế phần lớn agent sẽ do người bấm gọi |
| Agent đọc Confluence / Figma / Swagger | ❓ **Có thể là điểm chặn lớn nhất** | Gửi tài liệu nội bộ cho LLM bên ngoài cần chính sách bảo mật / AI của công ty cho phép |
| `exception-router` (17 luật) | ❌ Chưa làm thành phần mềm | Nhiều tín hiệu khó tự phát hiện (BA chưa trả lời trên Slack, version Figma...) → giai đoạn đầu dùng bảng ở mục 6 làm **checklist tay** |
| Gợi ý estimate từ lịch sử | ❌ Chưa làm được | Chưa có dữ liệu; cần log time chuẩn vài tháng trước |
| Luồng reviewer (R1–R5) | ⚠️ Phụ thuộc đồng nghiệp | Không thể bắt người khác dùng tool → tự dùng trước, có kết quả rồi đề xuất với team |

### 8.2. Những điểm đã viết lạc quan

| # | Điểm | Trạng thái |
|---|---|---|
| 1 | **"19 điểm chạm" dễ gây hiểu lầm.** Số bước giảm nhiều nhưng thời gian giảm ít hơn nhiều: phần tốn thời gian nhất vẫn là việc của người (duyệt diff P8, integrate P9, self test P10). Agent chủ yếu bỏ thao tác quản lý. Chưa có dữ liệu để ước lượng thời gian tiết kiệm | Ghi nhận, đo ở MVP |
| 2 | **Rủi ro duyệt cho có:** khoảng 10 lần duyệt output AI mỗi task; mệt thì dễ bấm OK cho xong | Ghi nhận; giảm bằng cách để `quality-gate` và `code-reviewer` lọc trước |
| 3 | **Làm song song có cái giá:** nhận task mới khi chờ review PR → chuyển qua lại giữa các task; code UI khi design chưa duyệt → có thể phải làm lại | Ghi nhận; vòng fix luôn ưu tiên hơn task mới |
| 4 | **D12 bị đơn giản hoá quá:** design bị yêu cầu sửa thì estimate cũng phải xem lại | ✅ Đã sửa (D12, X4) |
| 5 | **Tự log time thay người** | ✅ Đã sửa (P14) |
| 6 | **`pr-comments.sh` chỉ dùng được với GitHub** | Cần xác nhận repo đặt ở đâu |
| 7 | **Các ngưỡng** (SLA reviewer, 80% estimate, tối đa 2 lần tự sửa) là tự đặt, chưa dựa trên dữ liệu team | Chỉnh sau MVP |

### 8.3. MVP (2–4 tuần)

| Tuần | Việc | Agent / thành phần |
|---|---|---|
| 1 | Cài [templates/](../templates/README.md) vào repo FE, điền `AGENTS.md`, dùng vòng code mới thay speckit | `quality-gate`, `plan-writer`, `code-implementer`, `code-reviewer`, `pr-manager` (gọi tay) |
| 2 | Xin quyền và tạo 3–4 rule Jira Automation: tạo bộ sub-task, chuyển status theo sự kiện PR, thông báo | `jira-flow-agent` |
| Song song | Hỏi chính sách bảo mật / AI của công ty về việc agent đọc tài liệu nội bộ | Quyết định đợt 4 |
| Song song | Dùng bảng ngoại lệ (mục 6) làm checklist tay | `exception-router` (bản giấy) |
| Cuối MVP | So sánh trước / sau rồi mới quyết định đầu tư tiếp | — |

**Chỉ số đo ở MVP:**
- Số vòng review trên mỗi PR
- Chênh lệch giữa estimate và thời gian thực tế
- Thời gian thao tác Jira mỗi task (ước lượng tay)

### 8.4. Câu hỏi còn mở

- [ ] Công ty dùng **Jira Cloud hay Jira Data Center**? (quyết định cách làm Jira Automation / API)
- [ ] **Chính sách AI / bảo mật** có cho agent đọc Confluence / Figma / Swagger không?
- [ ] Repo đặt ở **GitHub, GitLab hay Bitbucket**? (quyết định `pr-comments.sh`)
- [ ] Bạn có **quyền tạo rule Jira Automation** không, hay phải nhờ admin?
