// OpenCode (`opencode`) adapter. Facts marked "observed" were seen on OpenCode 2.4.2 on the home machine; the rest is unverified.
// Contract: docs/07-harness-adapters.md section 3.
'use strict';
const { shim } = require('./shared');

module.exports = {
  name: 'opencode',
  bin: 'opencode',
  // No sessions: observed, `-s` only accepts ids starting with "ses" (UUIDs from the runner are rejected). Adapter-made ids, later.
  // Permissions: observed, per-run config (OPENCODE_CONFIG_CONTENT) did not override the global rules and OPENCODE_CONFIG hung, so the board cannot scope them.
  permissions: { scoped: false, inspect: 'run `opencode debug config` (read-only): the permissions rules for edit, shell and MCP tools' },
  command(run, platform) {
    const args = ['run', '--archived']; // --archived: listed in --help of 2.4.2, effect not verified
    if (run.model) args.push('-m', run.model); // provider/model#variant (observed)
    // allow.verify / allow.docs / tools / dirs: not mapped. OpenCode has no per-run permission flag; its own config decides.
    args.push(run.query); // the real prompt goes on stdin (observed: stdin is read together with this constant message)
    return shim('opencode', args, platform); // on Windows opencode is an npm .cmd shim
  },
  // Observed on 2.4.2: "Error: Free usage limit reached. Connect a provider ...", exit 1. No reset time is printed.
  usageLimit: (text) => (/Free usage limit reached|usage limit/i.test(text) ? { resets: null } : null),
  // No hook: OpenCode has no command hooks, only JS plugins (event names not in the docs yet).
};
