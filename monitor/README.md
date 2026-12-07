# Work Monitor — hướng dẫn dùng

Web kanban cá nhân: task trong Jira sprint tự lên board, thẻ **tự chuyển cột khi Claude Code chạy / dừng / xin quyền**, trình duyệt báo khi có việc **chờ bạn**. Thiết kế: [docs/04-monitor.md](../docs/04-monitor.md).

## Chạy

```bash
npm start            # từ thư mục gốc work-monitor
npm run start:home   # profile nhà (monitor/profiles/home.env)
npm run start:company # profile công ty (monitor/profiles/company.env)
npm run doctor       # kiểm tra máy đã đủ Node, Jira, runner, harness, hook (hoặc doctor:home / doctor:company)
```

Setup máy mới và đổi profile: [docs/06-setup.md](../docs/06-setup.md).

**Dữ liệu demo:** `npm run demo` dựng lại dữ liệu trong `monitor/demo/.tmp/` rồi mở board riêng ở <http://localhost:4318> (mock Jira, không đọc `monitor/.env`, không đụng board 4317). Bấm thẻ **ABC-101** để xem `analysis.md` / `design.md` dài (wide mode, mục lục, zoom), **ABC-102** để xem Diff có thay đổi thật nhưng ẩn `.agent-work`, `dist/`, `coverage/`, **ABC-112** để thấy gợi ý nhánh PR `feature/ABC-095-dark-mode` và `fix/ABC-095-contrast` cùng Diff có sẵn từ `diff.patch`, **ABC-111** để đọc `review-design.md` với findings theo mức độ.

**Công ty (`TRACKER=agent`):** board không gọi Jira. Bấm **↻ Tải lại sprint** để agent headless chạy skill Jira và ghi file sprint; log giờ xếp hàng và agent gửi ở lần đồng bộ tới. Cần `TRACKER_AGENT_HARNESS` (bắt buộc, không lấy theo `RUNNER_HARNESS`). Chi tiết: [docs/06-setup.md](../docs/06-setup.md).

**MCP (`TRACKER=agent` + `TRACKER_AGENT_TOOLS=mcp:atlassian`):** hoạt động như `agent` (bấm Tải lại sprint, log giờ xếp hàng và agent gửi ở lần đồng bộ tới), nhưng lần chạy headless đi qua Atlassian MCP thay vì skill. MCP phải được cấu hình ở phạm vi user của harness (ví dụ `claude mcp list` thấy `atlassian`). Cần `JIRA_BASE_URL` và `JIRA_BOARD_ID`, không cần token. Chưa kiểm chứng trên Jira công ty; chỉ harness `claude` dịch được tên tool MCP (gemini từ chối, codex/opencode theo config riêng). Lưu ý: `executeWrite` cho phép agent đồng bộ ghi mọi thao tác Jira không phá huỷ, không chỉ log giờ và chuyển trạng thái.

**Script (`TRACKER=script`):** board chạy ba lệnh bạn tự viết (`JIRA_SCRIPT_SPRINT`, `JIRA_SCRIPT_WORKLOG`, `JIRA_SCRIPT_TRANSITION`), trao đổi JSON qua stdin/stdout. Nhanh hơn `agent` vì không qua browser; ghi lên Jira ngay khi bạn xác nhận. Lệnh thứ tư `JIRA_SCRIPT_CONTEXT` (tuỳ chọn) lấy description, comment và trang Confluence của task một lần, cho thẻ (`📘 Jira`, `📘 <tên trang>`) và cho agent. Contract: [docs/08-jira-scripts.md](../docs/08-jira-scripts.md).

Mở <http://localhost:4317> → bấm **🔔 Bật thông báo** một lần.

Cần `npm ci` và `npm run build` một lần sau khi clone. Sau mỗi `git pull`, chạy lại `npm ci && npm run build`.

**Node:** server viết bằng TypeScript và chạy bằng type stripping của Node (không có bước build). Cần Node 22.12+ (`npm run doctor` kiểm tra) và cờ `--experimental-strip-types`: các script `npm` đã có sẵn cờ này; chạy `node monitor/server.js` tay thì shim tự chạy lại với cờ.

## Giao diện mới (/) và bản cũ (/legacy)

