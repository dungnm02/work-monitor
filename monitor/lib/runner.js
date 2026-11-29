// Agent Runner: run one whitelisted skill headless for one task, in that task's git worktree.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync, execFile } = require('child_process');
const { taskKeyFromBranch } = require('./board');

const KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/;

const ACTIONS = {
  analyze: { skill: 'requirement-analyzer', input: 'mode=analyze', label: 'Phân tích', docs: true },
  options: { skill: 'solution-designer', input: 'mode=options', label: 'Phương án' },
  design: { skill: 'solution-designer', input: 'mode=write', label: 'Viết design' },
  'design-check': { skill: 'design-reviewer', input: 'mode=pre-check', label: 'Soát design', review: true },
  'plan-ui': { skill: 'plan-writer', input: 'mode=write scope=ui', label: 'Plan UI' },
  'plan-full': { skill: 'plan-writer', input: 'mode=write scope=full', label: 'Plan full' },
  'plan-critique': { skill: 'plan-writer', input: 'mode=critique', label: 'Phản biện plan', review: true },
  implement: { skill: 'code-implementer', input: 'mode=implement', label: 'Code', verify: true },
  'self-review': { skill: 'code-reviewer', input: 'mode=self', label: 'Review chéo', review: true, diff: true },
  fix: { skill: 'code-implementer', input: 'mode=fix source=review-findings.md', label: 'Sửa theo review', verify: true },
  'test-checklist': { skill: 'test-assistant', input: 'mode=checklist', label: 'Checklist test' },
};

const SUGGEST = { P2: 'options', P3: 'design', P6: 'plan-full', P9: 'test-checklist', P10: 'test-checklist' };
// Steps reported by 2 skills: decide by skill + first word of mode (agents may write "write (scope ui)").
// Unknown / missing mode -> default = the earliest missing check. Real keys always contain a space.
const PLAN = { 'plan-writer critique': 'implement', default: 'plan-critique' };
const BY_SKILL = {
  P4: { 'design-reviewer pre-check': 'plan-ui', default: 'design-check' },
  P5: PLAN,
  P7: PLAN,
  P8: { 'code-reviewer self': 'fix', default: 'self-review' },
};
// Nits do not count; missing / malformed counts -> not clean (falls back to `fix`).
const cleanReview = (f) => !!f && ['blocker', 'major', 'minor'].every((k) => f[k] === 0);
function suggestAction(card) {
  if (card.column === 'todo') return 'analyze';
  // Fast lane: an all-S analysis skips the design steps (they stay in the ⋯ menu).
  if (card.step === 'P2' && card.size === 'S') return 'plan-full';
  const bySkill = BY_SKILL[card.step];
  if (!bySkill) return SUGGEST[card.step] || null;
  const mode = String(card.mode || '').trim().split(/\s+/)[0];
  if (card.step === 'P8' && card.skill === 'code-reviewer' && mode === 'self' && cleanReview(card.findings)) return 'test-checklist';
  return bySkill[`${card.skill} ${mode}`] || bySkill.default;
}

function slugify(title) {
  return String(title || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u0110\u0111]/g, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 40).replace(/-+$/, '');
}

const QUERY = 'Follow the instructions given on stdin exactly.';
const DOC_TOOLS = ['mcp__atlassian__getJiraIssue', 'mcp__atlassian__getConfluenceContent', 'mcp__atlassian__searchConfluence', 'mcp__atlassian__getAccessibleAtlassianResources', 'mcp__atlassian__listJiraIssueComments'];

// Command line per harness. Arguments are constants only — the prompt always goes through stdin.
function harnessCommand(harness, action, platform = process.platform) {
  if (harness === 'claude') {
    const args = ['-p', QUERY, '--permission-mode', 'acceptEdits'];
    const allowed = [];
    if (action.verify) allowed.push('Bash(npm run verify)');
    // Read-only Atlassian MCP tools so the analyzer can open the Jira issue and its Confluence pages headless.
    if (action.docs) allowed.push(...DOC_TOOLS);
    if (allowed.length) args.push('--allowedTools', ...allowed);
    return { cmd: 'claude', args };
  }
  if (harness === 'gemini') {
    const args = ['--approval-mode', 'auto_edit'];
    if (action.verify) args.push('--allowed-tools', 'run_shell_command(npm run verify)'); // deprecated flag, unverified
    args.push('-p', QUERY);
    // Headless Gemini refuses untrusted folders (exit 55); the worktree is the user's own repo, created by the board.
    const env = { GEMINI_CLI_TRUST_WORKSPACE: 'true' };
    // gemini is an npm .cmd shim on Windows: it needs cmd.exe; quote our constant args ourselves.
    if (platform === 'win32') {
      const line = ['gemini', ...args].map((a) => (/[\s()]/.test(a) ? `"${a}"` : a)).join(' ');
      return { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true, env };
    }
    return { cmd: 'gemini', args, env };
  }
  throw new Error(`Harness không hỗ trợ: ${harness}`);
}

