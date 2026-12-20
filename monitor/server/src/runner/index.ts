// Agent Runner: run one whitelisted skill headless for one task, in that task's git worktree.
import crypto from 'node:crypto';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { agentSettings, readAgents, settingsOf } from '../agents/agents.ts';
import { type Verify } from '../board/coverage.ts';
import { parseTour, TOUR_FILE, TOUR_STATE_FILE, type Tour } from '../board/tour.ts';
import type { AgentCliRegistry, AgentRunRequest, SpawnSpec, ToolGrant } from '../ports/agent-cli.ts';
import type { CodeHost, PullRequest, PullRequestComment } from '../ports/code-host.ts';
import { BLIND_REVIEW_FILE, COMPARE_FILE, SUBMITTED_REVIEW_FILE, SUGGESTED_COMMENTS_FILE, WRONG_FINDINGS_FILE } from '../board/review-comments.ts';
import type { DocSource } from '../ports/doc-source.ts';
import type { AgentTrackerAccess } from '../ports/issue-tracker.ts';
import type { Editor } from '../ports/editor.ts';
import type { Vcs } from '../ports/vcs.ts';
import { DECISIONS_FILE } from '../docs/decisions.ts';
import { hasImplementContext } from '../context/task-context.ts';
import { ACTIONS, KEY_RE, reviewRun, type Action } from './actions.ts';
import { failureOf } from './failure.ts';
import { historyBefore } from './history.ts';
import { buildPrompt, formatDesignPage, formatImplementTask, formatPrComments, type ImplementTask, type PeerPrompt } from './prompt.ts';
import { parseProgress, type ProgressStep } from './progress.ts';
import { readSessions, saveSession, savedSession, type Session } from './sessions.ts';
import { usageLimit } from './usage.ts';
import { VERIFY_FILE } from './tour-files.ts';
import { copyContext, copyLocalFiles, diffExcludes, ensureWorktree, prBranch, worktreeDiff, worktreeDiffAsync, worktrees } from './worktree.ts';

export { ACTIONS, KEY_RE, suggestAction, reviewTarget } from './actions.ts';
export { buildPrompt } from './prompt.ts';
export { UUID_RE } from './sessions.ts';
export { usageLimit } from './usage.ts';
export { copyLocalFiles, ensureWorktree, slugify, worktreeDiff, worktreeDiffAsync, worktrees } from './worktree.ts';

export { runnerConfigFromEnv } from '../config.ts';

export interface RunnerConfig {
  repo: string;
  base: string;
  worktreeRoot: string;
  harness: string;
  reviewHarness: string;
  skillsDir: string;
  localFiles: string[];
  extraTools: string[];
  contextRoot: string;
  diffIgnore: string[];
  agentsFile: string;
  opencodeAuto: boolean;
  silentMin: number;
  timeoutMin: number;
  verifyCmd: string;
}

// What a harness command needs from an action; a sync Jira run passes only the sync fields.
export interface CommandAction extends Partial<Action> {
  sync?: boolean;
  grants?: ToolGrant[];
  skillDirs?: string[];
  trackerAccess?: AgentTrackerAccess;
  model?: string | null;
  agent?: string | null;
  opencodeAuto?: boolean;
  extraTools?: string[];
  cwd?: string;
}

export type RunAction = Action & CommandAction;

export type HarnessCommand = SpawnSpec | { unsupported: string };

export type CommandFor = (harness: string, action: RunAction, platform: NodeJS.Platform, session: Session | null) => HarnessCommand;

// The board's per-action rules as neutral grants; an mcp read grant only when the tracker is reachable through tools.
function skillGrants(action: CommandAction): ToolGrant[] {
  const grants: ToolGrant[] = [{ kind: 'shell', command: 'git-read' }]; // every run reads git
  if (action.verify || action.review) grants.push({ kind: 'shell', command: 'verify' }); // coding runs and reviews
  if (action.verify) grants.push({ kind: 'shell', command: 'dev' });
  if (action.docs && action.trackerAccess?.via === 'tools') grants.push(...action.trackerAccess.tools);
  for (const dir of action.skillDirs || []) grants.push({ kind: 'skill-dir', path: dir });
  return grants;
}

// Turn the runner's action into the neutral request the AgentCli adapter turns into a command line.
export function harnessCommand(agents: AgentCliRegistry, harness: string, action: CommandAction, platform: NodeJS.Platform = process.platform, session: Session | null = null): HarnessCommand {
  const cli = agents.get(harness);
  const req: AgentRunRequest = {
    prompt: '', // the real prompt always goes through stdin, never command()
    model: action.sync ? null : action.model || null,
    profile: action.sync ? null : action.agent || null,
    session: action.sync ? null : session,
    grants: action.sync ? action.grants || [] : skillGrants(action),
    nativeTools: action.extraTools || [],
    cwd: { path: action.cwd || '', isRepo: !action.sync },
    purpose: action.sync ? 'tracker-sync' : 'skill',
    options: { opencodeAuto: !!action.opencodeAuto },
  };
  return cli.command(req, platform);
}

