# 12 — Kịch bản kiểm thử (đợt 2026-12-05 → 12-06)

Phủ mọi thứ làm trong đợt này: lịch sử phiên bản tài liệu và hand-off (T1–T8), sửa giao diện, chuyển server sang TypeScript (V0–V7), trình xem tài liệu streamdown, chip tài liệu dự án/AI, chip harness theo skill, và tái thiết kế dịch vụ ngoài S0–S7 (docs/11).

**Quy tắc chạy (bắt buộc)**
- Không đọc `monitor/.env`, không chạy `npm start`, `npm run doctor`, `start:*`, `doctor:*` (chúng nạp `monitor/.env`). Gọi `node --experimental-strip-types --disable-warning=ExperimentalWarning monitor/server.js` hoặc `monitor/doctor.js` với env truyền tường minh.
- Không đụng cổng 4317 (board thật). Dùng 4401–4420; demo dùng 4318.
- Mọi file tạm, script phụ, ảnh chụp, log: chỉ trong `reports/test-run/` (git-ignored). Không sửa file đã track; nếu một kịch bản cần sửa tạm (A2), khôi phục bằng `git checkout -- <file>` ngay sau đó.
- Lệnh `gh`, `code`, `nvim`, `wt` thật: chỉ lệnh đọc (`--help`, `--version`, `gh pr list`, `gh pr diff`, `gh auth status`). Không mở cửa sổ editor thật: dùng editor giả ghi lại tham số.
- Chạy server ở chế độ nền phải có timeout và phải tắt sau mỗi kịch bản (kể cả khi lỗi).
- Fixture có sẵn: chạy `npm run e2e` một lần sẽ dựng `monitor/e2e/.tmp/` (repo runner, `fakebin/claude.cmd`, agents.json). Có thể chép sang `reports/test-run/` để dùng.

Mỗi kịch bản ghi: **PASS / FAIL / BLOCKED** + bằng chứng (lệnh, output rút gọn, ảnh). FAIL kèm bước tái hiện tối thiểu.

## G — Cổng chất lượng
| ID | Bước | Kỳ vọng |
|---|---|---|
| G1 | `npm test` | 0 fail (server, web, shared) |
| G2 | `npm run typecheck` | không lỗi |
| G3 | `npm run lint` | không lỗi mới so với `main` (chạy cả hai, so sánh) |
| G4 | `npm run e2e` | 47+ pass |
| G5 | `npm run demo:check` | pass (lưu ý: trong worktree `.wt/` có lỗi Tailwind `@source` đã biết — ghi nhận, không tính FAIL nếu cùng lỗi đó) |
| G6 | `npm run perf` | pass, ghi lại số đo |

## A — Kiến trúc & ranh giới (S0)
| ID | Bước | Kỳ vọng |
|---|---|---|
| A1 | grep: `mcp__` trong `monitor/server/src` | 0 kết quả (chỉ được có trong `monitor/lib/harnesses/claude.js`) |
| A2 | Thêm tạm `import '../services/vcs/git-cli.ts';` vào `monitor/server/src/runner/index.ts`, chạy `node --experimental-strip-types --test monitor/server/test/architecture.test.ts`, rồi `git checkout --` file | test FAIL nêu rõ vi phạm; sau khôi phục PASS |
| A3 | grep `spawn`/`execFile` với `'git'` ngoài `services/vcs/` | 0 |
| A4 | grep `require\|import` tới `lib/harnesses` ngoài `services/agent-cli/` (trong server/src) | 0 |
| A5 | grep `'gh'` ngoài `services/code-host/`; `nvim`/`--goto` ngoài `services/editor/` | 0 |
| A6 | Mỗi file trong `services/<port>/` chỉ import port của nó, `ports/errors.ts`, `services/process.ts`, file cùng thư mục, Node (ngoại lệ có ghi chú: `code-host/none.ts` nhận kiểu `Vcs`) | đúng |

