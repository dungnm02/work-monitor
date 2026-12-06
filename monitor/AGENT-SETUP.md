# Work Monitor — setup guide for agents

You are setting up the Work Monitor (this `monitor/` folder) on the human's machine. Follow the steps in order. The human owns every decision; your job is to run the listed checks and report exactly what happened.

## Hard rules (read first, they override everything below)

1. **Do not guess.** If you do not know a value for certain (a path, URL, board id, branch, harness, skill name, port), ask the human. Never fill a value with something that "looks right", and never copy an example value from this guide or `.env.example`.
2. **Do not look for a solution on your own.** When a step fails, stop that step and report it (format at the end). Do not:
   - install, upgrade or uninstall anything (npm packages, CLIs, Node, global skills, plugins, MCP servers), except the `npm ci` in step 3;
   - edit code or tests under `monitor/`, `.agents/skills/` or `templates/`;
   - try other flags, other commands, other harnesses, or retry in a different way;
   - edit any global config (`~/.claude`, `~/.codex`, `~/.gemini`, shell profiles, PATH) except through the commands in step 5;
   - kill processes, free ports, or delete files you did not create in this session;
   - search the web for fixes.
   You may suggest a likely cause in the report, labelled **"guess, not tried"**. Do not act on it.
3. **Only these actions are allowed:** read files; run the commands listed in the steps; copy `monitor/.env.example` to `monitor/.env` when `monitor/.env` does not exist; write into `monitor/.env` the values the human gave you in this conversation; edit the `TRACKER` / `TRACKER_AGENT_*` or `RUNNER_HARNESS` lines of `monitor/profiles/<profile>.env` that step 2 allows, after the human approves it; run `install-hooks.js` for the harnesses the human named; run the read-only inspect commands of step 5b and write the permission declaration file `~/.work-monitor/harnesses.json` (step 5b); start the board.
4. **Secrets.** Never ask the human to paste a token into the chat. The human writes `JIRA_TOKEN` (and any other secret) into `monitor/.env` themselves. You only check that the line is non-empty; never print, log or quote its value. Never put secrets or machine paths in `monitor/profiles/*.env`. Never commit `monitor/.env`.
5. **Report facts, not conclusions.** "Done" means you ran the command and saw the expected result. If you did not run it, say "not run". Some features have never run on a real machine (list below): for those, report what you observed, never "it works".

## Before you start: ask the human

Ask for all of these in one message, then wait for the answers.

| Question | Why |
|---|---|
| Profile: `home` or `company`? | Picks `npm run doctor:<profile>` / `start:<profile>` |
| Which harness CLIs are installed and logged in here (`claude`, `gemini`, `codex`, `opencode`)? | Runner + hooks; you will not install any |
| Path of the FE repo the agents will work in (`RUNNER_REPO`), and its base branch (`RUNNER_BASE_BRANCH`) | Leave the runner off if the human says so |
| Jira mode: `rest` (API token), `agent` (company skill through a browser), `agent` + MCP (Atlassian MCP through a headless harness), `script` (client commands) or `mock` | `TRACKER` |
| For `rest`: `JIRA_BASE_URL`, `JIRA_BOARD_ID`, `JIRA_EMAIL` (the human writes `JIRA_TOKEN` into `.env` themselves) | Jira REST |
| For `agent`: the harness for the sync run (`TRACKER_AGENT_HARNESS`), the company skill's name if known (`TRACKER_AGENT_SKILL`), and whether it goes through MCP (then the MCP server name, `TRACKER_AGENT_TOOLS=mcp:<server>`) | Sync run |
| For `script`: the three commands (`JIRA_SCRIPT_SPRINT`, `JIRA_SCRIPT_WORKLOG`, `JIRA_SCRIPT_TRANSITION`), if the human gives them | `docs/08-jira-scripts.md` |
| Install hooks for which harnesses? | Step 5 |

A value the human does not know stays unset. Mention it in the report; do not invent one.

## Steps

Run every command from the repo root (the folder that holds `package.json`). For each step: run it, compare with **Expected**, and on anything else follow **On failure**.

### 1. Tools

```
node --version
git --version
```
**Expected:** Node `v22.12.0` or newer; git prints a version.
**On failure:** report the exact output. Do not install or switch Node versions.

### 2. `monitor/.env`