// Jira site lines for doc-reading actions; an invalid JIRA_BASE_URL just drops them instead of failing the run.
function jiraLines(action, jiraBase, key) {
  if (!action.docs || !jiraBase) return '';
  try {
    const url = new URL(jiraBase);
    return `Jira site (use as cloudId): ${url.host}\nJira issue: ${url.origin}/browse/${key}`;
  } catch {
    return '';
  }
}

function buildPrompt({ skillText, skillDir, action, key, title, note, base, jiraBase }) {
  return [
    'You are running headless: no human can answer questions during this run. Record open questions in your output files instead.',
    `Task key: ${key}`,
    `Task title: ${title || '(unknown)'}`,
    `Skill input: ${key} ${action.input}`,
    jiraLines(action, jiraBase, key),
    action.diff ? `The diff to review is in .agent-work/${key}/diff.patch (against ${base}). Read it instead of running git.` : '',
    note ? `Note from the human:\n${note}` : '',
    `Files bundled with the skill are in: ${skillDir}`,
    '',
    '=== SKILL INSTRUCTIONS ===',
    skillText,
  ].filter((l) => l !== '').join('\n');
}

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// Where the agent runs for this task: an existing worktree / the main repo if it is on the task branch / a new worktree.
function ensureWorktree({ repo, base, root, key, title }) {
  if (taskKeyFromBranch(git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])) === key) return { dir: repo, created: false };
  let wtPath = null;
  for (const block of git(repo, ['worktree', 'list', '--porcelain']).split(/\n\n/)) {
    const p = /^worktree (.+)$/m.exec(block);
    const b = /^branch refs\/heads\/(.+)$/m.exec(block);
    if (p && b && taskKeyFromBranch(b[1]) === key) wtPath = p[1];
  }
  if (wtPath) return { dir: path.resolve(wtPath), created: false };
  const dir = path.join(root, key);
  const existing = git(repo, ['branch', '--list', `feature/${key}*`, '--format=%(refname:short)']).split('\n').filter(Boolean);
  const branch = existing[0] || `feature/${key}${slugify(title) ? '-' + slugify(title) : ''}`;
  fs.mkdirSync(root, { recursive: true });
  if (existing[0]) git(repo, ['worktree', 'add', dir, branch]);
  else git(repo, ['worktree', 'add', '-b', branch, dir, base]);
  return { dir, created: true, branch };
}

function readStatus(dir, key, sinceMs) {
  const file = path.join(dir, '.agent-work', key, 'status.jsonl');
  try {
    const mtime = fs.statSync(file).mtime;
    if (mtime.getTime() < sinceMs) return {};
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    return { status: JSON.parse(lines[lines.length - 1]), statusMtime: mtime.toISOString() };
  } catch {
    return {};
  }
}

// Claude Code prints e.g. "You've hit your 5-hour limit · resets 2:30am (Asia/Ho_Chi_Minh)" (apostrophe may be ' or ’).
// Gemini text is UNVERIFIED (not seen at home): loose match on 429 / quota / RESOURCE_EXHAUSTED, Gemini only —
// a Claude run whose output merely mentions "429" must still show as a plain failure.
function usageLimit(text, harness) {
  const s = String(text || '');
  const claude = /hit your [^\n]*?limit\b([^\n]*)/i.exec(s);
  if (claude) {
    const resets = /resets ([^\n]+)/i.exec(claude[1]);
    return { resets: resets ? resets[1].trim() : null };
  }
  return harness === 'gemini' && /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(s) ? { resets: null } : null;
}

