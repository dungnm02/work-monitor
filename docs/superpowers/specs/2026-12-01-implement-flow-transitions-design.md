# Đề xuất chuyển status theo luồng Implement

## Mục đích

Board đề xuất chuyển status sub-task (và task cha) **ngay khi anh bấm ▶ một action**, theo đúng workflow gốc (`docs/01` phase C/D/E/I/H, `docs/03` P1–P14 — P6, P11–P13 đã bỏ). Hiện tại board chỉ đề xuất sau khi agent báo bước, và không bao giờ đề xuất cho task cha.

Nguyên tắc giữ nguyên: board chỉ **đề xuất**, người bấm xác nhận thì mới ghi lên Jira.

## Phạm vi

- Chỉ thẻ `type: 'task'` (luồng Implement của author).
- Thẻ review không đổi.
- Để sau (đã ghi chú ở cuối):
  - Design → In Review (D5);
  - Self Test → Done (I6);
  - thẻ review → Done (RD9b/RI11b);
  - sub-task Fix Review (cấu trúc cũ, đã bỏ).

## Pha của thẻ

Pha lấy từ tín hiệu **mới nhất** trong hai nguồn:
- `step` trong status line agent báo (như hiện nay, qua `STEP_PHASE`);
- `action` trong event `run-start`, theo bảng `ACTION_PHASE`:

| Action | Pha |
|---|---|
| analyze | analyze |
| options, design, design-check, revise-design | design |
| plan-ui, plan-full, plan-critique, implement, self-review, fix | implement |
| test-checklist | selftest |

So sánh thời điểm như sau:
- `run-start` dùng `ts` của event.
- Status dùng `statusMtime`, nếu không có thì dùng `ts` của event đã mang status line đó.
- Run-end không có status thì giữ step cũ của lần trước, nhưng step cũ đó **không** thắng được một `run-start` mới hơn.
- Nếu pha lấy được không có sub-task tương ứng, quay về luật cũ: lấy sub-task đầu tiên đang In Progress.

## Đề xuất (`proposalsFor`)

Thẻ ở cột **done** (do kéo tay, hoặc Jira cha đã Done):
- mọi sub-task pha chưa Done → done;
- cha chưa Done → done (H1–H2).

Thẻ có pha hiện tại:
- Các pha **trước** chưa Done → done. Riêng **Design** chỉ được đề xuất Done khi `designReady`. `designReady` đúng khi một trong ba điều sau đúng:
  - pha hiện tại là selftest;
  - step là P7 (P7 chỉ xảy ra sau khi Review Design đã Done);
  - task đã từng chạy `plan-full`.
- Lý do của ngoại lệ: E1 cho phép làm phần UI song song lúc design đang chờ review (D6), nên Design không được đề xuất Done sớm.
- Pha hiện tại còn To Do → indeterminate.
- Cha còn To Do (`statusCategory: 'new'`) → indeterminate (C1, ghi chú 2 của `docs/01`).

Thẻ không có pha: không đề xuất gì, kể cả cho cha.

Mỗi mục đề xuất có dạng `{ issue, label, to }`. Mục của cha có `label: 'Task (cha)'`.

## Server và UI

- Card có thêm `statusCategory` (của task cha trên Jira).
- `/api/transition` nhận thêm `issue === card.key` (task cha), ngoài các sub-task pha. Kiểm tra "đã đúng trạng thái" dùng `statusCategory` của cha.
- Hàng đợi ở chế độ agent (`queuedTransitions`) hoạt động cho cha giống như cho sub-task.
- Popup xác nhận: dòng của cha hiện trạng thái hiện tại theo `card.statusCategory`, cùng kiểu `○ To Do / ● In Progress / ✓ Done`.
- `shared` thêm `statusCategory` (không bắt buộc) vào card.

## Để sau

- **Design → In Review (D5):** cần thêm đích `review` vào contract transition (script/REST/agent).
- **Self Test → Done (I6) ngay trước khi mở PR:** chờ có action mở PR. Hiện được gộp vào lúc kéo thẻ sang Done.
- **Thẻ review → Done (RD9b/RI11b):** khi kéo thẻ review sang Done.
- **Sub-task Fix Review Design / Fix Review Implement:** cấu trúc cũ, đã bỏ; vẫn bị loại bởi `JIRA_EXCLUDE_REGEX` nếu Jira còn sót.
