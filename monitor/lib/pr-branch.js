// PR branch suggestions for a code review card: which branches on origin name the task the card reviews.
// Plain Node, no dependencies.
'use strict';
const { execFile } = require('child_process');

const MAX_BRANCHES = 10;

// "Review Implement — ABC-095 Dark mode" -> "ABC-095": the reviewed task, never the review card's own key.
function implementKey(title, ownKey) {
  return (String(title || '').match(/[A-Z][A-Z0-9]+-\d+/g) || []).find((k) => k !== ownKey) || null;
}

// Branch names (without refs/heads/) on origin that contain `key` case-insensitively, sorted, max 10.
// Never throws: a git error comes back as a readable string, and the caller still lets the human type a branch.
function branchCandidates(repo, key, { timeoutMs = 15000 } = {}) {
  if (typeof key !== 'string' || key === '') return Promise.resolve({ branches: [], error: null });
  return new Promise((resolve) => {
    execFile('git', ['ls-remote', '--heads', 'origin'], { cwd: repo, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err && err.killed) return resolve({ branches: [], error: `git ls-remote quá ${Math.round(timeoutMs / 1000)} s — dừng` });
      if (err) return resolve({ branches: [], error: `git ls-remote lỗi: ${String(err.stderr || err.message).trim()}` });
      const needle = key.toLowerCase();
      const branches = String(stdout || '')
        .split('\n')
        .map((line) => /^[0-9a-f]+\trefs\/heads\/(.+)$/.exec(line.trim()))
        .filter(Boolean)
        .map((m) => m[1])
        .filter((b) => b.toLowerCase().includes(needle))
        .sort()
        .slice(0, MAX_BRANCHES);
      return resolve({ branches, error: null });
    });
  });
}

module.exports = { implementKey, branchCandidates };
