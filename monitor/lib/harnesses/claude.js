// @ts-check
// Claude Code (`claude`) adapter. Flags verified on claude 2.1.x. Contract: docs/07-harness-adapters.md section 3.
'use strict';
const path = require('path');
const { shim, skillDirs } = require('./shared');

/** @param {any} n JSON value: anything that is not a finite number counts as 0 */
const token = (n) => (Number.isFinite(n) ? n : 0);

// Read-only Atlassian MCP tools so analyze / design / plan agents can open the Jira issue, its comments (BA answers) and Confluence pages headless.
const ATLASSIAN_READ = ['mcp__atlassian__getJiraIssue', 'mcp__atlassian__getConfluenceContent', 'mcp__atlassian__searchConfluence', 'mcp__atlassian__getAccessibleAtlassianResources', 'mcp__atlassian__listJiraIssueComments', 'mcp__atlassian__searchJiraIssuesUsingJql', 'mcp__atlassian__search'];
// Atlassian MCP write tools the sync run may call headless. executeWrite is the generic write gateway (needed for
// addOrEditJiraIssueWorklog); executeDestructive is deliberately left out.
const ATLASSIAN_WRITE = [
  'mcp__atlassian__getAccessibleAtlassianResources',
  'mcp__atlassian__discover',
  'mcp__atlassian__executeRead',
  'mcp__atlassian__executeWrite',
  'mcp__atlassian__searchJiraIssuesUsingJql',
  'mcp__atlassian__transitionJiraIssue',
  'mcp__atlassian__editJiraIssue',
];
// Claude tool names are Claude's own syntax, so the per-server lists live here (docs/11 4.3).
/** @type {Record<string, { read?: string[], write?: string[] }>} */
const MCP_TOOLS = { atlassian: { read: ATLASSIAN_READ, write: ATLASSIAN_WRITE } };
// Read-only git and listing, for every run: an agent that cannot see its own diff wastes turns working around it.
const GIT_READ = ['Bash(git status)', 'Bash(git status *)', 'Bash(git diff)', 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git show *)', 'Bash(ls)', 'Bash(ls *)'];
// Coding runs: single tests, type check, lint and format instead of only the full `npm run verify`.
const DEV_TOOLS = ['Bash(npm run *)', 'Bash(npx tsc *)', 'Bash(npx vitest *)', 'Bash(npx eslint *)', 'Bash(npx prettier *)'];
// Always denied, even when an allowed pattern is wider (deny wins; checked on claude 2.1.334).
const DENY_TOOLS = ['Bash(git push)', 'Bash(git push *)', 'Bash(git reset --hard *)', 'Bash(rm *)', 'Bash(curl *)', 'Bash(wget *)', 'Bash(npm install)', 'Bash(npm install *)', 'Bash(npm i *)', 'Bash(npm publish *)'];

// claude 2.1.332 prints "No conversation found with session ID: <id>" and exits 1. id is UUID-checked -> regex-safe.
/** @param {string} id */
const notFound = (id) => new RegExp('^No conversation found with session ID: ' + id, 'm');

/** @type {import('./shared.js').HarnessAdapter} */
module.exports = {
  name: 'claude',
  bin: 'claude',
  permissions: { scoped: true },
  capabilities: { mcp: 'by-name' },
  sessions: true,
  command(run, platform) {
    // --output-format json: one result object at the end, so the runner can read the run's token usage.
    const args = ['-p', run.query, '--permission-mode', 'acceptEdits', '--output-format', 'json'];
    // Before --allowedTools: that flag is variadic.
    if (run.model) args.push('--model', run.model);
    if (run.session) args.push(run.session.resume ? '--resume' : '--session-id', run.session.id);
    const dirs = skillDirs(run.grants);
    if (dirs.length) args.push('--add-dir', ...dirs); // before the variadic --allowedTools
    if (!run.sync) args.push('--disallowedTools', ...DENY_TOOLS); // variadic too: ended by --allowedTools
    const allowed = [];
    for (const grant of run.grants || []) {
      if (grant.kind === 'shell') {
        if (grant.command === 'verify') allowed.push('Bash(npm run verify)');
        else if (grant.command === 'git-read') allowed.push(...GIT_READ);
        else if (grant.command === 'dev') allowed.push(...DEV_TOOLS);
      } else if (grant.kind === 'mcp') {
        const tools = MCP_TOOLS[grant.server]?.[grant.access];
        // Never spawn without the grant: the runner reports this instead of running with fewer tools.
        if (!tools) return { unsupported: `claude has no tool list for MCP server ${grant.server}` };
        allowed.push(...tools);
      }
    }
    if (run.nativeTools && run.nativeTools.length) allowed.push(...run.nativeTools);
    if (allowed.length) args.push('--allowedTools', ...allowed);
    // Through cmd.exe on Windows like the other adapters: a direct spawn skips .cmd files on PATH (so e2e's fake
    // claude.cmd lost to the real claude.exe), while cmd.exe resolves PATH + PATHEXT in order.
    return shim('claude', args, platform);
  },
  sessionNotFound: (text, id) => notFound(id).test(text),
  // The log keeps the agent's text instead of the result JSON; anything that is not JSON passes through.
  logLine(line) {
    if (!line.trim()) return null;
    try {
      const ev = JSON.parse(line);
      return typeof ev.result === 'string' && ev.result ? ev.result : null;
    } catch {
      return line;
    }
  },
  // Last `result` object of --output-format json (field names from the CLI docs, not yet checked on a real run).
  usage(text) {
    const lines = String(text || '').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      let ev;
      try { ev = JSON.parse(lines[i] ?? ''); } catch { continue; }
      if (!ev || ev.type !== 'result' || !ev.usage) continue;
      return { input: token(ev.usage.input_tokens), output: token(ev.usage.output_tokens), cacheRead: token(ev.usage.cache_read_input_tokens) };
    }
    return null;
  },
  // Claude Code prints e.g. "You've hit your 5-hour limit · resets 2:30am (Asia/Ho_Chi_Minh)" (apostrophe may be ' or ’).
  usageLimit(text) {
    const m = /hit your [^\n]*?limit\b([^\n]*)/i.exec(text);
    if (!m) return null;
    const resets = /resets ([^\n]+)/i.exec(m[1] ?? '');
    return { resets: resets?.[1]?.trim() ?? null };
  },
  hook: {
    file: (env, home) => env.CLAUDE_SETTINGS || path.join(home, '.claude', 'settings.json'),
    events: { UserPromptSubmit: 'prompt', Notification: 'waiting', Stop: 'stop' },
    permission: (input) => /permission|quyền/i.test(input.message || ''),
    timeout: 10, // seconds
    stdout: '',
    legacyMarks: ['claude-hook.js'], // installs made before harness-hook.js
  },
};