## P — runProcess (S0)
| ID | Bước | Kỳ vọng |
|---|---|---|
| P1 | Script trong `reports/test-run/` gọi `runProcess` với lệnh node sinh một tiến trình con ngủ 60 s; `timeoutMs: 1000` | `timedOut: true` sau ~1 s; PID con và cháu đều không còn (`tasklist /FI "PID eq N"`) |
| P2 | Lệnh không tồn tại | reject/kết quả lỗi đọc được, không treo |
| P3 | stdout lớn (~5 MB) | nhận đủ, không cụt |
| P4 | `input` qua stdin | tiến trình nhận đúng nội dung |

## C — Cấu hình & khởi động (S7)
Khởi động server với env tối thiểu `TRACKER=mock WORK_MONITOR_PORT=44xx WORK_MONITOR_EVENTS=reports/test-run/ev.jsonl WORK_MONITOR_CONTEXT_DIR=reports/test-run/ctx`, timeout 15 s.
| ID | Bước | Kỳ vọng |
|---|---|---|
| C1 | env tối thiểu | server lên, `GET /api/state` 200 |
| C2 | thêm `JIRA_ADAPTER=mock` | thoát mã 1, thông báo "Biến cấu hình đã đổi tên: JIRA_ADAPTER → TRACKER" |
| C3 | cùng lúc `JIRA_ADAPTER`, `RUNNER_EDITOR`, `JIRA_SYNC_HARNESS`, `JIRA_SPRINT_FILE`, `JIRA_SYNC_TOOLS`, `JIRA_MCP_SERVER` | một thông báo liệt kê đủ cả 6 với tên mới |
| C4 | `TRACKER=mcp` | lỗi rõ ràng (giá trị mcp đã bỏ, dùng agent + `TRACKER_AGENT_TOOLS`) |
| C5 | `TRACKER=agent` không có `TRACKER_AGENT_HARNESS` | lỗi rõ ràng |
| C6 | `TRACKER_AGENT_TOOLS=mcp:` / `foo` | lỗi; `mcp:atlassian` hợp lệ |
| C7 | `EDITOR_KIND=emacs`, `CODE_HOST=gitlab`, `DOCS=foo` | mỗi cái một lỗi nêu giá trị hợp lệ |
| C8 | `RUNNER_HARNESS=nope` (có `RUNNER_REPO` hợp lệ) | khởi động thất bại, nêu harness không biết |
| C9 | Đọc `monitor/profiles/home.env`, `company.env`, `.env.example` | không còn tên biến cũ; mỗi biến mới có chú thích |
| C10 | `node monitor/doctor.js` với env sạch + `JIRA_ADAPTER=mock` | check FAIL nêu tên mới; doctor không crash |
| C11 | doctor với `EDITOR_KIND` = vscode / nvim / command(`EDITOR_COMMAND=echo`) | check Editor kiểm đúng lệnh (`code` / `nvim` / `echo`) |
| C12 | grep tên biến cũ trong `monitor/`, `docs/`, `templates/`, `README.md` | chỉ còn trong bảng đổi tên và tài liệu di chuyển |

## T — Issue tracker & quyền agent (S1)
| ID | Bước | Kỳ vọng |
|---|---|---|
| T1 | Dựng prompt (import `runner/prompt.ts`, `buildPrompt`) với `trackerAccess` = context-files / tools(mcp atlassian, site) / none | context-files: chỉ trỏ tới file context, không nhắc MCP; tools: nêu công cụ + site; none: không có dòng tracker. Không prompt nào có `mcp__` hay "cloudId" |
| T2 | Adapter claude `command()` với grant `{kind:'mcp',server:'atlassian',access:'read'}` | `--allowedTools` chứa các `mcp__atlassian__*` đọc |
| T3 | grant mcp server `foo` cho claude; grant mcp bất kỳ cho gemini | `{ unsupported }`, không spawn |
| T4 | Server `TRACKER=agent TRACKER_AGENT_HARNESS=gemini TRACKER_AGENT_TOOLS=mcp:atlassian` (+ file sprint giả), `POST /api/refresh` | `ok:false`, reason chứa "Harness gemini không dùng được"; không có tiến trình gemini nào được spawn |
| T5 | `TRACKER=mock`: chạy một action (fake claude trong PATH) rồi đọc prompt đã ghi trong log | prompt dùng file context, không nhắc Jira MCP — đây là lỗi gốc ở công ty |
| T6 | Skill `requirement-analyzer`, `reviewer` trong `.agents/skills/` | không nhắc tên công cụ MCP cụ thể |
| T7 | `TRACKER=script` có context command trả về trường `pages` | lỗi "pages đã chuyển sang DOCS_SCRIPT_PAGE" |

