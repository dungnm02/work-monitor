// Agent Runner: run one whitelisted skill headless for one task, in that task's git worktree.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync, execFile } = require('child_process');
const { taskKeyFromBranch } = require('../server/src/board/board.ts');
const { agentSettings, readAgents, settingsOf } = require('../server/src/agents/agents.ts');
const { QUERY, HARNESSES, getHarness } = require('./harnesses');
const { childEnv } = require('./harnesses/shared');
const { contextRoot, readIndex } = require('../server/src/context/task-context.ts');
const { ensureRepo, commitAll, diff: docDiff, findCommit, headOf } = require('../server/src/docs/doc-history.ts');

const KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Harness-issued session ids (OpenCode ses…): opaque to the runner, but never shell characters.
const HARNESS_SESSION_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{5,127}$/;

const ACTIONS = {
  analyze: { skill: 'requirement-analyzer', input: 'mode=analyze', label: 'Phân tích', docs: true, inputs: ['context/'], fallback: 'the Jira / Confluence tools (MCP)' },
  options: { skill: 'solution-designer', input: 'mode=options', label: 'Phương án', docs: true, inputs: ['analysis.md'], fallback: 'context/' },
  design: { skill: 'solution-designer', input: 'mode=write', label: 'Design', docs: true, inputs: ['analysis.md'], fallback: 'context/' },
  plan: { skill: 'plan-writer', input: 'mode=write', label: 'Plan', docs: true, inputs: ['design.md', 'analysis.md'], fallback: 'context/' },
  implement: { skill: 'code-implementer', input: 'mode=implement', label: 'Code', verify: true, inputs: ['PLAN.md'], fallback: 'design.md' },
  'test-checklist': { skill: 'test-assistant', input: 'mode=checklist', label: 'Checklist test' },
  // Input and diff depend on what is reviewed: see reviewRun().
  review: { skill: 'reviewer', label: 'Review', review: true, docs: true },
};

const REVIEW_TARGETS = ['design', 'plan', 'code'];
// Primary inputs and fallback per review target (docs/09-context-and-versioning.md §2.3).
const REVIEW_INPUTS = {
  design: { inputs: ['design.md', 'analysis.md'], fallback: 'context/ (only to check the original AC)' },
  plan: { inputs: ['PLAN.md', 'design.md'] },
  code: { inputs: ['diff.patch', 'PLAN.md'] },
};
// The review input names its mode and target; the diff is read only for code (design and plan are documents).
function reviewRun(target, mode) {
  if (!REVIEW_TARGETS.includes(target)) throw new Error(`Đối tượng review không hợp lệ: ${target}`);
  return { input: `mode=${mode} target=${target}`, diff: target === 'code', ...REVIEW_INPUTS[target] };
}

// Nits do not count; missing / malformed counts -> not clean.
const cleanReview = (f) => !!f && ['blocker', 'major', 'minor'].every((k) => f[k] === 0);
// Design and plan: only Blocker/Major block; Minor/Nit go on.
const noBlockers = (f) => !!f && f.blocker === 0 && f.major === 0;
// Reviewer verdict per target: the next step when clean, else the action that fixes the findings.
const AFTER_REVIEW = {
  design: { clean: noBlockers, next: 'plan', fix: 'design' },
  plan: { clean: noBlockers, next: 'implement', fix: 'plan' },
  code: { clean: cleanReview, next: 'test-checklist', fix: 'implement' },
};
function suggestAction(card) {
  // A review card only reviews; R1 and R3 are the reviewer's verdict steps, where the human decides.
  if (card.type === 'review') return card.skill === 'reviewer' && ['R1', 'R3'].includes(card.step) ? null : 'review';
  if (card.column === 'todo') return 'analyze';
  // Fast lane: an all-S analysis goes straight to the plan.
  if (card.step === 'P2') return card.size === 'S' ? 'plan' : 'options';
  if (card.step === 'P3') return 'design';
  if (card.step === 'P9' || card.step === 'P10') return 'test-checklist';
  if (!['P4', 'P7', 'P8'].includes(card.step)) return null;
  // A writer skill just finished its output: review it.
  if (card.skill !== 'reviewer') return 'review';
  const rule = AFTER_REVIEW[card.target];
  if (!rule) return null;
  return rule.clean(card.findings) ? rule.next : rule.fix;
}