// Kill a run's process tree: cmd.exe shims spawn children, so Windows needs taskkill /T.
function killTree(child: ChildProcess | null): void {
  if (!child) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else child.kill();
}

// The 🟢 verify run of a PR review (docs/13 §5.4 C): one shell command in the review worktree, stdin closed.
const VERIFY_TIMEOUT_MS = 10 * 60000;
const VERIFY_TAIL_CHARS = 4000;

// Kills the verify command's whole tree: cmd.exe and sh spawn children, so a plain kill can leave them running.
function killVerifyTree(child: ChildProcess): void {
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else {
    try { process.kill(-(child.pid as number), 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

// Settles once, for an exit, the timeout or a spawn error: the tail is the last output, or the error message.
function runVerifyCommand(command: string, cwd: string): Promise<{ code: number | null; tail: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
    let tail = '';
    let timedOut = false;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const settle = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, tail, timedOut });
    };
    const keep = (chunk: Buffer) => { tail = (tail + chunk).slice(-VERIFY_TAIL_CHARS); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', (e) => { tail = e.message; settle(null); });
    child.on('close', (code) => settle(code));
    timer = setTimeout(() => {
      timedOut = true;
      killVerifyTree(child);
      settle(null);
    }, VERIFY_TIMEOUT_MS);
  });
}

interface RunStatus {
  status?: Record<string, unknown>;
  statusMtime?: string;
}

// Re-review of a PR (docs/13 §5.1a): the head the last successful review read, kept next to the task docs. The
// event log is not used because run-start is written even for a run that failed before reading the code.
const REVIEWED_HEAD = 'reviewed-head';
const HEAD_SHA_RE = /^[0-9a-f]{40}$/;
const reviewedHeadFile = (work: string): string => path.join(work, REVIEWED_HEAD);

// The file holds "<sha> <PR url>": a head left by another PR linked to this card never counts. `at` is when the run wrote it.
function readReviewedFile(work: string): { sha: string; url: string; at: string } | null {
  try {
    const file = reviewedHeadFile(work);
    const [sha, url] = fs.readFileSync(file, 'utf8').trim().split(/\s+/);
    return sha && url && HEAD_SHA_RE.test(sha) ? { sha, url, at: fs.statSync(file).mtime.toISOString() } : null;
  } catch {
    return null;
  }
}

function readReviewedHead(work: string, url: string): string | null {
  const reviewed = readReviewedFile(work);
  return reviewed?.url === url ? reviewed.sha : null;
}

