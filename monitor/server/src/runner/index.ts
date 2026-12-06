// Agent Runner: run one whitelisted skill headless for one task, in that task's git worktree.
import crypto from 'node:crypto';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentSettings, readAgents, settingsOf } from '../agents/agents.ts';
import { commitAll } from '../docs/doc-history.ts';
import { contextRoot } from '../context/task-context.ts';
import { HARNESSES, QUERY, getHarness } from '../../../lib/harnesses/index.js';
import { childEnv } from '../../../lib/harnesses/shared.js';
import type { AdapterRun, SpawnSpec } from '../../../lib/harnesses/shared.js';
import { ACTIONS, KEY_RE, reviewRun, type Action } from './actions.ts';
import { editorCommand, editorEnv } from './editor.ts';
import { git } from './git.ts';
import { historyBefore } from './history.ts';
import { buildPrompt } from './prompt.ts';
import { readSessions, saveSession, savedSession, type Session } from './sessions.ts';
import { usageLimit } from './usage.ts';
import { copyContext, copyLocalFiles, diffExcludes, ensureWorktree, prBranch, prDiff, worktreeDiff, worktreeDiffAsync, worktrees } from './worktree.ts';

export { ACTIONS, KEY_RE, suggestAction, reviewTarget } from './actions.ts';
export { buildPrompt } from './prompt.ts';
export { UUID_RE } from './sessions.ts';
export { gitAsync } from './git.ts';
export { editorCommand, editorEnv } from './editor.ts';
export { usageLimit } from './usage.ts';
export { copyLocalFiles, ensureWorktree, slugify, worktreeDiff, worktreeDiffAsync, worktrees } from './worktree.ts';

const RUNNER_DIR = path.dirname(fileURLToPath(import.meta.url));

export interface RunnerConfig {
  repo: string;
  base: string;
  worktreeRoot: string;
  harness: string;
  reviewHarness: string;
  skillsDir: string;
  localFiles: string[];
  extraTools: string[];
  jiraBase: string | null;
  contextRoot: string;
  editor: string;
  diffIgnore: string[];
  agentsFile: string;
  opencodeAuto: boolean;
  silentMin: number;
  timeoutMin: number;
}

// What a harness command needs from an action; a sync Jira run passes only the sync fields.
export interface CommandAction extends Partial<Action> {
  sync?: boolean;
  tools?: string[];
  dirs?: string[];
  model?: string | null;
  agent?: string | null;
  opencodeAuto?: boolean;
  extraTools?: string[];
}

export type RunAction = Action & CommandAction;

export type CommandFor = (harness: string, action: RunAction, platform: NodeJS.Platform, session: Session | null) => SpawnSpec;

// Thin wrapper: turn the runner's action into the neutral `run` that the harness adapter turns into a command line.
export function harnessCommand(harness: string, action: CommandAction, platform: NodeJS.Platform = process.platform, session: Session | null = null): SpawnSpec {
  const h = getHarness(harness);
  const run: AdapterRun = action.sync
    // Sync runs (jira/agent.ts): only the tools they are given, no session.
    ? { sync: true, query: QUERY, model: null, session: null, allow: {}, tools: action.tools || [], dirs: action.dirs || [], repo: false } // sync runs in the sprint-file folder, not a repo
    // Every run reads git; coding runs get dev tools; review runs may run verify to check the code they read.
    : { query: QUERY, model: action.model || null, agent: action.agent || null, opencodeAuto: !!action.opencodeAuto, session: h.sessions ? session : null, allow: { verify: !!action.verify || !!action.review, docs: !!action.docs, git: true, dev: !!action.verify }, tools: action.extraTools || [], dirs: action.dirs || [] };
  return h.command(run, platform);
}

// Kill a run's process tree: cmd.exe shims spawn children, so Windows needs taskkill /T.
function killTree(child: ChildProcess | null): void {
  if (!child) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else child.kill();
}

interface RunStatus {
  status?: Record<string, unknown>;
  statusMtime?: string;
}

function readStatus(dir: string, key: string, sinceMs: number): RunStatus {
  const file = path.join(dir, '.agent-work', key, 'status.jsonl');
  try {
    const mtime = fs.statSync(file).mtime;
    if (mtime.getTime() < sinceMs) return {};
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    return { status: JSON.parse(lines[lines.length - 1] ?? ''), statusMtime: mtime.toISOString() };
  } catch {
    return {};
  }
}