const WRITER_TARGET = { 'solution-designer': 'design', 'plan-writer': 'plan', 'code-implementer': 'code' };
// What a Review run reviews: the reviewer's own target, else the skill that wrote the output, else the phase.
function reviewTarget(card) {
  if (card.skill === 'reviewer' && REVIEW_TARGETS.includes(card.target)) return card.target;
  if (WRITER_TARGET[card.skill]) return WRITER_TARGET[card.skill];
  return card.phase === 'design' ? 'design' : 'code';
}

function slugify(title) {
  return String(title || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u0110\u0111]/g, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 40).replace(/-+$/, '');
}

// Thin wrapper: turn the runner's action into the neutral `run` that the harness adapter turns into a command line.
function harnessCommand(harness, action, platform = process.platform, session = null) {
  const h = getHarness(harness);
  const run = action.sync
    // Sync runs (jira/agent.ts): only the tools they are given, no session.
    ? { sync: true, query: QUERY, model: null, session: null, allow: {}, tools: action.tools || [], dirs: action.dirs || [], repo: false } // sync runs in the sprint-file folder, not a repo
    // Every run reads git; coding runs get dev tools; review runs may run verify to check the code they read.
    : { query: QUERY, model: action.model || null, agent: action.agent || null, opencodeAuto: !!action.opencodeAuto, session: h.sessions ? session : null, allow: { verify: !!action.verify || !!action.review, docs: !!action.docs, git: true, dev: !!action.verify }, tools: action.extraTools || [], dirs: action.dirs || [] };
  return h.command(run, platform);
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

const HEADLESS = 'You are running headless: no human can answer questions during this run. Record open questions in your output files instead.';

// A resumed session already holds the skill text: send only the new input. An adapter without
// sessionNotFound (OpenCode silently creates a missing session) also gets the task key and the
// one-line skill pointer again, so the resumed run still knows its task; never the skill text.
// `versions` (`file@sha`) and `deltas` (re-review / changed-input lines) come from the task history repo.
function buildPrompt({ skillText, skillDir, inlineSkill, action, key, title, note, base, jiraBase, contextAt, resume, resumeKey, versions = [], deltas = [] }) {
  // A resumed writer must refresh its based-on line too, so the versions go on both prompts.
  const current = versions.length ? [
    `Current versions: ${versions.join(', ')}`,
    `Write <!-- based-on: ${versions.join(', ')} --> as the first line of every doc you write.`,
  ] : [];
  if (resume) {
    return [
      HEADLESS,
      resumeKey ? `Task key: ${key}` : '',
      ...current,
      note ? `Note from the human:\n${note}` : '',
      ...deltas,
      resumeKey ? `Follow the skill instructions in ${path.join(skillDir, 'SKILL.md')}. Read it first.` : '',
    ].filter((l) => l !== '').join('\n');
  }
  const primary = action.inputs && action.inputs.length ? [
    `Primary inputs: ${action.inputs.join(', ')} (in .agent-work/${key}/).`,
    action.fallback
      ? `Fallback: ${action.fallback}; open it only when a primary input is missing or does not answer something.`
      : 'No fallback: the primary inputs are enough.',
  ] : [];
  return [
    HEADLESS,
    `Task key: ${key}`,
    `Task title: ${title || '(unknown)'}`,
    `Skill input: ${key} ${action.input}`,
    ...primary,
    ...current,
    jiraLines(action, jiraBase, key),
    contextAt ? `Jira description, comments, sub-task descriptions/comments and linked Confluence pages (fetched ${contextAt}) are in .agent-work/${key}/context/. Read them instead of calling Jira/Confluence tools; call the tools only for something missing there.` : '',
    action.diff ? `The diff to review is in .agent-work/${key}/diff.patch (against ${base}). Read it instead of running git.` : '',
    note ? `Note from the human:\n${note}` : '',
    ...deltas,
    // inlineSkill: the adapter cannot read outside the worktree, so the prompt carries the skill text itself.
    inlineSkill
      ? `Files bundled with the skill are in: ${skillDir}\n\n=== SKILL INSTRUCTIONS ===\n${skillText}`
      : `Follow the skill instructions in ${path.join(skillDir, 'SKILL.md')}. Read it first.`,
  ].filter((l) => l !== '').join('\n');
}

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
// Async git for request paths: a hung git rejects after timeoutMs (readable message) instead of blocking the server.
function gitAsync(cwd, args, { timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err && err.killed) return reject(new Error(`git ${args[0]} quá ${Math.round(timeoutMs / 1000)} s — dừng`));
      if (err) return reject(new Error(`git ${args[0]} lỗi: ${String(err.stderr || err.message).trim()}`));
      resolve(stdout.trim());
    });
    child.stdin.end();
  });
}

