// Script Jira adapter: the client writes three commands (sprint, worklog, transition) and this adapter runs them.
// Contract: docs/08-jira-scripts.md. Design: docs/superpowers/specs/2026-12-01-jira-script-adapter-design.md
'use strict';
const { spawn } = require('child_process');
const { normaliseIssues } = require('./agent-jira');

const DEFAULT_TIMEOUT_MS = 60000;
const MAX_ERROR_CHARS = 300;

// Runs one command through the OS shell with a single JSON object on stdin. Resolves with stdout on exit 0.
// Settles once: spawn 'error' and 'close' can both fire, and the timeout can race the child's exit.
function run(cmd, varName, input, timeoutMs) {
  if (!cmd) return Promise.reject(new Error(`Chưa cấu hình ${varName}`));
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, { shell: true, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    // Always consume both streams so a chatty script cannot block on a full pipe.
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    // A script may exit before reading stdin: EPIPE must not crash the server.
    child.stdin.on('error', () => {});
    child.on('error', (e) => settle(reject, e));
    child.on('close', (code) => {
      if (code === 0) return settle(resolve, stdout);
      const lines = stderr.split('\n').map((s) => s.trim()).filter(Boolean);
      const msg = lines.length ? lines[lines.length - 1].slice(0, MAX_ERROR_CHARS) : `Script lỗi (exit ${code})`;
      settle(reject, new Error(msg));
    });
    timer = setTimeout(() => {
      child.kill();
      // Drop the pipes: a grandchild may still hold them open, and we must not wait for it.
      child.stdout.destroy();
      child.stderr.destroy();
      settle(reject, new Error(`Script quá ${timeoutMs / 1000} giây, đã dừng`));
    }, timeoutMs);
    child.stdin.end(JSON.stringify(input));
  });
}

function scriptAdapter({ sprint, worklog, transition, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return {
    name: 'script',
    async getSprint() {
      const out = await run(sprint, 'JIRA_SCRIPT_SPRINT', {}, timeoutMs);
      let data = null;
      try { data = JSON.parse(out); } catch { /* not JSON: handled below */ }
      if (!data || !Array.isArray(data.issues)) throw new Error('Script sprint trả về sai định dạng');
      return { sprint: data.sprint || null, issues: normaliseIssues(data.issues) };
    },
    async logWork(key, { minutes, started, comment, remainingMinutes }) {
      await run(worklog, 'JIRA_SCRIPT_WORKLOG', {
        key,
        minutes,
        started,
        comment: comment || '',
        remainingMinutes: remainingMinutes ?? null,
      }, timeoutMs);
    },
    async transition(key, to) {
      await run(transition, 'JIRA_SCRIPT_TRANSITION', { key, to }, timeoutMs);
    },
  };
}

module.exports = { scriptAdapter };