export interface CreateRunnerOptions {
  config: RunnerConfig;
  appendEvent: (ev: Record<string, unknown>) => void;
  onChange?: () => void;
  commandFor?: CommandFor;
  now?: () => number;
}

interface StartOptions {
  key: string;
  title?: string | null;
  action: string;
  note?: string;
  session?: string;
  target?: string | null;
  mode?: string;
  branch?: string | null;
}

interface RunState {
  child: ChildProcess | null;
  action: string;
  harness: string;
  startedAt: number;
  log: string;
  canceled: boolean;
  timedOut: boolean;
  lastOutputAt: number;
  sessionId: string | null;
  sentChars: number;
}

// Minutes from env: non-positive, NaN or empty -> the default.
const positiveOr = (v: string | undefined, dflt: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : dflt;
};

export function createRunner({ config, appendEvent, onChange = () => {}, commandFor = harnessCommand, now = () => Date.now() }: CreateRunnerOptions) {
  const runs = new Map<string, RunState>(); // key -> { child, action, harness, startedAt, log, canceled, timedOut, lastOutputAt }
  const lastLog = new Map<string, string>(); // key -> log path of the latest run
  const silentMs = (config.silentMin || 10) * 60000; // warn only: the board never kills a silent run
  const timeoutMin = config.timeoutMin || 60;

  async function start({ key, title, action: actionId, note, session, target, mode = 'self', branch }: StartOptions) {
    if (!KEY_RE.test(key || '')) throw new Error(`Mã task không hợp lệ: ${key}`);
    const known = ACTIONS[actionId];
    if (!known) throw new Error(`Hành động không có trong danh sách cho phép: ${actionId}`);
    const action: Action = actionId === 'review' ? { ...known, ...reviewRun(target, mode) } : known;
    const agent = agentSettings(config.agentsFile, action.skill, action.review ? config.reviewHarness : config.harness);
    if (!agent.enabled) throw new Error(`Agent ${action.skill} đang tắt — bật lại trong ⚙ Agents`);
    // Validated before any git call: a bad branch must not leave a worktree or a run behind.
    const isPeer = mode === 'peer';
    const prBranchName = isPeer && action.diff ? prBranch(branch) : null;
    // Fetched before the run guard below: since start() is async, a guard checked before an await could be passed twice.
    const prPatch = prBranchName ? await prDiff(config.repo, config.base, prBranchName, config.diffIgnore) : null;
    if (runs.has(key)) throw new Error(`${key} đang có agent chạy`);

    // A peer review reads the main repo: no task worktree, no local-file copy into it.
    const dir = isPeer ? config.repo : ensureWorktree({ repo: config.repo, base: config.base, root: config.worktreeRoot, key, title }).dir;
    wtCache = null;
    // Before diff.patch, so the copied files never show up as untracked changes.
    const localWarn = isPeer ? [] : copyLocalFiles(config.repo, dir, config.localFiles || []);
    const ctx = copyContext(config.contextRoot, key, dir);
    const work = path.join(dir, '.agent-work', key);
    fs.mkdirSync(path.join(work, 'runs'), { recursive: true });
    if (prPatch != null) {
      fs.writeFileSync(path.join(work, 'diff.patch'), prPatch);
    } else if (action.diff) {
      const excl = diffExcludes(config.diffIgnore);
      const untracked = git(dir, ['ls-files', '--others', '--exclude-standard', '--', ...excl]);
      const diff = git(dir, ['diff', '--merge-base', config.base, '--', ...excl]) + (untracked ? `\n\n# Untracked files (read them directly):\n${untracked}\n` : '');
      fs.writeFileSync(path.join(work, 'diff.patch'), diff);
    }

    // Task history repo: commit manual edits, number the run, prepare the version / delta prompt lines.
    const history = historyBefore(work, key, actionId, action, target);

    const harness = agent.harness;
    const adapter = HARNESSES[harness];
    const skillDir = path.join(config.skillsDir, action.skill);
    const skillText = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
    const inlineSkill = !!(adapter && adapter.inlineSkill);
    const prompt = buildPrompt({ skillText, skillDir, inlineSkill, action, key, title, note, base: config.base, jiraBase: config.jiraBase, contextAt: ctx.fetchedAt, versions: history.versions, deltas: history.deltas });
    // An adapter without sessionNotFound cannot tell a pruned session from a new one: keep the key + pointer on resume.
    const resumePrompt = buildPrompt({ skillText, skillDir, inlineSkill, action, key, title, note, resume: true, resumeKey: !(adapter && adapter.sessionNotFound), versions: history.versions, deltas: history.deltas });
    // The skill folder sits outside the worktree: --add-dir lets the agent read the files bundled with the skill.
    const runAction: RunAction = { ...action, ...(agent.model ? { model: agent.model } : {}), ...(agent.agent ? { agent: agent.agent } : {}), opencodeAuto: !!config.opencodeAuto, dirs: [skillDir], extraTools: config.extraTools || [] };
    // Harnesses with sessions keep one session per (task, action); review actions always start fresh (unbiased).
    const sessionMode = adapter && adapter.sessions; // true: runner-made UUID | 'harness': id read from the output
    const sessionful = !!sessionMode && !action.review;
    const saved = sessionful ? savedSession(readSessions(work), actionId, harness) : null;
    let sess: Session | null = null;
    if (sessionful && saved && session !== 'new') sess = { id: saved, resume: true };
    else if (sessionful && sessionMode !== 'harness') sess = { id: crypto.randomUUID(), resume: false };
    // A harness-made id is saved after the run; before spawn only a runner-made id is known.
    if (sess && sessionMode !== 'harness') saveSession(work, actionId, harness, sess.id);

    const startedAt = now();
    const log = path.join(work, 'runs', `${new Date(startedAt).toISOString().replace(/[:.]/g, '-')}-${actionId}.log`);
    const out = fs.createWriteStream(log);
    for (const w of localWarn) out.write(`# local files: ${w}\n`);
    if (ctx.warning) out.write(`# context: ${ctx.warning}\n`);
    for (const w of history.warnings) out.write(`# history: ${w}\n`);
    const sessLine = (s: Session | null) => (s ? `# session: ${s.id} (${s.resume ? 'resumed' : 'new'})\n` : '');
    lastLog.set(key, log);

    const base = { source: 'runner', task: key, repo: path.basename(config.repo), cwd: dir, action: actionId, harness };
    appendEvent({ ...base, event: 'run-start' });

    const run: RunState = { child: null, action: actionId, harness, startedAt, log, canceled: false, timedOut: false, lastOutputAt: startedAt, sessionId: null, sentChars: 0 };
    runs.set(key, run);
    // In-memory tail: the log stream is still flushing when 'close' fires, so reading the file would race.
    // shortcut: only the last 4000 chars are scanned; a limit line followed by >4KB of output is missed — raise if seen.
    let tail = '';
    // Harness-issued session id: read from the first 64 KB of output (it is on the first JSON event; observed).
    let sessScan = '';
    // `--format json` prints one JSON event per line: the log keeps the agent text (adapter.logLine), other output passes through.
    let lineBuf = '';
    // Token usage sits on JSON lines anywhere in the output: claude's final result line can be long, and OpenCode sums
    // every step event, so the 4000-char tail is not enough. Scan complete lines as they arrive.
    let usageBuf = '';
    const usage = { input: 0, output: 0, cacheRead: 0, found: false };
    const addUsage = (line: string) => {
      if (!adapter || !adapter.usage || !line.trim()) return;
      const u = adapter.usage(line);
      if (!u) return;
      usage.found = true;
      usage.input += u.input || 0;
      usage.output += u.output || 0;
      usage.cacheRead += u.cacheRead || 0;
    };
    const scanUsage = (chunk: string | Buffer) => {
      if (!adapter || !adapter.usage) return;
      usageBuf += chunk;
      const lines = usageBuf.split('\n');
      usageBuf = lines.pop() ?? '';
      for (const line of lines) addUsage(line);
    };
    const resetUsage = () => {
      usageBuf = '';
      usage.found = false;
      usage.input = 0;
      usage.output = 0;
      usage.cacheRead = 0;
    };
    const writeLog = (chunk: string | Buffer) => {
      if (!adapter || !adapter.logLine) return out.write(chunk);
      lineBuf += chunk;
      const lines = lineBuf.split('\n');
      lineBuf = lines.pop() ?? '';
      for (const line of lines) {
        const text = adapter.logLine(line);
        if (text != null && text !== '') out.write(text + '\n');
      }
    };
    const flushLog = () => {
      if (adapter && adapter.logLine && lineBuf) {
        const text = adapter.logLine(lineBuf);
        if (text != null && text !== '') out.write(text + '\n');
      }
      lineBuf = '';
    };
    // One guard for both launches: a sync throw (commandFor / spawn) must clear `runs` and log run-end,
    // and on the fallback path it would otherwise escape a 'close' handler and crash the board.
    const launch = (s: Session | null, note = '') => {
      try { spawnOnce(s, note); } catch (e) { finish(-1, (e as Error).message); }
    };
    const spawnOnce = (s: Session | null, note: string) => {
      resetUsage();
      const cmd = commandFor(harness, runAction, process.platform, s);
      const stdinText = s && s.resume ? resumePrompt : prompt;
      out.write(`${note}$ ${cmd.cmd} ${cmd.args.join(' ')}\n# cwd: ${dir}\n${sessLine(s)}\n`);
      const child = spawn(cmd.cmd, cmd.args, { cwd: dir, env: childEnv(cmd.env), windowsVerbatimArguments: !!cmd.verbatim, windowsHide: true });
      run.sentChars = stdinText.length; // run-end reports the prompt actually sent, not always the fresh one
      run.child = child;
      run.lastOutputAt = now();
      tail = '';
      const keep = (chunk: string | Buffer) => {
        run.lastOutputAt = now();
        tail = (tail + chunk).slice(-4000);
        if (sessionMode === 'harness' && !run.sessionId && adapter?.sessionId) {
          if (sessScan.length < 65536) sessScan += chunk;
          run.sessionId = adapter.sessionId(sessScan);
        }
      };
      // Usage is scanned from stdout only: a stderr line without a newline would concatenate onto the next JSON line.
      child.stdout.on('data', (chunk) => { keep(chunk); scanUsage(chunk); writeLog(chunk); });
      child.stderr.on('data', (chunk) => { keep(chunk); out.write(chunk); });
      child.stdin.on('error', () => {}); // harness may exit before reading stdin
      child.stdin.end(stdinText);
      child.on('error', (e) => finish(-1, e.message));
      child.on('close', (code) => {
        // Synchronous up to the re-spawn: cancel() cannot slip in between (an await here would break that).
        if (s && s.resume && code !== 0 && !run.canceled && !run.timedOut && adapter && adapter.sessionNotFound && adapter.sessionNotFound(tail, s.id)) {
          const next: Session = { id: crypto.randomUUID(), resume: false };
          try { saveSession(work, actionId, harness, next.id); } catch (e) { return finish(code, `resume failed, could not save new session: ${(e as Error).message}`); } // a throw here would crash the board
          return launch(next, `\n[runner] resume failed: session ${s.id} not found → new session ${next.id}\n`); // at most one retry: a new session cannot hit "not found"
        }
        finish(code);
      });
    };

    let finished = false;
    const finish = (exitCode: number | null, error?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      runs.delete(key);
      flushLog();
      // A harness-made id is saved after the run (the first run has no session flag, so nothing was written before spawn).
      if (sessionMode === 'harness' && run.sessionId) {
        try {
          saveSession(work, actionId, harness, run.sessionId);
          if (!sess) out.write(sessLine({ id: run.sessionId, resume: false }));
        } catch (e) { out.write(`# session: not saved: ${(e as Error).message}\n`); }
      }
      const st = readStatus(dir, key, startedAt);
      // One version per run; a failed history commit is logged, never fatal (the run already happened).
      try {
        commitAll(work, `run ${history.runNo} · ${actionId}${target ? `(${target})` : ''} · ${(st.status && st.status.status) || 'no-status'}`);
      } catch (e) {
        out.write(`# history: ${(e as Error).message}\n`);
      }
      out.end(error ? `\n[runner] ${error}\n` : `\n[runner] exit ${exitCode}\n`);
      // A real status line wins over a matched limit text.
      const limit = exitCode !== 0 && !run.canceled && !run.timedOut && !st.status ? usageLimit(tail, harness) || undefined : undefined;
      addUsage(usageBuf); // the last line may not end with a newline
      const used = usage.found ? { input: usage.input, output: usage.output, cacheRead: usage.cacheRead } : null;
      appendEvent({ ...base, event: 'run-end', exitCode, canceled: run.canceled, timedOut: run.timedOut, error: error || undefined, limit, promptChars: run.sentChars, ...(used ? { usage: used } : {}), ...st });
      onChange();
    };
    // Hard timeout: kill the whole run after timeoutMin. Cleared in finish(), so a finished run never fires it.
    const timer = setTimeout(() => {
      if (finished) return;
      run.timedOut = true;
      out.write(`# board: quá ${timeoutMin} phút, đã dừng\n`);
      killTree(run.child);
    }, timeoutMin * 60000);
    timer.unref();
    launch(sess);
    onChange();
    return { dir, harness, log, session: sess && { id: sess.id, resumed: sess.resume } };
  }

  function cancel(key: string): void {
    const run = runs.get(key);
    if (!run) throw new Error(`${key} không có agent đang chạy`);
    run.canceled = true;
    killTree(run.child);
  }

  // Newest *.log in <dir>/.agent-work/<KEY>/runs/ — survives a board restart. Read only: never creates dirs.
  function latestLog(key: string, dir: string | null | undefined): string | null {
    if (!dir || !KEY_RE.test(key || '')) return null;
    const runsDir = path.join(dir, '.agent-work', key, 'runs');
    try {
      const names = fs.readdirSync(runsDir, { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith('.log')).map((d) => d.name).sort();
      return names.length ? path.join(runsDir, names[names.length - 1] ?? '') : null;
    } catch {
      return null;
    }
  }
  const logFile = (key: string, dir: string | null | undefined) => lastLog.get(key) || latestLog(key, dir);

  function logTail(key: string, dir?: string | null, bytes = 20000): string | null {
    const file = logFile(key, dir);
    if (!file) return null;
    try {
      const buf = fs.readFileSync(file);
      return buf.subarray(Math.max(0, buf.length - bytes)).toString('utf8');
    } catch {
      return null;
    }
  }

  // Action ids with a saved session for this task — survives a board restart. Read only: never creates dirs.
  function resumable(key: string, dir?: string | null): string[] {
    if (!dir || !KEY_RE.test(key || '')) return [];
    const sessions = readSessions(path.join(dir, '.agent-work', key));
    const agents = readAgents(config.agentsFile);
    return Object.entries(ACTIONS).filter(([id, a]) => {
      if (a.review) return false;
      const s = settingsOf(agents, a.skill, config.harness);
      return s.enabled && !!HARNESSES[s.harness]?.sessions && !!savedSession(sessions, id, s.harness);
    }).map(([id]) => id);
  }

  // Task key -> worktree dir; a git error (repo moved / not a repo) hides the buttons instead of breaking the board.
  // Cached 5 s: state() runs on every change, and `git worktree list` is a process spawn. start() drops the cache.
  let wtCache: { at: number; map: Map<string, string> } | null = null;
  function worktreeMap(): Map<string, string> {
    const t = now();
    if (wtCache && t - wtCache.at < 5000) return wtCache.map;
    let map: Map<string, string>;
    try { map = worktrees(config.repo); } catch { map = new Map(); }
    wtCache = { at: t, map };
    return map;
  }
  function diff(key: string): string | null {
    const dir = KEY_RE.test(key || '') && worktreeMap().get(key);
    return dir ? worktreeDiff(dir, config.base, config.diffIgnore) : null;
  }
  async function diffAsync(key: string): Promise<string | null> {
    const dir = KEY_RE.test(key || '') && worktreeMap().get(key);
    return dir ? worktreeDiffAsync(dir, config.base, { ignore: config.diffIgnore }) : null;
  }
  // The diff.patch the last run left in the main repo (peer review has no worktree). Read only; the caller cuts it.
  const patchFile = (key: string) => (KEY_RE.test(key || '') ? path.join(config.repo, '.agent-work', key, 'diff.patch') : null);
  function hasPatch(key: string): boolean {
    const file = patchFile(key);
    return !!file && fs.existsSync(file);
  }
  function patch(key: string): string | null {
    const file = patchFile(key);
    try { return file ? fs.readFileSync(file, 'utf8') : null; } catch { return null; }
  }
  function openEditor(key: string): { dir: string } {
    const dir = KEY_RE.test(key || '') && worktreeMap().get(key);
    if (!dir) throw new Error(`${key} chưa có worktree`);
    const cmd = editorCommand(config.editor, dir);
    const child = spawn(cmd.cmd, cmd.args, { env: editorEnv(), detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: !!cmd.verbatim });
    child.on('error', (e) => console.error(`[runner] editor: ${e.message}`));
    child.unref();
    return { dir };
  }

  // silent: no stdout / stderr for silentMin minutes. Computed on each call; the board re-reads it every minute.
  const running = () => [...runs].map(([key, r]) => ({
    key,
    action: r.action,
    harness: r.harness,
    startedAt: new Date(r.startedAt).toISOString(),
    lastOutputAt: new Date(r.lastOutputAt).toISOString(),
    silent: now() - r.lastOutputAt >= silentMs,
  }));
  return {
    start,
    cancel,
    logTail,
    running,
    isRunning: (key: string) => runs.has(key),
    hasLog: (key: string, dir?: string | null) => !!logFile(key, dir),
    hasPatch,
    patch,
    resumable,
    worktreeMap,
    diff,
    diffAsync,
    openEditor,
  };
}

export function runnerConfigFromEnv(env: NodeJS.ProcessEnv = process.env): RunnerConfig | null {
  if (!env.RUNNER_REPO) return null;
  const repo = path.resolve(env.RUNNER_REPO);
  return {
    repo,
    base: env.RUNNER_BASE_BRANCH || 'main',
    worktreeRoot: path.resolve(env.RUNNER_WORKTREE_ROOT || path.join(path.dirname(repo), path.basename(repo) + '-worktrees')),
    // Claude Code by default (home); the company laptop sets RUNNER_HARNESS=gemini.
    harness: env.RUNNER_HARNESS || 'claude',
    // Same harness, fresh headless session, unless a second harness is configured for cross-review.
    reviewHarness: env.RUNNER_REVIEW_HARNESS || env.RUNNER_HARNESS || 'claude',
    // Repo root is four levels up from runner/ (src, server, monitor, root).
    skillsDir: path.resolve(env.RUNNER_SKILLS_DIR || path.join(RUNNER_DIR, '..', '..', '..', '..', '.agents', 'skills')),
    // Untracked / gitignored rule and skill files of RUNNER_REPO, copied into each task worktree before every run.
    localFiles: (env.RUNNER_LOCAL_FILES || '').split(/\s+/).filter(Boolean),
    // Comma-separated: tool patterns contain spaces, e.g. "Bash(npm test *),WebFetch".
    extraTools: (env.RUNNER_EXTRA_TOOLS || '').split(',').map((t) => t.trim()).filter(Boolean),
    // Same var the Jira adapter uses; tells the analyzer which site to read the issue from.
    jiraBase: env.JIRA_BASE_URL || null,
    // Task context cache: copied into each task worktree before a run (WORK_MONITOR_CONTEXT_DIR overrides, for tests).
    contextRoot: contextRoot(env),
    editor: env.RUNNER_EDITOR || 'code',
    // Comma-separated git pathspec globs hidden from every diff; .agent-work is always hidden (diffExcludes).
    diffIgnore: (env.DIFF_IGNORE || '').split(',').map((p) => p.trim()).filter((p) => p && !p.startsWith(':')),
    // Per-agent harness / model / enabled, set from the board's ⚙ Agents dialog.
    agentsFile: path.resolve(env.RUNNER_AGENTS_FILE || path.join(os.homedir(), '.work-monitor', 'agents.json')),
    // OpenCode only: --auto approves everything its config does not explicitly deny.
    opencodeAuto: env.RUNNER_OPENCODE_AUTO === '1',
    // Silent for this many minutes -> the board warns (never kills). Hard timeout -> the run is killed.
    silentMin: positiveOr(env.RUNNER_SILENT_MIN, 10),
    timeoutMin: positiveOr(env.RUNNER_TIMEOUT_MIN, 60),
  };
}