// A PR branch typed by the human reaches git as an argument: only plain ref names pass (no leading "-", no "..").
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,200}$/;
const FETCH_TIMEOUT_MS = 60000; // shortcut: fixed 60 s; the fetch runs in start() and blocks the board, make it config if a slow remote needs more
function prBranch(branch) {
  if (typeof branch !== 'string' || !BRANCH_RE.test(branch) || branch.startsWith('-') || branch.includes('..')) {
    throw new Error(`Nhánh PR không hợp lệ: ${branch ?? ''} (chỉ chữ, số và . _ / -, không bắt đầu bằng -, không chứa ..)`);
  }
  return branch;
}
// Peer code review reads the PR as pushed to origin, not the local checkout: fetch it, then diff it against base.
// Two fetches must not interleave: the second would overwrite FETCH_HEAD before the first reads it.
let prChain = Promise.resolve();
function prDiff(repo, base, branch, ignore) {
  const job = prChain.then(async () => {
    try {
      await gitAsync(repo, ['fetch', 'origin', branch], { timeoutMs: FETCH_TIMEOUT_MS });
    } catch (e) {
      throw new Error(`Không fetch được nhánh ${branch} từ origin: ${e.message}`);
    }
    return gitAsync(repo, ['diff', `${base}...FETCH_HEAD`, '--', ...diffExcludes(ignore)]);
  });
  // Keep the chain alive past a failure but drop the diff text: a fulfilled job would hold it until the next fetch.
  prChain = job.then(() => {}, () => {});
  return job;
}

// Task key -> worktree dir, for every worktree on a task branch (the main repo included). Read only.
function worktrees(repo) {
  const out = new Map();
  for (const block of git(repo, ['worktree', 'list', '--porcelain']).split(/\n\n/)) {
    const p = /^worktree (.+)$/m.exec(block);
    const b = /^branch refs\/heads\/(.+)$/m.exec(block);
    const key = p && b && taskKeyFromBranch(b[1]);
    if (key) out.set(key, path.resolve(p[1]));
  }
  return out;
}

// Where the agent runs for this task: an existing worktree / the main repo if it is on the task branch / a new worktree.
function ensureWorktree({ repo, base, root, key, title }) {
  if (taskKeyFromBranch(git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])) === key) return { dir: repo, created: false };
  const wtPath = worktrees(repo).get(key);
  if (wtPath) return { dir: wtPath, created: false };
  const dir = path.join(root, key);
  // `feature/ABC-1*` also matches ABC-12: keep only this task's own branches.
  const existing = git(repo, ['branch', '--list', `feature/${key}*`, '--format=%(refname:short)']).split('\n').filter((b) => b === `feature/${key}` || b.startsWith(`feature/${key}-`));
  const branch = existing[0] || `feature/${key}${slugify(title) ? '-' + slugify(title) : ''}`;
  fs.mkdirSync(root, { recursive: true });
  if (existing[0]) git(repo, ['worktree', 'add', dir, branch]);
  else git(repo, ['worktree', 'add', '-b', branch, dir, base]);
  return { dir, created: true, branch };
}

// Paths hidden from every diff: the runner's own bookkeeping plus DIFF_IGNORE, as git pathspec excludes.
function diffExcludes(ignore) {
  return ['.agent-work', ...(ignore || [])].map((p) => `:(exclude,glob)${p}`);
}