- If `monitor/.env` is missing, copy `monitor/.env.example` to `monitor/.env`.
- Set only the values the human gave you. Leave every other line as it is.
- Ask the human to add `JIRA_TOKEN` themselves when Jira mode is `rest`, then check that the line is non-empty, without printing it.
- **`TRACKER`, its `TRACKER_AGENT_*` companions (`TRACKER_AGENT_HARNESS`, `TRACKER_AGENT_TOOLS`, `TRACKER_AGENT_SKILL`) and `RUNNER_HARNESS` live in `monitor/profiles/<profile>.env`, and that file wins over `monitor/.env`** (`npm run start:<profile>` loads `.env` first, then the profile). Writing these values into `.env` alone has no effect. So for each of them:
  - if the human's answer equals the value in the profile file, change nothing;
  - if it differs, show the human the one-line change (`KEY=value` in `monitor/profiles/<profile>.env`) and edit that profile line only after the human approves it. Change no other line in the profile file, and put no secret or machine path there.

**Expected:** `monitor/.env` holds the human's values; `TRACKER`, `TRACKER_AGENT_*` and `RUNNER_HARNESS` match the profile file, or the human approved the profile lines you changed. Old names (`JIRA_ADAPTER`, `JIRA_SYNC_HARNESS`, `JIRA_SYNC_*`, `JIRA_MCP_SERVER`, `JIRA_SPRINT_FILE`, `RUNNER_EDITOR`) are refused by the server and by doctor: report them, never write them.
**On failure** (file not writable, the human is unsure about a value): report and wait.

### 3. Install and test

```
npm ci
npm run build
npm test
```
**Expected:** `npm ci` finishes without errors; `npm run build` ends after the Vite build output with no error; `npm test` shows `# fail 0` for the node tests and a Vitest `Tests ... passed` line.
**On failure:** report the failing command, its output and the names of failing tests. Do not retry with other flags (for example `--legacy-peer-deps`), and do not edit code, tests or the lockfile.

### 4. Doctor

```
npm run doctor:<profile>
```
**Expected:** no ❌ line. ⚠️ lines are allowed; copy them into the report.
**On failure:** for each ❌ line, report the line and the `→` hint under it. You may apply a hint only when it means writing a value the human already gave you into `monitor/.env`. Anything else (install a CLI, log in, start a Jira sprint) is for the human: report it.

### 5. Hooks (only for the harnesses the human named)

```
node monitor/install-hooks.js <harness> [<harness> ...]
```
**Expected:** one `Installed Work Monitor hooks for <harness> ...` line per harness. The script backs up each settings file to `<file>.bak-work-monitor` first.
**Codex:** tell the human to open `codex` and approve the hook with `/hooks`. You cannot do this for them.
**OpenCode:** the command prints `Installed Work Monitor plugin for opencode in <dir>`. It copies `monitor/hooks/opencode-plugin.js` to `<opencode config>/plugins/work-monitor/index.js` with a `config.json` beside it, and edits no `opencode.jsonc` and no other plugin. OpenCode reloads the plugin when that file changes (observed on 2.4.3); if the running app keeps the old behaviour, restart OpenCode. Observed live on 2.4.3: `prompt`, `permission.asked` → waiting, and `session.step.ended` with `finish: "stop"` → stop. The plugin runs inside the OpenCode service, so it writes to the events file of the service's environment: `WORK_MONITOR_EVENTS` exported in the shell is ignored while a service is already running (events go to `~/.work-monitor/events.jsonl`). Restart the service with that variable set to write elsewhere.
**On failure:** report the exact output. If a settings file is not valid JSON, the script stops without writing. Do not repair that file yourself.

### 5b. Declare permissions (only harnesses the board cannot restrict)

The board can limit `claude` and `gemini` per action. Harnesses whose adapter says `permissions.scoped: false` decide their own permissions, so the board only shows a warning for them. Currently: `codex`, `opencode` (see `monitor/lib/harnesses/<name>.js`).

When the runner sets `RUNNER_OPENCODE_AUTO=1`, `opencode` gets `--auto`: declare `shell` and `verify` as the effective headless behaviour (approved unless a deny rule matches), because the deny rules in the OpenCode config still win.

For each such harness the human named:
1. Follow that adapter's `permissions.inspect` text. It is read-only: **never change the harness's config.**
2. Fill `~/.work-monitor/harnesses.json` (or the path in `WORK_MONITOR_HARNESSES`) with exactly this shape, merging with entries already there:
   ```
   { "<harness>": { "checkedAt": "YYYY-MM-DD", "edit": "allow|ask|deny|unknown", "shell": "allow|ask|deny|unknown", "verify": "allow|ask|deny|unknown", "mcp": "allow|ask|deny|unknown", "note": "<= 200 chars, what you saw" } }
   ```
   - `edit`: may it edit files. `shell`: may it run shell commands. `verify`: may it run exactly `npm run verify`. `mcp`: may it call the Atlassian MCP read tools.
