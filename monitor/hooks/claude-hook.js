#!/usr/bin/env node
// Claude Code hook (UserPromptSubmit / Stop / Notification) -> one line in the Work Monitor event log.
// Must be fast and must never break Claude Code: every failure is swallowed and the exit code is always 0.
'use strict';
const fs = require('fs');
const path = require('path');
const { taskKeyFromBranch } = require('../lib/board');
const { appendEvent } = require('../lib/events');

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

function handle(input) {
  const event = input.hook_event_name;
  if (!['UserPromptSubmit', 'Stop', 'Notification'].includes(event)) return;
  const git = gitInfo(input.cwd || process.cwd());
  const task = git && taskKeyFromBranch(git.branch);
  if (!task) return; // not on a task branch: nothing to show on the board
  const ev = { source: 'claude-hook', event, task, repo: path.basename(git.root), root: git.root, cwd: input.cwd, session: input.session_id };
  if (event === 'Notification') ev.message = input.message;
  if (event === 'Stop') Object.assign(ev, skillStatus(git.root, task));
  appendEvent(ev);
}

let data = '';
const done = () => {
  try { handle(JSON.parse(data || '{}')); } catch { /* never block Claude Code */ }
  process.exit(0);
};
process.stdin.on('data', (c) => { data += c; });
process.stdin.on('end', done);
process.stdin.on('error', done);
setTimeout(done, 3000); // stdin never closed: give up quietly