const UNTRACKED_MAX = 200000;
// One untracked file as an all-added diff entry (shared by the sync and async diff: same text).
function untrackedPart(f, buf) {
  // Real git headers (hunk / "Binary files") so diff2html on the board parses untracked files like tracked ones.
  const lines = buf.toString('utf8').replace(/\r?\n$/, '').split('\n');
  const body = buf.length > UNTRACKED_MAX || buf.includes(0)
    ? `Binary files /dev/null and b/${f} differ (binary or large file, not shown)`
    : `--- /dev/null\n+++ b/${f}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => '+' + l).join('\n')}`;
  return `diff --git a/${f} b/${f}\nnew file mode 100644 (untracked)\n${body}`;
}
// Worktree changes since it branched off `base` (merge-base, so later commits on base do not show as reverts),
// with a --stat summary first and untracked text files shown as all-added. Read only.
// `ignore` (config.diffIgnore) adds globs hidden from the diff; .agent-work is always hidden.
function worktreeDiff(dir, base, ignore) {
  const excl = diffExcludes(ignore);
  const parts = [git(dir, ['diff', '--merge-base', base, '--stat', '--', ...excl]), git(dir, ['diff', '--merge-base', base, '--', ...excl])];
  for (const f of git(dir, ['ls-files', '--others', '--exclude-standard', '--', ...excl]).split('\n').filter(Boolean)) {
    let buf;
    try { buf = fs.readFileSync(path.join(dir, f)); } catch { continue; }
    parts.push(untrackedPart(f, buf));
  }
  return parts.filter(Boolean).join('\n\n');
}

// Same output as worktreeDiff; the git calls run in parallel and nothing blocks the event loop.
async function worktreeDiffAsync(dir, base, opts) {
  const g = (args) => gitAsync(dir, args, opts);
  const excl = diffExcludes(opts && opts.ignore);
  const [stat, diff, untracked] = await Promise.all([
    g(['diff', '--merge-base', base, '--stat', '--', ...excl]),
    g(['diff', '--merge-base', base, '--', ...excl]),
    g(['ls-files', '--others', '--exclude-standard', '--', ...excl]),
  ]);
  const files = untracked.split('\n').filter(Boolean);
  const bufs = await Promise.all(files.map((f) => fs.promises.readFile(path.join(dir, f)).catch(() => null)));
  const parts = [stat, diff];
  files.forEach((f, i) => { if (bufs[i]) parts.push(untrackedPart(f, bufs[i])); });
  return parts.filter(Boolean).join('\n\n');
}

