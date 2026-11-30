// Harness-neutral hook events -> one line in the Work Monitor event log. A harness hook only maps its own event names
// onto 'prompt' / 'waiting' / 'stop' and calls recordHookEvent(); everything else lives here.
'use strict';
const fs = require('fs');
const path = require('path');
const { taskKeyFromBranch } = require('./board');
const { appendEvent } = require('./events');

const EVENTS = ['prompt', 'waiting', 'stop'];

// Walk up from cwd to the git root; supports worktrees where .git is a file ("gitdir: ...").
function gitInfo(cwd) {
  let dir = path.resolve(cwd);
  for (;;) {
    const dotGit = path.join(dir, '.git');
    let stat = null;
    try { stat = fs.statSync(dotGit); } catch { /* keep walking */ }
    if (stat) {
      let gitDir = dotGit;
      if (stat.isFile()) {
        const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
        if (!m) return null;
        gitDir = path.resolve(dir, m[1].trim());
      }
      const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
      const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
      return { root: dir, branch: ref ? ref[1] : null };
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// Last line of .agent-work/<KEY>/status.jsonl, plus the file's mtime so the board can drop stale lines.
function skillStatus(root, key) {
  const file = path.join(root, '.agent-work', key, 'status.jsonl');
  try {
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    return { status: JSON.parse(lines[lines.length - 1]), statusMtime: fs.statSync(file).mtime.toISOString() };
  } catch {
    return {};
  }
}

// Ignores unknown events and cwds that are not on a task branch: nothing to show on the board.
function recordHookEvent({ source, event, cwd, session, message, permission }) {
  if (!EVENTS.includes(event)) return;
  const git = gitInfo(cwd || process.cwd());
  const task = git && taskKeyFromBranch(git.branch);
  if (!task) return;
  const ev = { source, event, task, repo: path.basename(git.root), root: git.root, cwd, session };
  if (event === 'waiting') { ev.message = message; ev.permission = !!permission; }
  if (event === 'stop') Object.assign(ev, skillStatus(git.root, task));
  appendEvent(ev);
}

module.exports = { recordHookEvent, gitInfo, skillStatus };