function createRunner({ config, appendEvent, onChange = () => {}, commandFor = harnessCommand }) {
  const runs = new Map(); // key -> { child, action, harness, startedAt, log, canceled }
  const lastLog = new Map(); // key -> log path of the latest run

  function start({ key, title, action: actionId, note }) {
    if (!KEY_RE.test(key || '')) throw new Error(`Mã task không hợp lệ: ${key}`);
    const action = ACTIONS[actionId];
    if (!action) throw new Error(`Hành động không có trong danh sách cho phép: ${actionId}`);
    if (runs.has(key)) throw new Error(`${key} đang có agent chạy`);

    const { dir } = ensureWorktree({ repo: config.repo, base: config.base, root: config.worktreeRoot, key, title });
    const work = path.join(dir, '.agent-work', key);
    fs.mkdirSync(path.join(work, 'runs'), { recursive: true });
    if (action.diff) {
      const untracked = git(dir, ['ls-files', '--others', '--exclude-standard']);
      const diff = git(dir, ['diff', config.base]) + (untracked ? `\n\n# Untracked files (read them directly):\n${untracked}\n` : '');
      fs.writeFileSync(path.join(work, 'diff.patch'), diff);
    }

    const skillDir = path.join(config.skillsDir, action.skill);
    const prompt = buildPrompt({ skillText: fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8'), skillDir, action, key, title, note, base: config.base, jiraBase: config.jiraBase });
    const harness = action.review ? config.reviewHarness : config.harness;
    const command = commandFor(harness, action);

    const startedAt = Date.now();
    const log = path.join(work, 'runs', `${new Date(startedAt).toISOString().replace(/[:.]/g, '-')}-${actionId}.log`);
    const out = fs.createWriteStream(log);
    out.write(`$ ${command.cmd} ${command.args.join(' ')}\n# cwd: ${dir}\n\n`);
    lastLog.set(key, log);

    const base = { source: 'runner', task: key, repo: path.basename(config.repo), cwd: dir, action: actionId, harness };
    appendEvent({ ...base, event: 'run-start' });

    const child = spawn(command.cmd, command.args, { cwd: dir, env: { ...process.env, ...command.env }, windowsVerbatimArguments: !!command.verbatim, windowsHide: true });
    const run = { child, action: actionId, harness, startedAt, log, canceled: false };
    runs.set(key, run);
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    // In-memory tail: the log stream is still flushing when 'close' fires, so reading the file would race.
    // shortcut: only the last 4000 chars are scanned; a limit line followed by >4KB of output is missed — raise if seen.
    let tail = '';
    const keep = (chunk) => { tail = (tail + chunk).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.stdin.on('error', () => {}); // harness may exit before reading stdin
    child.stdin.end(prompt);

    let finished = false;
    const finish = (exitCode, error) => {
      if (finished) return;
      finished = true;
      runs.delete(key);
      out.end(error ? `\n[runner] ${error}\n` : `\n[runner] exit ${exitCode}\n`);
      const st = readStatus(dir, key, startedAt);
      // A real status line wins over a matched limit text.
      const limit = exitCode !== 0 && !run.canceled && !st.status ? usageLimit(tail, harness) || undefined : undefined;
      appendEvent({ ...base, event: 'run-end', exitCode, canceled: run.canceled, error: error || undefined, limit, ...st });
      onChange();
    };
    child.on('error', (e) => finish(-1, e.message));
    child.on('close', (code) => finish(code));
    onChange();
    return { dir, harness, log };
  }

  function cancel(key) {
    const run = runs.get(key);
    if (!run) throw new Error(`${key} không có agent đang chạy`);
    run.canceled = true;
    // cmd.exe shims spawn children: kill the whole tree on Windows.
    if (process.platform === 'win32') execFile('taskkill', ['/pid', String(run.child.pid), '/T', '/F'], () => {});
    else run.child.kill();
  }

  // Newest *.log in <dir>/.agent-work/<KEY>/runs/ — survives a board restart. Read only: never creates dirs.
  function latestLog(key, dir) {
    if (!dir || !KEY_RE.test(key || '')) return null;
    const runsDir = path.join(dir, '.agent-work', key, 'runs');
    try {
      const names = fs.readdirSync(runsDir, { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith('.log')).map((d) => d.name).sort();
      return names.length ? path.join(runsDir, names[names.length - 1]) : null;
    } catch {
      return null;
    }
  }
  const logFile = (key, dir) => lastLog.get(key) || latestLog(key, dir);

  function logTail(key, dir, bytes = 20000) {
    const file = logFile(key, dir);
    if (!file) return null;
    try {
      const buf = fs.readFileSync(file);
      return buf.subarray(Math.max(0, buf.length - bytes)).toString('utf8');
    } catch {
      return null;
    }
  }

  const running = () => [...runs].map(([key, r]) => ({ key, action: r.action, harness: r.harness, startedAt: new Date(r.startedAt).toISOString() }));
  return { start, cancel, logTail, running, isRunning: (key) => runs.has(key), hasLog: (key, dir) => !!logFile(key, dir) };
}

function runnerConfigFromEnv(env = process.env) {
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
    skillsDir: path.resolve(env.RUNNER_SKILLS_DIR || path.join(__dirname, '..', '..', '.agents', 'skills')),
    // Same var the Jira adapter uses; tells the analyzer which site to read the issue from.
    jiraBase: env.JIRA_BASE_URL || null,
  };
}

module.exports = { ACTIONS, KEY_RE, suggestAction, slugify, harnessCommand, buildPrompt, ensureWorktree, usageLimit, createRunner, runnerConfigFromEnv };