// Local (untracked / gitignored) rule and skill files of the main repo, copied fresh into a task worktree before each run.
// Tracked files are never overwritten; each copy goes into info/exclude so it cannot be committed by accident.
// Never throws: every problem comes back as a warning string (written to the run log).
function copyLocalFiles(repo, dir, list) {
  if (path.resolve(dir) === path.resolve(repo)) return [];
  const warnings = [];
  for (const rel of list) {
    try {
      const posix = rel.replace(/\\/g, '/');
      const segs = posix.split('/');
      if (path.isAbsolute(rel) || segs.includes('..') || segs[0] === '.git') {
        warnings.push(`${rel}: must be a path inside the repo, not .git; skipped`);
        continue;
      }
      if (git(repo, ['ls-files', '--', posix])) {
        warnings.push(`${rel}: tracked in git, not copied (commit it on the base branch instead)`);
        continue;
      }
      const src = path.join(repo, rel);
      if (!fs.existsSync(src)) { warnings.push(`${rel}: not found in ${repo}`); continue; }
      const dest = path.join(dir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.cpSync(src, dest, { recursive: true, force: true, dereference: true });
      if (!isIgnored(dir, posix)) addExclude(dir, `/${posix}`);
    } catch (e) {
      warnings.push(`${rel}: ${e.message}`);
    }
  }
  return warnings;
}

// check-ignore exits 0 when ignored, 1 when not (and on error: treated as not ignored).
function isIgnored(dir, posix) {
  try {
    execFileSync('git', ['check-ignore', '-q', '--', posix], { cwd: dir, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// info/exclude is shared by all worktrees of the repo, so it lives in the common git dir.
function addExclude(dir, line) {
  const file = path.resolve(dir, git(dir, ['rev-parse', '--git-path', 'info/exclude']));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (cur.split(/\r?\n/).includes(line)) return;
  fs.appendFileSync(file, (cur && !cur.endsWith('\n') ? '\n' : '') + line + '\n');
}

// Cached task context (server/src/context/task-context.ts) -> <worktree>/.agent-work/<KEY>/context/, replaced on every run.
// Returns { fetchedAt } when the copy is there; { fetchedAt: null, warning } when copying failed. Never throws.
function copyContext(root, key, dir) {
  const index = root ? readIndex(root, key) : null;
  if (!index) return { fetchedAt: null };
  const dest = path.join(dir, '.agent-work', key, 'context');
  try {
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(path.join(root, key), dest, { recursive: true });
    return { fetchedAt: index.fetchedAt };
  } catch (e) {
    return { fetchedAt: null, warning: e.message };
  }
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

// Doc each action writes; its first-line `<!-- based-on: file@sha, … -->` names the inputs it was built from.
const OUTPUT_DOC = {
  analyze: 'analysis.md', options: 'design-options.md', design: 'design.md', plan: 'PLAN.md',
  implement: 'implement-report.md', 'test-checklist': 'test-checklist.md',
};
const BASED_ON_RE = /^<!--\s*based-on:\s*(.*?)\s*-->$/;

// First-line based-on pairs of a task doc. An unreadable or malformed line means "not based on anything".
function basedOnPairs(work, file) {
  let text;
  try {
    text = fs.readFileSync(path.join(work, file), 'utf8');
  } catch {
    return [];
  }
  const m = BASED_ON_RE.exec(text.split(/\r?\n/, 1)[0]);
  if (!m) return [];
  return m[1].split(',').map((part) => {
    const at = part.lastIndexOf('@');
    return at > 0 ? { file: part.slice(0, at).trim(), sha: part.slice(at + 1).trim() } : null;
  }).filter((p) => p && p.file && p.sha);
}

// Writes changes/<input>.diff from a commit to HEAD; ignored by the history repo, so never committed.
function writeChangeDiff(work, input, from, head, warnings) {
  try {
    const patch = docDiff(work, input, from, head);
    if (!patch.trim()) return false;
    const file = path.join(work, 'changes', `${input}.diff`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, patch);
    return true;
  } catch (e) {
    warnings.push(`${input}: ${e.message}`);
    return false;
  }
}

// True when the repo has a HEAD; a repo with no commits yet is not an error (git rev-parse -q exits 1).
function hasCommits(work) {
  try {
    git(work, ['rev-parse', '--verify', '-q', 'HEAD']);
    return true;
  } catch (e) {
    if (e.status === 1) return false;
    throw e;
  }
}

// Task history before a run (docs/09-context-and-versioning.md §2.5–2.7): commit manual edits, number
// the run from the `run ` commits, and prepare the version / delta lines for the prompt. Never throws:
// a broken history repo or a failed git call comes back as a warning for the run log.
function historyBefore(work, key, actionId, action, target) {
  const warnings = [];
  // changes/ holds this run's deltas only: an older diff left behind would read as a change since the last review.
  try {
    fs.rmSync(path.join(work, 'changes'), { recursive: true, force: true });
  } catch (e) {
    warnings.push(`changes: ${e.message}`);
  }
  let runNo = 1;
  let head = null;
  try {
    const made = ensureRepo(work);
    if (made && made.recreated) warnings.push('history repo was broken and has been recreated');
  } catch (e) {
    warnings.push(`repo: ${e.message}`);
  }
  // Without its own .git the plain git calls below would walk up and read the FE repo's log and HEAD.
  if (!fs.existsSync(path.join(work, '.git'))) return { runNo, versions: [], deltas: [], warnings };
  try {
    commitAll(work, 'manual edits');
  } catch (e) {
    warnings.push(`manual edits: ${e.message}`);
  }
  try {
    if (hasCommits(work)) {
      runNo = git(work, ['log', '--format=%s']).split('\n').filter((s) => s.startsWith('run ')).length + 1;
      head = git(work, ['rev-parse', 'HEAD']);
    }
  } catch (e) {
    warnings.push(`history: ${e.message}`);
  }

  const versions = [];
  for (const file of action.inputs || []) {
    try {
      const sha = headOf(work, file);
      if (sha) versions.push(`${file}@${sha}`);
    } catch (e) {
      warnings.push(`${file}: ${e.message}`);
    }
  }

  const deltas = [];
  if (!head) return { runNo, versions, deltas, warnings };
  // A previous review of the same target: diff its doc inputs from that review commit to now.
  if (actionId === 'review') {
    let prev = null;
    try {
      prev = findCommit(work, `review(${target})`);
    } catch (e) {
      warnings.push(`previous review: ${e.message}`);
    }
    if (prev) {
      // diff.patch is never committed, so there is no version to diff: a code re-review reads the full patch.
      for (const file of (action.inputs || []).filter((f) => f !== 'diff.patch')) {
        if (prev !== head) writeChangeDiff(work, file, prev, head, warnings);
      }
      const oldFindings = `.agent-work/${key}/review-${target}.md`;
      deltas.push(target === 'code'
        ? `This is a re-review. The old findings are in ${oldFindings}. diff.patch is not versioned: re-read the whole current .agent-work/${key}/diff.patch and check each old finding first. changes/ holds only the changed PLAN.md, if any.`
        : `This is a re-review. The old findings are in ${oldFindings}; the changes since that review are in .agent-work/${key}/changes/. Check each old finding first, then review the changes.`);
    }
  } else {
    // Re-running a writer step whose doc was built from older input versions: diff each stale input.
    const doc = OUTPUT_DOC[actionId];
    for (const { file, sha } of doc ? basedOnPairs(work, doc) : []) {
      if (!(action.inputs || []).includes(file)) continue;
      try {
        const current = headOf(work, file);
        if (!current || current.startsWith(sha) || !writeChangeDiff(work, file, sha, head, warnings)) continue;
        deltas.push(`${file} has changed since this doc was built on it; the diff is in .agent-work/${key}/changes/${file}.diff. Read it before updating the doc.`);
      } catch (e) {
        warnings.push(`${file}: ${e.message}`);
      }
    }
  }
  return { runNo, versions, deltas, warnings };
}

// RUNNER_EDITOR comes from .env only, never from a request. The folder is one argument, no shell on POSIX.
// shortcut: words split on spaces (no quoted args); add a parser if an editor path contains spaces
function editorCommand(editor, dir, platform = process.platform) {
  const words = String(editor || 'code').trim().split(/\s+/);
  if (platform === 'win32') {
    // Editors are often .cmd shims (code.cmd) that need cmd.exe; refuse characters cmd.exe would expand inside quotes.
    if (/["%]/.test(dir)) throw new Error(`Đường dẫn worktree không mở được bằng cmd.exe: ${dir}`);
    const line = [...words, dir].map((a) => (/[\s()&^|<>]/.test(a) ? `"${a}"` : a)).join(' ');
    return { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  return { cmd: words[0], args: [...words.slice(1), dir] };
}

// VS Code hands the caller's env to the new window: git/editor vars from the shell that started the board
// (GIT_DIR, GIT_ASKPASS, VSCODE_GIT_IPC_HANDLE, ...) break its Git extension, so the editor gets the env File Explorer would give it.
const editorEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(GIT_|VSCODE_|ELECTRON_)/i.test(k)));

// Each adapter matches its own limit text, so a run whose output merely mentions "429" is only a limit for the harness that says so.
function usageLimit(text, harness = 'claude') {
  const h = HARNESSES[harness];
  return h && h.usageLimit ? h.usageLimit(String(text || '')) : null;
}

// <work>/sessions.json: { [actionId]: { harness, id, at } } — one headless session per (task, action).
function readSessions(work) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(work, 'sessions.json'), 'utf8'));
    return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
  } catch {
    return {};
  }
}
function savedSession(sessions, actionId, harness) {
  const e = sessions[actionId];
  if (!e || e.harness !== harness) return null;
  // Harness-issued ids are opaque; runner-created ids are UUIDs.
  const h = HARNESSES[harness];
  return h && h.sessions === 'harness' ? (typeof e.id === 'string' && HARNESS_SESSION_RE.test(e.id) ? e.id : null) : (UUID_RE.test(e.id) ? e.id : null);
}
// shortcut: read-modify-write without a lock; runs.has(key) allows one run per task, so no concurrent writers.
function saveSession(work, actionId, harness, id) {
  const file = path.join(work, 'sessions.json');
  const sessions = readSessions(work);
  sessions[actionId] = { harness, id, at: new Date().toISOString() };
  // tmp + rename: the board reads this file on every refresh and must never see half a write.
  fs.writeFileSync(file + '.tmp', JSON.stringify(sessions, null, 2));
  fs.renameSync(file + '.tmp', file);
}
// Kill a run's process tree: cmd.exe shims spawn children, so Windows needs taskkill /T.
function killTree(child) {
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else child.kill();
}

function createRunner({ config, appendEvent, onChange = () => {}, commandFor = harnessCommand, now = () => Date.now() }) {
  const runs = new Map(); // key -> { child, action, harness, startedAt, log, canceled, timedOut, lastOutputAt }
  const lastLog = new Map(); // key -> log path of the latest run
  const silentMs = (config.silentMin || 10) * 60000; // warn only: the board never kills a silent run
  const timeoutMin = config.timeoutMin || 60;

  async function start({ key, title, action: actionId, note, session, target, mode = 'self', branch }) {
    if (!KEY_RE.test(key || '')) throw new Error(`Mã task không hợp lệ: ${key}`);
    const known = ACTIONS[actionId];
    if (!known) throw new Error(`Hành động không có trong danh sách cho phép: ${actionId}`);
    const action = actionId === 'review' ? { ...known, ...reviewRun(target, mode) } : known;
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
    const runAction = { ...action, ...(agent.model ? { model: agent.model } : {}), ...(agent.agent ? { agent: agent.agent } : {}), opencodeAuto: !!config.opencodeAuto, dirs: [skillDir], extraTools: config.extraTools || [] };
    // Harnesses with sessions keep one session per (task, action); review actions always start fresh (unbiased).
    const sessionMode = adapter && adapter.sessions; // true: runner-made UUID | 'harness': id read from the output
    const sessionful = !!sessionMode && !action.review;
    const saved = sessionful ? savedSession(readSessions(work), actionId, harness) : null;
    let sess = null;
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
    const sessLine = (s) => (s ? `# session: ${s.id} (${s.resume ? 'resumed' : 'new'})\n` : '');
    lastLog.set(key, log);

    const base = { source: 'runner', task: key, repo: path.basename(config.repo), cwd: dir, action: actionId, harness };
    appendEvent({ ...base, event: 'run-start' });

    const run = { child: null, action: actionId, harness, startedAt, log, canceled: false, timedOut: false, lastOutputAt: startedAt, sessionId: null, sentChars: 0 };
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
    const addUsage = (line) => {
      if (!adapter || !adapter.usage || !line.trim()) return;
      const u = adapter.usage(line);
      if (!u) return;
      usage.found = true;
      usage.input += u.input || 0;
      usage.output += u.output || 0;
      usage.cacheRead += u.cacheRead || 0;
    };
    const scanUsage = (chunk) => {
      if (!adapter || !adapter.usage) return;
      usageBuf += chunk;
      const lines = usageBuf.split('\n');
      usageBuf = lines.pop();
      for (const line of lines) addUsage(line);
    };
    const resetUsage = () => {
      usageBuf = '';
      usage.found = false;
      usage.input = 0;
      usage.output = 0;
      usage.cacheRead = 0;
    };
    const writeLog = (chunk) => {
      if (!adapter || !adapter.logLine) return out.write(chunk);
      lineBuf += chunk;
      const lines = lineBuf.split('\n');
      lineBuf = lines.pop();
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
    const launch = (s, note = '') => {
      try { spawnOnce(s, note); } catch (e) { finish(-1, e.message); }
    };
    const spawnOnce = (s, note) => {
      resetUsage();
      const cmd = commandFor(harness, runAction, process.platform, s);
      const stdinText = s && s.resume ? resumePrompt : prompt;
      out.write(`${note}$ ${cmd.cmd} ${cmd.args.join(' ')}\n# cwd: ${dir}\n${sessLine(s)}\n`);
      const child = spawn(cmd.cmd, cmd.args, { cwd: dir, env: childEnv(cmd.env), windowsVerbatimArguments: !!cmd.verbatim, windowsHide: true });
      run.sentChars = stdinText.length; // run-end reports the prompt actually sent, not always the fresh one
      run.child = child;
      run.lastOutputAt = now();
      tail = '';
      const keep = (chunk) => {
        run.lastOutputAt = now();
        tail = (tail + chunk).slice(-4000);
        if (sessionMode === 'harness' && !run.sessionId && adapter.sessionId) {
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
          const next = { id: crypto.randomUUID(), resume: false };
          try { saveSession(work, actionId, harness, next.id); } catch (e) { return finish(code, `resume failed, could not save new session: ${e.message}`); } // a throw here would crash the board
          return launch(next, `\n[runner] resume failed: session ${s.id} not found → new session ${next.id}\n`); // at most one retry: a new session cannot hit "not found"
        }
        finish(code);
      });
    };

    let finished = false;
    const finish = (exitCode, error) => {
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
        } catch (e) { out.write(`# session: not saved: ${e.message}\n`); }
      }
      const st = readStatus(dir, key, startedAt);
      // One version per run; a failed history commit is logged, never fatal (the run already happened).
      try {
        commitAll(work, `run ${history.runNo} · ${actionId}${target ? `(${target})` : ''} · ${(st.status && st.status.status) || 'no-status'}`);
      } catch (e) {
        out.write(`# history: ${e.message}\n`);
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

  function cancel(key) {
    const run = runs.get(key);
    if (!run) throw new Error(`${key} không có agent đang chạy`);
    run.canceled = true;
    killTree(run.child);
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

  // Action ids with a saved session for this task — survives a board restart. Read only: never creates dirs.
  function resumable(key, dir) {
    if (!dir || !KEY_RE.test(key || '')) return [];
    const sessions = readSessions(path.join(dir, '.agent-work', key));
    const agents = readAgents(config.agentsFile);
    return Object.keys(ACTIONS).filter((id) => {
      const a = ACTIONS[id];
      if (a.review) return false;
      const s = settingsOf(agents, a.skill, config.harness);
      return s.enabled && !!(HARNESSES[s.harness] && HARNESSES[s.harness].sessions) && !!savedSession(sessions, id, s.harness);
    });
  }

  // Task key -> worktree dir; a git error (repo moved / not a repo) hides the buttons instead of breaking the board.
  // Cached 5 s: state() runs on every change, and `git worktree list` is a process spawn. start() drops the cache.
  let wtCache = null;
  function worktreeMap() {
    const t = now();
    if (wtCache && t - wtCache.at < 5000) return wtCache.map;
    let map;
    try { map = worktrees(config.repo); } catch { map = new Map(); }
    wtCache = { at: t, map };
    return map;
  }
  function diff(key) {
    const dir = KEY_RE.test(key || '') && worktreeMap().get(key);
    return dir ? worktreeDiff(dir, config.base, config.diffIgnore) : null;
  }
  async function diffAsync(key) {
    const dir = KEY_RE.test(key || '') && worktreeMap().get(key);
    return dir ? worktreeDiffAsync(dir, config.base, { ignore: config.diffIgnore }) : null;
  }
  // The diff.patch the last run left in the main repo (peer review has no worktree). Read only; the caller cuts it.
  const patchFile = (key) => (KEY_RE.test(key || '') ? path.join(config.repo, '.agent-work', key, 'diff.patch') : null);
  function hasPatch(key) {
    const file = patchFile(key);
    return !!file && fs.existsSync(file);
  }
  function patch(key) {
    const file = patchFile(key);
    try { return file ? fs.readFileSync(file, 'utf8') : null; } catch { return null; }
  }
  function openEditor(key) {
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
  return { start, cancel, logTail, running, isRunning: (key) => runs.has(key), hasLog: (key, dir) => !!logFile(key, dir), hasPatch, patch, resumable, worktreeMap, diff, diffAsync, openEditor };
}

// Minutes from env: non-positive, NaN or empty -> the default.
const positiveOr = (v, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : dflt;
};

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

module.exports = { ACTIONS, KEY_RE, UUID_RE, suggestAction, reviewTarget, slugify, harnessCommand, buildPrompt, ensureWorktree, worktrees, worktreeDiff, worktreeDiffAsync, gitAsync, copyLocalFiles, editorCommand, editorEnv, usageLimit, createRunner, runnerConfigFromEnv };
