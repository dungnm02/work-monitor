// @ts-check
// OpenCode (`opencode`) adapter. Facts marked "observed" were seen on OpenCode 2.4.2/2.4.3 on the home machine; the rest is unverified.
// Contract: docs/07-harness-adapters.md section 3.
'use strict';
const { shim } = require('./shared');

// `--format json` prints one JSON event per line; the session id sits on every line (observed on 2.4.3).
const SESSION_ID = /"sessionID"\s*:\s*"(ses_[A-Za-z0-9]+)"/;

/** @type {import('./shared.js').HarnessAdapter} */
module.exports = {
  name: 'opencode',
  bin: 'opencode',
  // The harness issues the session id (ses…): the runner reads it from the output after the run and resumes with -s.
  // Observed on 2.4.3: `-s <ses id>` continues that session; the flag also claims to create a missing one (unverified).
  // Permissions: observed, per-run config (OPENCODE_CONFIG_CONTENT) did not override the global rules and OPENCODE_CONFIG hung, so the board cannot scope them.
  permissions: { scoped: false, inspect: 'run `opencode debug config` (read-only): the permissions rules for edit, shell and MCP tools' },
  capabilities: { mcp: 'own-config' },
  sessions: 'harness',
  // No inlineSkill: observed on 2.4.5 that opencode reads <skillDir>/SKILL.md outside the worktree, so the prompt keeps the pointer.
  sessionId: (output) => {
    const m = SESSION_ID.exec(output || '');
    return m?.[1] ?? null;
  },
  command(run, platform) {
    // --archived: keeps scripted runs out of the session list (observed in --help 2.4.2, effect not verified).
    const args = ['run', '--archived', '--format', 'json'];
    if (run.opencodeAuto) args.push('--auto'); // approves everything not explicitly denied: the user's deny list still wins
    if (run.agent) args.push('--agent', run.agent); // harness-side agent name, checked by agents.js
    if (run.model) args.push('-m', run.model); // provider/model#variant (observed)
    // The runner only resumes harness-issued ids (sessions: 'harness'); the chars are checked before they reach argv.
    if (run.session && run.session.resume) args.push('-s', run.session.id);
    // grants / nativeTools: not mapped. OpenCode has no per-run permission flag; its own config decides.
    args.push(run.query); // the real prompt goes on stdin (observed: stdin is read together with this constant message)
    return shim('opencode', args, platform); // on Windows opencode is an npm .cmd shim
  },
  // The log keeps the agent's text instead of raw JSON events; anything that is not JSON passes through.
  logLine(line) {
    if (!line.trim()) return null;
    try {
      const ev = JSON.parse(line);
      if (ev.part && ev.part.type === 'text' && typeof ev.part.text === 'string') return ev.part.text;
      return ev.type === 'error' ? line : null;
    } catch {
      return line;
    }
  },
  // Sums every step's tokens; output includes reasoning, so it compares with Claude's output count.
  // The shape is OpenCode's step-finish part (input excludes cache), not yet checked on a real run.
  usage(text) {
    /** @param {any} n JSON value: anything that is not a finite number counts as 0 */
    const token = (n) => (Number.isFinite(n) ? n : 0);
    let found = false;
    const sum = { input: 0, output: 0, cacheRead: 0 };
    for (const line of String(text || '').split('\n')) {
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      const t = ev && ev.part && ev.part.tokens;
      if (!t) continue;
      found = true;
      sum.input += token(t.input);
      sum.output += token(t.output) + token(t.reasoning);
      sum.cacheRead += token(t.cache && t.cache.read);
    }
    return found ? sum : null;
  },
  // Observed on 2.4.2: "Error: Free usage limit reached. Connect a provider ...", exit 1. No reset time is printed.
  usageLimit: (text) => (/Free usage limit reached|usage limit/i.test(text) ? { resets: null } : null),
  // No hook: OpenCode has no command hooks, only JS plugins (event names not in the docs yet).
};