## D — Doc source (S2)
| ID | Bước | Kỳ vọng |
|---|---|---|
| D1 | `DOCS=script DOCS_SCRIPT_PAGE=<script giả in JSON trang>` + issue mô tả có link | `POST /api/context/refresh` → thư mục context có trang |
| D2 | `DOCS=none` | context không có trang, không lỗi |
| D3 | `DOCS=confluence` trỏ `CONFLUENCE_BASE_URL` tới server HTTP giả trên localhost (script trong reports/) | chỉ link cùng host được tải; header Authorization có mặt; link host khác bị bỏ qua |
| D4 | Không đặt `CONFLUENCE_*` nhưng có `JIRA_BASE_URL/EMAIL/TOKEN` giả | Confluence dùng giá trị JIRA_* (kiểm qua server giả) |
| D5 | Server giả trả 401 / 404 / HTML rác | context vẫn tạo, lỗi trang đọc được, không crash |

## R — Agent CLI & runner (S3)
| ID | Bước | Kỳ vọng |
|---|---|---|
| R1 | agents.json: analyze=claude, design=opencode, plan=codex; xem chip runner trên board (Playwright ad-hoc, ảnh) | chip liệt kê đúng các harness của skill đang bật, không phải một harness chung |
| R2 | Tắt một skill trong ⚙ Agents | chip cập nhật bỏ harness đó |
| R3 | Harness của một skill không có trên máy | chip cảnh báo ⚠ đúng skill |
| R4 | Chạy action với fake claude: run-end event | có `promptChars`/usage tokens (theo f29ea5d) |
| R5 | Prompt tham chiếu file skill thay vì chép nội dung (d8bf653) | prompt chứa đường dẫn SKILL.md, không chứa thân skill |
| R6 | Hand-off inputs: chạy design sau analyze | prompt nêu analysis.md làm input; history có dòng based-on |

## V — Git (S4) và lịch sử tài liệu
| ID | Bước | Kỳ vọng |
|---|---|---|
| V1 | `POST /api/run` cho thẻ mock | worktree tạo dưới `RUNNER_WORKTREE_ROOT`, đúng nhánh |
| V2 | Sửa file trong worktree, `GET /api/diff?key=` | diff đúng; `DIFF_IGNORE` và `.agent-work` bị ẩn |
| V3 | Ghi 2 phiên bản `analysis.md` trong `.agent-work/<KEY>/`, `GET /api/doc/versions`, `GET /api/doc/diff` | 2 phiên bản, diff đúng |
| V4 | Xoá repo của task / `.git` là file | không crash, API trả rỗng/lỗi đọc được (a137bf0, d393f35) |
| V5 | Tài liệu cũ hơn đầu vào | chip "stale" hiện (UI) |

## E — Editor (S5)
Dùng editor giả: script `.cmd` trong `reports/test-run/bin` ghi argv + env ra file.
| ID | Bước | Kỳ vọng |
|---|---|---|
| E1 | `EDITOR_KIND=vscode`, `code.cmd` giả đứng đầu PATH, `POST /api/open-editor` | argv = `--new-window <worktree>` |
| E2 | Board khởi động với `GIT_DIR=x VSCODE_IPC_HOOK=y ELECTRON_RUN_AS_NODE=1` | env ghi lại không có 3 biến đó; PATH còn |
| E3 | `EDITOR_KIND=command EDITOR_COMMAND=<script giả> --flag` | argv = `--flag <worktree>` |
| E4 | `EDITOR_KIND=nvim EDITOR_TERMINAL=<script giả>` | argv = `nvim <worktree>` |
| E5 | `EDITOR_KIND=nvim` không có `EDITOR_TERMINAL` trên win32 | lệnh dựng là `wt.exe -d <dir> nvim <dir>` (kiểm qua `open()` trực tiếp, không spawn) |
| E6 | Worktree có `%` hoặc `"` trong đường dẫn (vscode/command, win32) | lỗi unsupported đọc được, HTTP không 500 câm |
| E7 | Thẻ chưa có worktree | lỗi "chưa có worktree" |
| E8 | Thật (chỉ đọc): `code --help` | có `--new-window` và `--goto` → ghi lại để bỏ nhãn UNVERIFIED |