3. Values come only from what you read. If the config does not say, write `unknown`. Never guess.
4. In a headless run `ask` is auto-rejected (observed on OpenCode 2.4.2), so `ask` means the agent cannot do it.

**Expected:** the file is valid JSON and holds one entry per harness you declared; the board shows `khai báo <date>: …` for it.
**Report to the human:**
- `shell` is `allow` → say plainly that the agent can run any command headless.
- `verify` is not `allow` → `implement` and `fix` cannot run `npm run verify`.
- The human decides whether to change their harness config. You do not change it.

**On failure** (config unreadable, command in `inspect` fails, file is not valid JSON): write `unknown` for what you could not read, report the error, and do not repair the file.

### 6. Start the board

A headless or one-shot agent (for example `opencode run` or `claude -p`) must **not** start the board in its own shell: the CLI waits for every background job of the run, so a board started that way would keep the run alive forever. An interactive agent (the human is watching the session) may start it. The port is `WORK_MONITOR_PORT` (`monitor/.env`), default `4317`.

**Check the port:**
```
curl -s -w "\nHTTP %{http_code}\n" http://localhost:4317/
```
- **It answers:** the human already started the board. Go to **Expected** below.
- **It does not answer:** if this is a headless or one-shot agent, do not run the start command and do not put it in the background. Tell the human the exact command to run in their own terminal — `npm run start:<profile>` — and stop this step there; run the check again only after the human says the board is running.
- **Interactive agent only:** start it in the background with `npm run start:<profile>`, then run the check above.

**Expected:** the check answers `HTTP 200` and the HTML has `name="wm-token"` (the new board). `http://localhost:4317/legacy` is the old board and also answers 200; it is kept for one week. When the board was started in your shell, the server prints its URL. If it printed `Build lỗi` and exited, or `/` answers 503 with `Bản mới chưa được build`, that is a failure: report it. A warning `Bản build của board cũ hơn mã nguồn` is not a failure: report it and go on.
**On failure:** report the server output. If the port is in use, report which process holds it. Do not kill it, and do not pick another port unless the human asks you to.

### 7. First real check (the human acts, you observe)

- **Hooks:** ask the human to open the harness in a worktree of a task branch (for example `feature/<KEY>-...`), send one prompt, and say whether the card moved to 🤖. If it did not, read the newest lines of the events file and report them. For OpenCode that is the file of the service's environment: `~/.work-monitor/events.jsonl` unless the service was started with `WORK_MONITOR_EVENTS`; a value exported in the shell is ignored while the service keeps running.
- **Company Jira (`agent` mode):** ask the human to click **↻ Tải lại sprint**. If the banner shows an error, read `sync.log` next to the sprint file (default `~/.work-monitor/`) and report the last 30 lines with secrets removed. If the agent was denied a tool, report the tool name. The human decides whether to add it to `TRACKER_AGENT_NATIVE_TOOLS`.

## Never run on a real machine yet: observe and report only

- Gemini and Codex hooks (event names, settings format, the `{}` stdout).
- The Codex adapter (`codex exec --sandbox workspace-write -`).
- The OpenCode adapter (`opencode run --archived`): its headless run and usage-limit text were seen on OpenCode 2.4.2 only; the `--archived` effect is not verified.
- The company Jira skill through the `agent` adapter, and which tools it needs.
- Gemini's `-m` model flag and its usage-limit text.

Background for the human: `docs/06-setup.md` (setup), `docs/07-harness-adapters.md` (harnesses), `monitor/README.md`.

## Report format

End with this report, even when everything passed:

```
## Work Monitor setup report
Profile: <home|company>   Harnesses: <...>   Jira mode: <...>

Done:
- <step> — `<command>` — <one-line result>
- Permissions declared: <harness> — <summary from the file>

Blocked:
- Step: <number and name>
  Command: `<exact command>`
  Output: <exact output, last 20 lines, secrets removed>
  Expected: <what this guide says should happen>
  Not tried: no workaround attempted
  Guess, not tried: <optional, one line>
  Need from you: <one concrete value, decision or action>

Warnings (⚠️ from doctor): <copied lines>
Not run / not verified: <steps skipped and why; unverified features you did not observe>
```