// The last review's own findings doc: review-<target>.md, or the legacy name older task dirs still use.
function previousFindingsText(work: string, target: string): string | null {
  for (const file of [`review-${target}.md`, 'review-findings.md']) {
    try {
      return fs.readFileSync(path.join(work, file), 'utf8');
    } catch { /* try the next name */ }
  }
  return null;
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

// A peer design review's input, relative to .agent-work/<KEY>/ (docs/13 §5.2).
const DESIGN_PAGE_INPUT = 'context/design-page.md';
// A cache older than this is flagged in the run log and on the card.
const CONTEXT_STALE_HOURS = 24;

export interface CreateRunnerOptions {
  config: RunnerConfig;
  agents: AgentCliRegistry;
  vcs: Vcs;
  editor: Editor;
  // CODE_HOST=gh: a peer code review reads the PR link instead of a hand-typed branch. Absent = the none fallback.
  codeHost?: CodeHost | null;
  // The Confluence page a peer design review reads (docs/13 §5.2). Absent = no design page can be read.
  docSource?: DocSource | null;
  appendEvent: (ev: Record<string, unknown>) => void;
  onChange?: () => void;
  commandFor?: CommandFor;
  // Median duration of the action's recent successful runs; the monitor computes it from the event log.
  typicalMsFor?: (action: string) => number | null;
  // How the tracker adapter lets an agent reach it; absent = no tracker tools.
  trackerAccess?: AgentTrackerAccess;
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
  // Peer code review inputs (docs/13 §5.1), read from the card and the sprint by the caller.
  pr?: string | null;
  review?: { what?: string | null; why?: string | null } | null;
  implement?: ImplementTask | null;
  // The design review's Confluence link (docs/13 §5.2), read from the review card by the caller.
  designUrl?: string | null;
  // Description warnings from the board (docs/13 §3): the first lines of the run log.
  warnings?: string[];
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
  // progress.jsonl: the steps read so far, the first-seen time per step, and the last read.
  steps: ProgressStep[];
  seen: Map<number, string>;
  progressFile: string;
  progressAt: number;
}


export function createRunner({ config, agents, vcs, editor, codeHost = null, docSource = null, appendEvent, onChange = () => {}, commandFor, typicalMsFor = () => null, trackerAccess = { via: 'none' }, now = () => Date.now() }: CreateRunnerOptions) {
  const command = commandFor ?? harnessCommand.bind(null, agents);
  const runs = new Map<string, RunState>(); // key -> { child, action, harness, startedAt, log, canceled, timedOut, lastOutputAt }
  const lastLog = new Map<string, string>(); // key -> log path of the latest run
  const silentMs = (config.silentMin || 10) * 60000; // warn only: the board never kills a silent run
  const timeoutMin = config.timeoutMin || 60;
  // The review work dir of a PR review (docs/13 §5.1a): diff.patch, reviewed-head and the review's JSON files live here.
  const reviewWorkDir = (key: string): string => path.join(config.worktreeRoot, `review-${key}`, '.agent-work', key);
  const reviewDir = (key: string): string | null => (KEY_RE.test(key || '') ? reviewWorkDir(key) : null);

  // progress.jsonl is append-only while a run goes: read it at most every 2 s from output chunks, and on every running().
  function refreshSteps(run: RunState, force: boolean): void {
    const t = now();
    if (!force && t - run.progressAt < 2000) return;
    run.progressAt = t;
    let text: string;
    try {
      text = fs.readFileSync(run.progressFile, 'utf8');
    } catch {
      return;
    }
    run.steps = parseProgress(text, run.seen, new Date(t).toISOString());
  }

  async function start({ key, title, action: actionId, note, session, target, mode = 'self', branch, warnings = [], pr = null, review = null, implement = null, designUrl = null }: StartOptions) {
    if (!KEY_RE.test(key || '')) throw new Error(`Mã task không hợp lệ: ${key}`);
    const known = ACTIONS[actionId];
    if (!known) throw new Error(`Hành động không có trong danh sách cho phép: ${actionId}`);
    const action: Action = actionId === 'review' ? { ...known, ...reviewRun(target, mode) } : known;
    const agent = agentSettings(config.agentsFile, action.skill, action.review ? config.reviewHarness : config.harness, agents.names());
    if (!agent.enabled) throw new Error(`Agent ${action.skill} đang tắt — bật lại trong ⚙ Agents`);
    const isPeer = mode === 'peer';
    const peerCode = isPeer && !!action.diff;
    const peerDesign = isPeer && target === 'design';
    // Peer code review (docs/13 §5.1): with CODE_HOST=gh the PR link decides the commit; the typed branch stays the
    // CODE_HOST=none fallback. Every remote call happens before the run guard, so two starts cannot pass it while awaiting.
    let prInfo: PullRequest | null = null;
    let prHeadSha: string | null = null;
    let prComments: PullRequestComment[] = [];
    let prBranchName: string | null = null;
    let prPatch: string | null = null;
    // Re-review (docs/13 §5.1a): the old head when the diff can start there, plus why a full diff is needed after all.
    let reReview: string | null = null;
    let previousFindings: string | null = null;
    let fullDiffLog: string | null = null;
    let fullDiffReason: string | null = null;
    // Design review (docs/13 §5.2 step 2): the page is fetched before the run guard, like the PR calls.
    let designPage: { url: string; title: string | null; markdown: string } | null = null;
    if (peerDesign && designUrl) {
      if (!docSource || !docSource.canRead(designUrl)) throw new Error(`Không đọc được trang design: ${designUrl} (DOC_SOURCE chưa cấu hình hoặc link ngoài host)`);
      designPage = { url: designUrl, ...(await docSource.getPage(designUrl)) };
    }
    const reviewWork = reviewWorkDir(key);
    if (peerCode && codeHost?.capabilities.pullRequests && pr) {
      const pulled = await codeHost.pullRequest(pr);
      if (!pulled.headSha) throw new Error(`PR ${pulled.url} không có head sha — không xác định được bản cần review`);
      const head = pulled.headSha;
      const lastHead = readReviewedHead(reviewWork, pulled.url);
      // Same head: nothing new to review, unless the note asks for a full re-review.
      if (lastHead === head) {
        if (!/\bforce\b/i.test(note || '')) throw new Error(`PR chưa có commit mới kể từ lần review trước (${head.slice(0, 7)})`);
        fullDiffLog = 'same head: review lại toàn bộ (ghi chú force)';
        fullDiffReason = 'the head has not changed since the last review and the note asks for a full re-review';
      }
      await vcs.fetchRef(config.repo, pulled.head);
      prComments = await codeHost.pullRequestComments(pulled.number);
      prInfo = pulled;
      prHeadSha = head;
      if (!fullDiffLog && lastHead) {
        // The old head is still in this PR's history: review only the commits since it. A force-push needs the whole PR.
        if (vcs.isAncestor(config.repo, lastHead, head)) {
          reReview = lastHead;
          previousFindings = previousFindingsText(reviewWork, target || 'code');
        } else {
          fullDiffLog = 'force-push: review lại toàn bộ';
          fullDiffReason = `the last reviewed commit ${lastHead.slice(0, 7)} is not in this PR's history (force-push)`;
        }
      }
      if (!reReview) prPatch = await codeHost.pullRequestDiff(pulled.number);
    } else {
      prBranchName = isPeer && action.diff ? prBranch(branch) : null;
      prPatch = prBranchName ? await vcs.branchDiff(config.repo, config.base, prBranchName, diffExcludes(config.diffIgnore)) : null;
    }
    if (runs.has(key)) throw new Error(`${key} đang có agent chạy`);

    // A peer review reads the main repo (fallback) or its own detached PR worktree: no task branch, no local-file copy.
    const dir = prHeadSha
      ? vcs.reviewWorktree(config.repo, config.worktreeRoot, key, prHeadSha).dir
      : isPeer ? config.repo : ensureWorktree(vcs, { repo: config.repo, base: config.base, root: config.worktreeRoot, key, title }).dir;
    wtCache = null;
    // Before diff.patch, so the copied files never show up as untracked changes.
    const localWarn = isPeer ? [] : copyLocalFiles(vcs, config.repo, dir, config.localFiles || []);
    const ctx = copyContext(config.contextRoot, key, dir);
    const work = path.join(dir, '.agent-work', key);
    // A review card's cached context may carry the linked implement task tree under Related sections.
    let implementContext = false;
    if (isPeer && implement) {
      try {
        implementContext = hasImplementContext(fs.readFileSync(path.join(work, 'context', 'jira.md'), 'utf8'), implement.key);
      } catch { /* no cached context */ }
    }
    fs.mkdirSync(path.join(work, 'runs'), { recursive: true });
    // A new round starts without the last round's suggestions or submission; wrong-findings.json is kept on purpose.
    if (prHeadSha) for (const name of [SUGGESTED_COMMENTS_FILE, SUBMITTED_REVIEW_FILE, BLIND_REVIEW_FILE, COMPARE_FILE]) fs.rmSync(path.join(work, name), { force: true });
    // A fresh progress file per run: a leftover step must never look like this run's progress.
    const progressFile = path.join(work, 'progress.jsonl');
    try { fs.rmSync(progressFile, { force: true }); } catch { /* scratch file: a locked file must not block the run */ }
    // A PR review rebuilds its tour: a stale one must not sit next to the new diff (docs/13 §5.4 A).
    if (prHeadSha) for (const file of [TOUR_FILE, TOUR_STATE_FILE]) {
      try { fs.rmSync(path.join(work, file), { force: true }); } catch { /* a locked stale file must not block the run */ }
    }
    if (reReview && prHeadSha) prPatch = vcs.diffRange(dir, reReview, prHeadSha, diffExcludes(config.diffIgnore));
    if (prPatch != null) {
      fs.writeFileSync(path.join(work, 'diff.patch'), prPatch);
    } else if (action.diff) {
      const diff = vcs.diff(dir, { base: config.base, exclude: diffExcludes(config.diffIgnore) });
      const patch = diff.patch + (diff.untracked.length ? `\n\n# Untracked files (read them directly):\n${diff.untracked.join('\n')}\n` : '');
      fs.writeFileSync(path.join(work, 'diff.patch'), patch);
    }
    // Extra peer-review inputs (docs/13 §5.1 step 4): the comments already on the PR and the linked implement task.
    if (prInfo) fs.writeFileSync(path.join(work, 'pr-comments.md'), formatPrComments(prComments));
    if (implement) fs.writeFileSync(path.join(work, 'implement-task.md'), formatImplementTask(implement));
    else {
      // A stale implement context from an earlier round must not be read by this run's reviewer.
      try { fs.rmSync(path.join(work, 'implement-task.md'), { force: true }); } catch { /* a locked stale file must not block the run */ }
    }
    if (designPage) {
      fs.mkdirSync(path.dirname(path.join(work, DESIGN_PAGE_INPUT)), { recursive: true });
      fs.writeFileSync(path.join(work, DESIGN_PAGE_INPUT), formatDesignPage(designPage));
    }
    // The old findings, so the reviewer marks each Resolved / Still open (docs/13 §5.1a). A full re-review drops a
    // copy left by an earlier round, so the reviewer never marks findings this run did not ask about.
    if (previousFindings != null) fs.writeFileSync(path.join(work, 'previous-findings.md'), previousFindings);
    else fs.rmSync(path.join(work, 'previous-findings.md'), { force: true });

    // Task history repo: commit manual edits, number the run, prepare the version / delta prompt lines.
    const history = historyBefore(vcs, work, key, actionId, action, target);

    const harness = agent.harness;
    const cli = agents.get(harness);
    const skillDir = path.join(config.skillsDir, action.skill);
    const skillText = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
    const inlineSkill = !cli.capabilities.readsOutsideCwd;
    // A peer review names only the inputs this run wrote (docs/13 §5.1 step 4, §5.2 step 3).
    const implementInputs = implement ? ['implement-task.md'] : [];
    const peerInputs = peerCode
      ? ['diff.patch', ...(prInfo ? ['pr-comments.md'] : []), ...(previousFindings != null ? ['previous-findings.md'] : []), ...implementInputs]
      : peerDesign ? [...(designPage ? [DESIGN_PAGE_INPUT] : []), ...implementInputs] : null;
    const promptAction: Action = peerInputs ? { ...action, inputs: peerInputs } : action;
    const peerPrompt: PeerPrompt | null = peerInputs
      ? {
        pr: prInfo && prHeadSha ? { number: prInfo.number, url: prInfo.url, title: prInfo.title, headSha: prHeadSha } : null,
        branch: prBranchName,
        what: review?.what ?? null,
        why: review?.why ?? null,
        implementKey: implement?.key ?? null,
        implementContext,
        comments: prInfo != null,
        designPage: designPage != null,
        reReview: reReview ? { from: reReview.slice(0, 7), findings: previousFindings != null } : null,
        fullDiffReason,
        wrongFindings: fs.existsSync(path.join(work, WRONG_FINDINGS_FILE)),
      }
      : null;
    const decided = fs.existsSync(path.join(work, DECISIONS_FILE));
    const prompt = buildPrompt({ skillText, skillDir, inlineSkill, action: promptAction, key, title, note, base: prInfo?.base || config.base, trackerAccess, contextAt: ctx.fetchedAt, versions: history.versions, deltas: history.deltas, peer: peerPrompt, decided });
    // An adapter without sessionNotFound cannot tell a pruned session from a new one: keep the key + pointer on resume.
    const resumePrompt = buildPrompt({ skillText, skillDir, inlineSkill, action: promptAction, key, title, note, resume: true, resumeKey: !cli.parse.sessionNotFound, versions: history.versions, deltas: history.deltas, peer: peerPrompt, decided });
    // The skill folder sits outside the worktree: a skill-dir grant lets the agent read the files bundled with the skill.
    const runAction: RunAction = { ...action, ...(agent.model ? { model: agent.model } : {}), ...(agent.agent ? { agent: agent.agent } : {}), opencodeAuto: !!config.opencodeAuto, skillDirs: [skillDir], trackerAccess, extraTools: config.extraTools || [], cwd: dir };
    // Harnesses with sessions keep one session per (task, action); review actions always start fresh (unbiased).
    const sessionMode = cli.capabilities.sessions; // runner-id: runner-made UUID | harness-id: id read from the output | none
    const sessionful = sessionMode !== 'none' && !action.review;
    const saved = sessionful ? savedSession(readSessions(work), actionId, harness, sessionMode) : null;
    let sess: Session | null = null;
    if (sessionful && saved && session !== 'new') sess = { id: saved, resume: true };
    else if (sessionful && sessionMode !== 'harness-id') sess = { id: crypto.randomUUID(), resume: false };
    // A harness-made id is saved after the run; before spawn only a runner-made id is known.
    if (sess && sessionMode !== 'harness-id') saveSession(work, actionId, harness, sess.id);

    const startedAt = now();
    const log = path.join(work, 'runs', `${new Date(startedAt).toISOString().replace(/[:.]/g, '-')}-${actionId}.log`);
    const out = fs.createWriteStream(log);
    for (const w of warnings) out.write(`${w}\n`);
    // The fallback must be visible in the log (docs/13 §5.1 step 5).
    if (peerCode && !prInfo) out.write(`# chế độ dự phòng: ${codeHost?.capabilities.pullRequests ? 'không đọc được link PR' : 'CODE_HOST=none'}\n`);
    // Re-review scope and the reason for a full diff (docs/13 §5.1a).
    if (reReview && prHeadSha) out.write(`# re-review: diff ${reReview.slice(0, 7)}..${prHeadSha.slice(0, 7)}${previousFindings != null ? '; previous findings in previous-findings.md' : ''}\n`);
    if (fullDiffLog) out.write(`# ${fullDiffLog}\n`);
    for (const w of localWarn) out.write(`# local files: ${w}\n`);
    if (ctx.warning) out.write(`# context: ${ctx.warning}\n`);
    else if (trackerAccess?.via === 'context-files' && !ctx.fetchedAt) out.write('# context: no cached context — run continues without tracker files (refresh with ↻ Tài liệu)\n');
    else if (ctx.fetchedAt && now() - Date.parse(ctx.fetchedAt) > CONTEXT_STALE_HOURS * 3600000) out.write(`# context: cached context fetched ${ctx.fetchedAt} is older than ${CONTEXT_STALE_HOURS}h — refresh with ↻ Tài liệu if Jira changed\n`);
    for (const w of history.warnings) out.write(`# history: ${w}\n`);
    const sessLine = (s: Session | null) => (s ? `# session: ${s.id} (${s.resume ? 'resumed' : 'new'})\n` : '');
    lastLog.set(key, log);

    const base = { source: 'runner', task: key, repo: path.basename(config.repo), cwd: dir, action: actionId, harness };
    // The exact PR commit this review read (docs/13 §5.1a): later rounds compare against it.
    appendEvent({ ...base, event: 'run-start', ...(prHeadSha ? { headSha: prHeadSha } : {}) });

    const run: RunState = { child: null, action: actionId, harness, startedAt, log, canceled: false, timedOut: false, lastOutputAt: startedAt, sessionId: null, sentChars: 0, steps: [], seen: new Map(), progressFile, progressAt: 0 };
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
      if (!cli.parse.usage || !line.trim()) return;
      const u = cli.parse.usage(line);
      if (!u) return;
      usage.found = true;
      usage.input += u.input || 0;
      usage.output += u.output || 0;
      usage.cacheRead += u.cacheRead || 0;
    };
    const scanUsage = (chunk: string | Buffer) => {
      if (!cli.parse.usage) return;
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
      if (!cli.parse.logLine) return out.write(chunk);
      lineBuf += chunk;
      const lines = lineBuf.split('\n');
      lineBuf = lines.pop() ?? '';
      for (const line of lines) {
        const text = cli.parse.logLine(line);
        if (text != null && text !== '') out.write(text + '\n');
      }
    };
    const flushLog = () => {
      if (cli.parse.logLine && lineBuf) {
        const text = cli.parse.logLine(lineBuf);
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
      const cmd = command(harness, runAction, process.platform, s);
      // Never spawn without the grant: the adapter said it cannot give this run what it was asked for.
      if ('unsupported' in cmd) throw new Error(`Harness ${harness} không dùng được: ${cmd.unsupported}`);
      const stdinText = s && s.resume ? resumePrompt : prompt;
      out.write(`${note}$ ${cmd.cmd} ${cmd.args.join(' ')}\n# cwd: ${dir}\n${sessLine(s)}\n`);
      const child = spawn(cmd.cmd, cmd.args, { cwd: dir, env: cli.childEnv(cmd.env), windowsVerbatimArguments: !!cmd.verbatim, windowsHide: true });
      run.sentChars = stdinText.length; // run-end reports the prompt actually sent, not always the fresh one
      run.child = child;
      run.lastOutputAt = now();
      tail = '';
      const keep = (chunk: string | Buffer) => {
        run.lastOutputAt = now();
        tail = (tail + chunk).slice(-4000);
        refreshSteps(run, false);
        if (sessionMode === 'harness-id' && !run.sessionId && cli.parse.sessionId) {
          if (sessScan.length < 65536) sessScan += chunk;
          run.sessionId = cli.parse.sessionId(sessScan);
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
        if (s && s.resume && code !== 0 && !run.canceled && !run.timedOut && cli.parse.sessionNotFound && cli.parse.sessionNotFound(tail, s.id)) {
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
      if (sessionMode === 'harness-id' && run.sessionId) {
        try {
          saveSession(work, actionId, harness, run.sessionId);
          if (!sess) out.write(sessLine({ id: run.sessionId, resume: false }));
        } catch (e) { out.write(`# session: not saved: ${(e as Error).message}\n`); }
      }
      // A successful PR review marks its head reviewed (docs/13 §5.1a); a failed or stopped run must not.
      if (prHeadSha && exitCode === 0 && !error && !run.canceled && !run.timedOut) {
        try {
          fs.writeFileSync(reviewedHeadFile(work), `${prHeadSha} ${prInfo?.url ?? ''}\n`);
        } catch (e) {
          out.write(`# reviewed-head: ${(e as Error).message}\n`);
        }
      }
      const st = readStatus(dir, key, startedAt);
      // One version per run; a failed history commit is logged, never fatal (the run already happened).
      try {
        vcs.history.commitAll(work, `run ${history.runNo} · ${actionId}${target ? `(${target})` : ''} · ${(st.status && st.status.status) || 'no-status'}`);
      } catch (e) {
        out.write(`# history: ${(e as Error).message}\n`);
      }
      out.end(error ? `\n[runner] ${error}\n` : `\n[runner] exit ${exitCode}\n`);
      // A real status line wins over a matched limit text.
      const limit = exitCode !== 0 && !run.canceled && !run.timedOut && !st.status ? usageLimit(tail, cli) || undefined : undefined;
      refreshSteps(run, true); // the agent may have written the last step after the last chunk
      const fail = failureOf(tail, { exitCode, error, timedOut: run.timedOut, canceled: run.canceled, limit, harness, timeoutMin });
      addUsage(usageBuf); // the last line may not end with a newline
      const used = usage.found ? { input: usage.input, output: usage.output, cacheRead: usage.cacheRead } : null;
      appendEvent({
        ...base,
        event: 'run-end',
        exitCode,
        canceled: run.canceled,
        timedOut: run.timedOut,
        error: error || undefined,
        limit,
        promptChars: run.sentChars,
        ...(used ? { usage: used } : {}),
        steps: run.steps,
        ...(fail ? { failReason: fail.reason, ...(fail.hint ? { failHint: fail.hint } : {}) } : {}),
        ...st,
      });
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
    const entries = readAgents(config.agentsFile);
    return Object.entries(ACTIONS).filter(([id, a]) => {
      if (a.review) return false;
      const s = settingsOf(entries, a.skill, config.harness, agents.names());
      const mode = agents.names().includes(s.harness) ? agents.get(s.harness).capabilities.sessions : 'none';
      return s.enabled && mode !== 'none' && !!savedSession(sessions, id, s.harness, mode);
    }).map(([id]) => id);
  }

  // Task key -> worktree dir; a git error (repo moved / not a repo) hides the buttons instead of breaking the board.
  // Cached 5 s: state() runs on every change, and `git worktree list` is a process spawn. start() drops the cache.
  let wtCache: { at: number; map: Map<string, string> } | null = null;
  function worktreeMap(): Map<string, string> {
    const t = now();
    if (wtCache && t - wtCache.at < 5000) return wtCache.map;
    let map: Map<string, string>;
    try { map = worktrees(vcs, config.repo); } catch { map = new Map(); }
    wtCache = { at: t, map };
    return map;
  }
  function diff(key: string): string | null {
    const dir = KEY_RE.test(key || '') && worktreeMap().get(key);
    return dir ? worktreeDiff(vcs, dir, config.base, config.diffIgnore) : null;
  }
  async function diffAsync(key: string): Promise<string | null> {
    const dir = KEY_RE.test(key || '') && worktreeMap().get(key);
    return dir ? worktreeDiffAsync(vcs, dir, config.base, { ignore: config.diffIgnore }) : null;
  }
  // The diff.patch of the last review: the review worktree when a PR was read, else the main repo (CODE_HOST=none).
  const patchFile = (key: string) => {
    if (!KEY_RE.test(key || '')) return null;
    const review = path.join(reviewWorkDir(key), 'diff.patch');
    return fs.existsSync(review) ? review : path.join(config.repo, '.agent-work', key, 'diff.patch');
  };
  function hasPatch(key: string): boolean {
    const file = patchFile(key);
    return !!file && fs.existsSync(file);
  }
  // Suggested comments of a PR review (docs/13 §5.1b): the card shows its comment drawer when the file exists.
  function hasComments(key: string): boolean {
    const dir = reviewDir(key);
    return !!dir && fs.existsSync(path.join(dir, SUGGESTED_COMMENTS_FILE));
  }
  // The head the last successful PR review read, for the submit route to check against the PR's current head.
  function reviewedHead(key: string): { sha: string; url: string; at: string } | null {
    const dir = reviewDir(key);
    return dir ? readReviewedFile(dir) : null;
  }
  function patch(key: string): string | null {
    const file = patchFile(key);
    try { return file ? fs.readFileSync(file, 'utf8') : null; } catch { return null; }
  }
  // The folder of the last review's diff.patch: its tour.json and tour-state.json live next to it (docs/13 §5.4 A).
  const patchDir = (key: string): string | null => {
    const file = patchFile(key);
    return file ? path.dirname(file) : null;
  };
  // The PR tour and the hunks its reader raised, for the card's risk queue (docs/13 §5.4 R8). A tour that does not parse has none.
  function tourOf(key: string): { tour: Tour; raised: string[] } | null {
    const dir = patchDir(key);
    if (!dir) return null;
    let tour: Tour | null;
    try {
      tour = parseTour(fs.readFileSync(path.join(dir, TOUR_FILE), 'utf8'), patch(key));
    } catch {
      return null; // no tour.json: the card has no risk numbers
    }
    if (!tour) return null;
    return { tour, raised: raisedOf(path.join(dir, TOUR_STATE_FILE)) };
  }
  // The raised hunk ids of tour-state.json; a missing or broken file raised nothing.
  function raisedOf(file: string): string[] {
    try {
      const raised = JSON.parse(fs.readFileSync(file, 'utf8')).raised;
      return Array.isArray(raised) ? raised.filter((h: unknown): h is string => typeof h === 'string') : [];
    } catch {
      return [];
    }
  }
  function hasTour(key: string): boolean {
    const dir = patchDir(key);
    return !!dir && fs.existsSync(path.join(dir, TOUR_FILE));
  }
  // One verify run per review at a time: the route answers 409 while one runs (docs/13 §5.4 C).
  const verifying = new Set<string>();
  // The PR checkout of a review, or null when it does not exist: verify runs there.
  function reviewWorktree(key: string): string | null {
    if (!KEY_RE.test(key || '')) return null;
    const dir = path.join(config.worktreeRoot, `review-${key}`);
    return fs.existsSync(dir) ? dir : null;
  }
  // Runs verifyCmd in the review worktree and writes verify.json in the review's work dir; null without a worktree.
  async function verifyReview(key: string): Promise<Verify | null> {
    const dir = reviewWorktree(key);
    const work = reviewDir(key);
    if (!dir || !work) return null;
    verifying.add(key);
    try {
      const { code, tail, timedOut } = await runVerifyCommand(config.verifyCmd, dir);
      const verify: Verify = { ok: !timedOut && code === 0, code, command: config.verifyCmd, head: reviewedHead(key)?.sha ?? null, at: new Date().toISOString(), tail };
      fs.mkdirSync(work, { recursive: true });
      fs.writeFileSync(path.join(work, VERIFY_FILE), JSON.stringify(verify));
      return verify;
    } finally {
      verifying.delete(key);
    }
  }
  // A Done review needs no more rounds: drop its read-only worktree (docs/13 §5.1c). Best effort, logged.
  function removeReviewWorktree(key: string): void {
    if (!KEY_RE.test(key || '')) return;
    const dir = path.join(config.worktreeRoot, `review-${key}`);
    if (!fs.existsSync(dir)) return;
    try {
      vcs.removeWorktree(config.repo, dir);
      wtCache = null;
      console.log(`[runner] removed review worktree ${dir}`);
    } catch (e) {
      console.error(`[runner] could not remove review worktree ${dir}: ${(e as Error).message}`);
    }
  }
  function openEditor(key: string): { dir: string } {
    const dir = KEY_RE.test(key || '') && worktreeMap().get(key);
    if (!dir) throw new Error(`${key} chưa có worktree`);
    const { spec, env } = editor.open({ dir });
    const child = spawn(spec.cmd, spec.args, { env, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: !!spec.verbatim });
    child.on('error', (e) => console.error(`[runner] editor: ${e.message}`));
    child.unref();
    return { dir };
  }

  // silent: no stdout / stderr for silentMin minutes. Computed on each call; the board re-reads it every minute.
  const running = () => [...runs].map(([key, r]) => {
    refreshSteps(r, true);
    return {
      key,
      action: r.action,
      harness: r.harness,
      startedAt: new Date(r.startedAt).toISOString(),
      lastOutputAt: new Date(r.lastOutputAt).toISOString(),
      silent: now() - r.lastOutputAt >= silentMs,
      steps: r.steps,
      typicalMs: typicalMsFor(r.action),
    };
  });
  return {
    start,
    cancel,
    logTail,
    running,
    isRunning: (key: string) => runs.has(key),
    hasLog: (key: string, dir?: string | null) => !!logFile(key, dir),
    hasPatch,
    hasComments,
    reviewDir,
    reviewedHead,
    patch,
    hasTour,
    tourOf,
    patchDir,
    verifyReview,
    isVerifying: (key: string) => verifying.has(key),
    removeReviewWorktree,
    resumable,
    worktreeMap,
    diff,
    diffAsync,
    openEditor,
  };
}