Board ở `http://localhost:4317/` là giao diện viết lại bằng React, cùng server và cùng API. Bản cũ (một file HTML) chạy ở `/legacy` trong một tuần để so sánh, sau đó sẽ bị xoá. `/next` và `/next/...` chuyển sang `/` để bookmark cũ vẫn mở được.

```bash
npm ci               # lần đầu, hoặc sau khi pull có đổi package
npm run build        # build vào monitor/web/dist
npm start            # rồi mở http://localhost:4317/
```

- `npm start` tự build khi chưa có `monitor/web/dist` (cần `node_modules`; thiếu thì in lệnh `npm ci && npm run build` và thoát).
- Bản build cũ hơn mã nguồn (thường sau `git pull`): server vẫn chạy bản đang có và in cảnh báo. Chạy `npm run build` để cập nhật. `npm run doctor` báo mục `Web build`.
- Khi sửa giao diện mới: `npm run dev` build lại web khi đổi mã, và khởi động lại server khi đổi mã trong `monitor/server/src/`.

## Tự chạy khi mở máy (Windows)

Dùng `monitor\start-board.bat [profile]` (mặc định `company`; ví dụ `monitor\start-board.bat home`). File này chạy đúng lệnh của `npm run start:<profile>`.

1. Nhấn Win+R, gõ `shell:startup`, Enter.
2. Tạo shortcut trong thư mục đó trỏ tới `monitor\start-board.bat` (thêm tên profile vào sau đường dẫn nếu cần).
3. Chuột phải shortcut → Properties → **Run: Minimized**.

Log ở `%USERPROFILE%\.work-monitor\board.log`. Muốn dừng board thì đóng cửa sổ thu nhỏ đó. Chạy lần hai khi board đang chạy sẽ lỗi trùng cổng — xem log.

## Thẻ di chuyển thế nào

| Khi | Thẻ sang |
|---|---|
| Bạn gửi prompt cho Claude Code | 🤖 AI đang chạy |
| Claude dừng | 🙋 Chờ bạn — kèm bước tiếp theo nếu skill có ghi (ví dụ `P10 · Run the self-test checklist`) |
| Claude xin quyền | 🙋 Chờ bạn + 🔥, thông báo ngay |
| Skill báo `blocked` / `failed` | 🙋 Chờ bạn + ⛔ |
| Skill báo `waiting-others` (ví dụ đã mở PR) | Ở cột hiện tại + chip `Đang chờ` (không tính slot) |
| Bạn chọn `Đánh dấu đang chờ…` trong menu thẻ | Ở cột hiện tại + chip `Đang chờ`; `Hết chờ` bỏ chip |
| Bạn kéo thả | Cột bạn chọn |
| Jira chuyển Done | ✅ Xong |

**Điều kiện:** làm việc trên nhánh có mã task, ví dụ `feature/ABC-123-login`. Nhánh không có mã task (như `main`) thì bỏ qua.