## H — Code host (S6)
| ID | Bước | Kỳ vọng |
|---|---|---|
| H1 | `CODE_HOST=none`, repo runner có nhánh origin chứa key, `GET /api/pr-branches?key=` | trả nhánh khớp, tối đa 10, sắp xếp |
| H2 | `CODE_HOST=gh`, `gh.cmd` giả in JSON 3 PR | trả head của PR khớp key; shape `{branches,error}` không đổi |
| H3 | `gh.cmd` giả thoát 1 với "not logged in" | quay về nhánh origin, không lỗi |
| H4 | `gh.cmd` giả in JSON hỏng | `error` đọc được, `branches: []` |
| H5 | Thật (chỉ đọc): `gh pr list --state open --json number,title,headRefName,baseRefName,url,author,isDraft --limit 5` trong repo này | tên trường khớp adapter (author là object có `login`) → ghi lại |
| H6 | Thật: `gh auth status` khi đã/không đăng nhập | ghi lại stderr thực tế; regex `auth|login` có bắt được không |

## U — Giao diện (main, đêm 05→06)
Playwright ad-hoc vào `npm run demo` (cổng 4318), cả sáng và tối, ảnh vào `reports/test-run/ui/`.
| ID | Bước | Kỳ vọng |
|---|---|---|
| U1 | Mở tài liệu dài (perf doc) trong drawer | streamdown render: bảng full-width, code block có nút, mermaid đọc được |
| U2 | Mục lục (outline) | heading khớp tài liệu, bấm nhảy đúng chỗ, không trùng |
| U3 | Chip tài liệu dự án vs AI | phân biệt được bằng kiểu (không chỉ màu) cả sáng/tối |
| U4 | Bộ chọn phiên bản tài liệu + bật diff | chuyển phiên bản đúng nội dung, diff tô đúng |
| U5 | Bàn phím: mở/đóng dialog, drawer, menu Move bằng Tab/Enter/Esc | focus quay lại nút đã mở; chỉ một nút đóng |
| U6 | Tray "việc tiếp theo", thẻ gọn, trạng thái thẻ chung | hiển thị đúng như e2e mô tả; không tràn chữ ở 1280 và 1920 px |
| U7 | Worklog dialog | chọn đích sub-task, nhập giờ, gửi (mock) thành công |
| U8 | Console trình duyệt | không lỗi/warn React trong cả luồng U1–U7 |

## S — Server TypeScript (V0–V7) & sự kiện
| ID | Bước | Kỳ vọng |
|---|---|---|
| S1 | `node monitor/server.js` không có cờ strip-types | tự re-exec, chạy được |
| S2 | events.jsonl 50k dòng, ghi thêm 1 dòng | state cập nhật, không đọc lại toàn file (đo thời gian) |
| S3 | events.jsonl có dòng hỏng / dòng ghi dở | bỏ qua, không crash |
| S4 | Hook: `CLAUDE_SETTINGS=reports/test-run/settings.json node monitor/install-hooks.js` rồi gửi sự kiện qua `monitor/hooks/*` | cài vào file tạm, sự kiện tới board thử |

## Báo cáo
`reports/test-run/REPORT.md`: bảng ID | kết quả | bằng chứng, rồi danh sách FAIL theo mức nghiêm trọng, rồi các mục UNVERIFIED nay đã kiểm (E8, H5, H6).
