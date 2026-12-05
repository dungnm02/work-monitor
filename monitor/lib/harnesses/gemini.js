// @ts-check
// Gemini CLI (`gemini`) adapter. Most flags are UNVERIFIED (not seen at home). Contract: docs/07-harness-adapters.md section 3.
'use strict';
const path = require('path');
const { shim } = require('./shared');

/** @type {import('./shared.js').HarnessAdapter} */
module.exports = {
  name: 'gemini',
  bin: 'gemini',
  permissions: { scoped: true }, // --approval-mode auto_edit + allowed-tools; unverified
  // No sessions: Gemini resume flags are not implemented (unverified).
  command(run, platform) {
    const args = ['--approval-mode', 'auto_edit'];
    if (run.model) args.push('-m', run.model); // unverified
    if (run.allow && run.allow.verify) args.push('--allowed-tools', 'run_shell_command(npm run verify)'); // deprecated flag, unverified
    if (run.tools && run.tools.length) args.push('--allowed-tools', ...run.tools); // unverified, like the flag above
    // allow.docs: not mapped — Gemini's MCP tool names are unverified, so doc agents get no Jira tools headless.
    if (run.dirs && run.dirs.length) args.push('--include-directories', run.dirs.join(',')); // unverified headless
    args.push('-p', run.query);
    // Headless Gemini refuses untrusted folders (exit 55); the worktree is the user's own repo, created by the board.
    return shim('gemini', args, platform, { GEMINI_CLI_TRUST_WORKSPACE: 'true' });
  },
  // UNVERIFIED text: loose match on 429 / quota / RESOURCE_EXHAUSTED.
  usageLimit: (text) => (/\b429\b|RESOURCE_EXHAUSTED|quota/i.test(text) ? { resets: null } : null),
  // Hooks: docs-based, not run yet (chưa kiểm chứng trên máy thật).
  hook: {
    file: (env, home) => env.GEMINI_SETTINGS || path.join(home, '.gemini', 'settings.json'), // GEMINI_SETTINGS: our own override, like CLAUDE_SETTINGS
    events: { BeforeAgent: 'prompt', Notification: 'waiting', AfterAgent: 'stop' },
    permission: (input) => input.notification_type === 'ToolPermission',
    timeout: 10000, // milliseconds
    stdout: '{}', // Gemini parses stdout of exit 0 as JSON; plain text fails
    extra: { name: 'work-monitor' },
  },
};