**Link tài liệu dưới tiêu đề thẻ:** `📘 BA` / `BA 1`, `BA 2`… = các trang Confluence (URL có `/wiki/`) trong description của Jira, mở tab mới. `✦ <file>.md` (viền nét đứt, nền xanh AI) = các file `.md` trong `.agent-work/<KEY>/` của repo/worktree nơi task chạy gần nhất (lấy từ sự kiện hook/runner; chưa chạy lần nào thì không có). Bấm vào để xem dạng chỉ đọc, render bằng [Streamdown](https://streamdown.ai) (GFM đầy đủ: bảng, task list, list lồng nhau, code, sơ đồ mermaid); bảng, code và sơ đồ có nút sao chép và phóng to toàn màn hình, sơ đồ kéo/zoom được. HTML thô hiện dạng chữ, chỉ link http(s) bấm được, ảnh không tải. File lớn hơn 200 KB sẽ bị cắt bớt. (Trang cũ `/legacy` vẫn dùng renderer tự viết `server/src/board/markdown.ts`.)

**WIP:** tối đa 2 thẻ trong 🤖 + 🙋 + 👤, tối đa 1 review. Kéo thẻ thứ 3 vào → bị chặn kèm lý do. Thẻ tự nhảy vào do Claude chạy thì không chặn được, nhưng đồng hồ slot sẽ chuyển đỏ.

## Thời gian: badge trên thẻ + thanh capacity tuần

Đọc Jira (`timeoriginalestimate`, `timeestimate`, `timespent`, `aggregatetimespent`, `duedate`, Start date). Chỉ ghi Jira khi bạn bấm Log trong form "Log giờ" (xem dưới).

- **Badge trên thẻ**: `còn 3h / OE 8h · hạn T5` + lý do quan trọng nhất (rê chuột để xem đủ các lý do). Đỏ: `quá hạn`, `không kịp hạn`. Vàng: `vượt OE +N%`, `còn 0h — chưa Done?`, `lẽ ra đã bắt đầu`. Thường: `thiếu OE (gợi ý ~Nh)` (đã có `analysis.md` mà chưa có OE; số giờ lấy từ size S/M/L của `requirement-analyzer`), `hạn rơi vào ngày nghỉ`. Thẻ Done chỉ có badge vàng `Done chưa log giờ` khi task (kể cả subtask) chưa có giờ log nào. Thẻ không có OE / remaining / hạn / phân tích thì không có badge.
- **Thanh capacity** ở header: capacity tuần = số ngày làm × 8h × 70% (5,6h/ngày, 28h/tuần). Vòng = remaining của các thẻ chưa Done trên capacity còn lại của tuần; cảnh báo đỏ khi còn lại > capacity còn lại. Không dùng OE: remaining được sửa trong tuần, và task mang từ sprint cũ sang vẫn giữ nguyên OE. OE gốc (không đổi) chỉ hiện để tham khảo trong popover. Thứ 7 / CN tính sang tuần sau.
- **Ngày nghỉ**: tick T2…T6 cạnh thanh. Lưu thành sự kiện `days-off` trong `events.jsonl`, chỉ cho tuần hiện tại.
- **Start date** của Jira là custom field: mặc định `customfield_10015`, đổi bằng `JIRA_START_FIELD`. Mới xác minh trên site cá nhân; **chưa xác minh** với Jira công ty.
- Ngày trong mock là cố định (tuần 30/11/2026): sau tuần đó các thẻ mock sẽ hiện `quá hạn`.

## Log giờ

- Nút **⏱ Giờ** trên mọi thẻ (cả thẻ Done, cả khi runner tắt) mở form: ngày, số giờ, set remaining, comment. Không có gì được log tự động — luôn phải bấm Log.
- **Nháp giờ**: lấy các sự kiện của task trong ngày đó (`events.jsonl`), cộng các khoảng ≤ 30 phút giữa hai sự kiện liên tiếp (khoảng dài hơn — chờ quota, nghỉ trưa, làm task khác — bị bỏ), trừ giờ đã log từ board cho task đó ngày đó, làm tròn 0,25h. Giờ log thẳng trên Jira **không** được trừ.
- **Ngày**: từ thứ Hai tuần này đến hôm nay (Thứ 7 / CN: thứ Hai *trước đó*). Không log cho ngày tương lai. Giờ bắt đầu (`started`) = sự kiện đầu tiên sau lần log trước trong ngày; không có sự kiện thì 09:00 (hôm nay: không muộn hơn giờ hiện tại).
- **Giới hạn**: > 0 và ≤ 12h mỗi lần. Remaining 0–999h; để trống = Jira tự trừ (`adjustEstimate=auto`). Comment ≤ 4000 ký tự. Form cảnh báo (không chặn) khi đã log + số giờ > 1,5 × OE.
- **Nhắc log**: khi một bước kết thúc (thẻ rời cột AI sang Chờ bạn hoặc sang thẻ `Đang chờ`, hoặc vào Done) và nháp ≥ 0,25h, góc phải dưới hiện `Log Xh cho KEY?`. Không nhắc khi AI xin quyền, khi hết quota harness, khi mới mở / tải lại trang. Bấm ✕ thì không nhắc lại task đó (trong ngày đó) cho tới khi nháp tăng thêm ≥ 0,25h. Bộ nhớ nhắc nằm trong tab, tải lại trang là mất.
- Log vào **chính issue của thẻ** (task cha có OE), không vào subtask từng bước. Badge `Done chưa log giờ` đọc `aggregatetimespent` (gồm subtask), nếu không có thì `timespent`.
- **Quyền Jira cần**: "Work on issues" + "Log work". Đã xác minh trên site cá nhân (2026-11-29): `adjustEstimate=new`, `adjustEstimate=auto` (Remaining tự trừ) và `aggregatetimespent` trên endpoint agile. Jira công ty (quyền, Tempo) **chưa xác minh**.
- **📋 Báo cáo** (header): copy text báo cáo cho sprint — mỗi task có OE hoặc giờ đã log: OE, đã log, còn lại, % so với OE (Done: giờ đã log; chưa Done: đã log + còn lại). Lần log nào **set remaining cao hơn mức Jira tự trừ** được tính là "tăng remaining", comment của lần đó là lý do và hiện trong báo cáo. Cuối báo cáo: **thực tế / OE theo size** S/M/L của analyzer (task Done). Tỷ lệ này cũng hiện cạnh gợi ý "thiếu OE". Chỉ tính các task trong sprint đang chạy (board chưa lưu sprint cũ).
- **Mock**: log được giữ trong bộ nhớ server (không ghi `mock/sprint.json`), restart là mất.
- Nếu Jira đã nhận log mà board không ghi được sự kiện `worklog`, toast báo "nháp có thể bị trùng" — kiểm tra trước khi log lại.

## Chạy agent từ board (Agent Runner)

Thiết kế: [docs/05-agent-runner.md](../docs/05-agent-runner.md). Bật bằng cách thêm vào `monitor/.env`:

```
RUNNER_REPO=C:/work/fe-app        # repo FE duy nhất
RUNNER_BASE_BRANCH=main
RUNNER_HARNESS=claude             # ở nhà: claude (mặc định) · công ty: gemini
# RUNNER_REVIEW_HARNESS=...       # mặc định = harness chính, phiên mới
# RUNNER_AGENTS_FILE=...          # cài đặt ⚙ Agents, mặc định ~/.work-monitor/agents.json
# RUNNER_VERIFY_CMD=...           # lệnh 🟢 verify trong worktree review, mặc định npm run verify
# EDITOR_KIND=vscode                    # nút 📝 Editor: vscode | nvim | command
# EDITOR_COMMAND=code --profile review  # chỉ khi EDITOR_KIND=command
```

- Thẻ có nút **▶** cho bước gợi ý và menu **⋯ Chạy agent** (nhóm theo agent = skill). Mỗi lần bấm có thể kèm ghi chú (link tài liệu BA, phương án đã chọn...).
- **⚙ Agents** (header): chọn harness / model / bật-tắt cho từng agent, lưu theo máy. Harness không giới hạn được quyền (codex, opencode) có dòng ⚠️ kèm khai báo quyền (`~/.work-monitor/harnesses.json`, làm theo AGENT-SETUP bước 5b). **✎ Sửa skill**: form sửa SKILL.md, khoá tên, tên mục và mục Report status. Chi tiết: [docs/05 mục 2b](../docs/05-agent-runner.md#2b-agent--skill-cấu-hình-và-sửa-trên-board).
- Lần đầu chạy một task: board tạo **worktree** `<repo>-worktrees/<KEY>` trên nhánh `feature/<KEY>-<slug>` — repo chính không bị đổi nhánh. Repo chính đang ở nhánh của task → chạy luôn ở đó.
- Đang chạy: thẻ ở 🤖, có **⏹ Huỷ** và **📜 Log** (log nằm ở `.agent-work/<KEY>/runs/` trong worktree; restart board vẫn mở được log của lần chạy mới nhất).
- Xong: thẻ về 🙋 với bước tiếp theo do skill báo; lỗi → ⛔ "Agent lỗi — xem log"; hết quota harness → 🙋 "Hết quota harness — reset <giờ>" (không đỏ; text Gemini chưa kiểm chứng).
- **Phiên (chỉ Claude)**: chạy lại một hành động mặc định **tiếp tục phiên trước** — nút / mục menu có **↻**. Muốn bắt đầu lại: chọn **"<hành động> · phiên mới"** trong menu ⋯. Hành động review luôn phiên mới; Gemini luôn phiên mới. Phiên cũ mất → tự chạy lại với phiên mới (log ghi `[runner] resume failed`). Id lưu ở `.agent-work/<KEY>/sessions.json`. Chi tiết: [docs/05](../docs/05-agent-runner.md#phiên-session--chỉ-claude).
- Task đã có worktree: thẻ có **🔀 Diff** (thay đổi so với điểm tách nhánh khỏi `RUNNER_BASE_BRANCH`, gồm cả file chưa track, chỉ đọc; hiển thị 2 cột kiểu GitHub hoặc 1 cột, board nhớ lựa chọn. Dùng diff2html 3.4.56 (MIT) để sẵn trong `web/vendor/`, không tải từ CDN) và **📝 Editor** (mở thư mục worktree bằng `EDITOR_KIND` / `EDITOR_COMMAND`). Đang chạy agent thì diff ghi "đang chạy". Diff > 1 triệu ký tự bị cắt — mở editor để xem hết.
- Không commit, không push, không mở PR — vẫn làm tay.
- Worktree mới **chưa có `node_modules`**: trước khi bấm "Code" (`implement`) lần đầu, chạy `npm install` trong worktree.

## Hook (Claude Code, Codex, Gemini)

Hook Claude nằm trong `~/.claude/settings.json` (`UserPromptSubmit`, `Stop`, `Notification`). Mỗi sự kiện ghi 1 dòng vào `~/.work-monitor/events.jsonl`. Một script chung `hooks/harness-hook.js <harness>` dùng cho mọi harness; bảng sự kiện của từng harness nằm trong adapter (`lib/harnesses/`).

```bash
node monitor/install-hooks.js               # = claude: cài lại (an toàn khi chạy nhiều lần)
node monitor/install-hooks.js codex gemini  # cài cho codex và gemini
node monitor/install-hooks.js --uninstall   # gỡ, giữ nguyên các hook khác (thêm tên harness nếu cần, ví dụ: codex gemini --uninstall)
```

- **Codex:** sau khi cài, mở codex và duyệt hook bằng `/hooks` trước khi nó chạy.
- **Gemini / Codex: chưa kiểm chứng** trên máy thật — làm theo tài liệu của từng CLI, chưa chạy thử.
- `hooks/claude-hook.js` được giữ lại để các máy đã cài trước đó vẫn chạy, không cần cài lại.

Trước khi ghi, script sao lưu từng file cài hook thành `<file>.bak-work-monitor`.

> Hook trỏ tới **đường dẫn tuyệt đối** của thư mục work-monitor. Đổi chỗ thư mục → chạy lại `install-hooks.js`.

## Chuyển sang Jira thật (laptop công ty)

1. Tạo API token: <https://id.atlassian.com/manage-profile/security/api-tokens>
2. Copy `monitor/.env.example` → `monitor/.env` (đã git-ignore), điền:
   ```
   TRACKER=rest
   JIRA_BASE_URL=https://<company>.atlassian.net
   JIRA_EMAIL=<email>
   JIRA_TOKEN=<token>
   JIRA_BOARD_ID=<số trong URL board: .../boards/<id>>
   ```
   Runner cũng dùng `JIRA_BASE_URL` để báo cho agent `analyze` biết site Jira (đọc issue headless).
3. `npm start`. Lỗi Jira hiện thành banner đỏ trên board; board giữ dữ liệu lần tải được gần nhất.

Board lấy: sprint **active** của board đó · issue **giao cho bạn** · task cha = thẻ task, trừ task cha có tiêu đề **bắt đầu bằng** "Review" (trừ "fix") = task chứa, bị ẩn · sub-task có chữ "review" (trừ "fix") **đã In Progress** = thẻ review. Đổi quy tắc bằng `JIRA_PARENT_REVIEW_REGEX` (task cha) / `JIRA_REVIEW_REGEX` (sub-task) / `JIRA_EXCLUDE_REGEX`.

> ✅ **Đã thử với Jira Cloud thật** (site cá nhân, 2026-11-29): board tải đúng sprint active, task giao cho mình và sub-task review đang In Progress. Board phải là loại **scrum** (board *simple/kanban* trả lỗi "The board does not support sprints"). Chưa thử Jira của công ty. Nếu công ty chặn API token, xem phương án cookie trong [docs/04-monitor.md](../docs/04-monitor.md#6-jira-adapter).

### Site test cá nhân

`dungnm243.atlassian.net` có dữ liệu để thử end-to-end:

| | |
|---|---|
| Jira project | `WM` (Work Monitor Test, scrum) · board id **34** · sprint `WM Sprint 1` |
| Issue | WM-1…WM-3: task giao cho mình · WM-4: task của người khác · WM-5: sub-task "Code review" của WM-4, In Progress |
| Confluence | space `WM` · trang BA mẫu `[BA] Login form — remember me` (WM-1 link tới) — agent đọc qua MCP Atlassian |

## Cấu trúc

```
monitor/
  server.js            lối vào: chạy server/src/main.ts (TypeScript; tự thêm cờ --experimental-strip-types)
  server/src/main.ts   khởi động: đọc config, tạo app, lắng nghe 127.0.0.1, bật poll và watcher
  server/src/config.ts mọi biến môi trường của server, đọc một lần thành Config
  server/src/http/     app, bảo mật Host/token/Origin, static, SSE, route table, đọc body (zod)
  server/src/routes/   route theo nhóm: state, docs, runs, jira, agents, context, report, days-off, pr-branches
  server/src/board/    board.ts (logic thuần: cột, WIP, ưu tiên), time.ts (ngày làm việc, badge thời gian, capacity tuần), markdown.ts
  server/src/jira/     adapter: mock, Jira Cloud REST, script, agent
  server/src/runner/   chạy agent headless trong worktree của task (index.ts; actions, prompt, worktree, history…)
  server/src/context/, docs/, agents/, dev.ts
  server/test/         test của server (*.test.ts, node:test)
  shared/src/api.ts    schema zod của body các POST (dùng chung với web)
  web/app/             giao diện mới (React + Vite), build vào web/dist
  legacy/index.html    giao diện cũ (1 file), chạy ở /legacy đến khi bỏ
  lib/events.js        đọc / ghi events.jsonl (JS, // @ts-check: nằm trên đường hook)
  lib/web-build.js     kiểm tra bản build web có cũ hơn mã nguồn không
  hooks/harness-hook.js hook chung cho claude / codex / gemini
  hooks/claude-hook.js  giữ cho máy cài hook Claude trước đây (gọi harness-hook.js claude)
  lib/harness-decl.js khai báo quyền của harness không giới hạn được (docs/07 mục 6)
  lib/harnesses/       adapter từng harness (claude, gemini, codex, opencode) — docs/07
  lib/hook-event.js    sự kiện hook trung tính (prompt / waiting / stop) → events.jsonl
  install-hooks.js     cài / gỡ hook global
  mock/sprint.json     sprint giả lập
  test/                test của các module JS (npm test)
```

Các module JS trong `lib/`, `hooks/`, `doctor.js`, `install-hooks.js` không dùng flag TypeScript (hook chạy bằng `node` thường), nên không được import file `.ts`.

## Xử lý sự cố

| Triệu chứng | Kiểm tra |
|---|---|
| Thẻ không nhảy cột | Nhánh có mã task không? `~/.work-monitor/events.jsonl` có dòng mới không? Mở phiên Claude Code **mới** sau khi cài hook |
| Không có thông báo | Đã bấm 🔔 chưa? Windows Focus Assist / trình duyệt có chặn không? Tab board phải đang mở |
| Thẻ hiện "AI đã dừng" mà không có bước | Task chưa từng có dòng `status.jsonl` (skill không ghi, hoặc không dùng skill) — bình thường. Nếu đã có status trước đó, thẻ giữ bước cũ: `AI đã dừng · P10 · …` |
| Banner đỏ Jira | Sai token / board id / mạng công ty |

## Chưa có

- Hook cho OpenCode / Antigravity khi **bạn tự chạy** (chạy qua board thì đã có sự kiện, không cần hook). Hook Codex / Gemini đã có nhưng **chưa kiểm chứng** trên máy thật.
- Tự khởi động server cùng Windows (tạm thời chạy `npm start` thủ công).
- Thẻ review đến từ PR GitHub; ghi ngược trạng thái lên Jira.
