// @ts-check
// Codex CLI (`codex`) adapter. ALL UNVERIFIED: codex is not installed on the home machine, nothing here has run for real.
// Contract: docs/07-harness-adapters.md section 3.
'use strict';
const path = require('path');
const { shim } = require('./shared');

/** @type {import('./shared.js').HarnessAdapter} */
module.exports = {
  name: 'codex',
  bin: 'codex',
  permissions: { scoped: false, inspect: 'read $CODEX_HOME/config.toml (default ~/.codex/config.toml): sandbox_mode, approval_policy; the runner passes --sandbox workspace-write' },
  capabilities: { mcp: 'own-config' },
  // grants and nativeTools are not mapped and the workspace-write sandbox decides reads: it may deny SKILL.md outside the
  // worktree (unverified), so the prompt carries the skill text itself (spec 2.2: skill always delivered).
  inlineSkill: true,
  // No sessions: codex makes its own session ids, not wired up yet.
  command(run, platform) {
    const args = ['exec', '--sandbox', 'workspace-write'];
    if (run.model) args.push('-m', run.model); // unverified
    if (run.repo === false) args.push('--skip-git-repo-check'); // documented: codex exec refuses to run outside a git repo otherwise
    // grants / nativeTools: not mapped — the workspace-write sandbox and codex's own config decide (unverified).
    args.push('-'); // '-' = read the whole prompt from stdin (documented, not run yet); run.query is not needed
    return shim('codex', args, platform);
  },
  usageLimit: (text) => (/usage limit|\b429\b/i.test(text) ? { resets: null } : null), // UNVERIFIED text
  // Hooks: docs-based, not run yet (chưa kiểm chứng trên máy thật). User-level hooks must be reviewed and trusted with /hooks inside codex before they run.
  hook: {
    file: (env, home) => path.join(env.CODEX_HOME || path.join(home, '.codex'), 'hooks.json'),
    events: { UserPromptSubmit: 'prompt', PermissionRequest: 'waiting', Stop: 'stop' },
    permission: (input) => input.hook_event_name === 'PermissionRequest',
    timeout: 10, // seconds
    stdout: '{}', // Codex's Stop hook expects JSON on stdout
  },
};
