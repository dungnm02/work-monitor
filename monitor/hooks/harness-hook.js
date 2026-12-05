#!/usr/bin/env node
// @ts-check
// Shared hook for every harness with a hook system: `node harness-hook.js <harness>`.
// Maps the harness's own event name to a neutral event via its adapter, then records it. Must be fast and never break the harness:
// every failure is swallowed, the configured stdout is always printed and the exit code is always 0.
'use strict';
const fs = require('fs');

/** @param {string} name harness name, e.g. 'claude' */
function runHook(name) {
  let adapter = null;
  try { adapter = require('../lib/harnesses').HARNESSES[name] || null; } catch { /* keep null */ }
  const hook = adapter && adapter.hook;
  let data = '';
  let finished = false;
  const done = () => {
    if (finished) return; finished = true;
    try {
      const input = JSON.parse(data || '{}');
      const event = hook && hook.events[input.hook_event_name];
      if (event) require('../lib/hook-event').recordHookEvent({ source: `${name}-hook`, event, cwd: input.cwd, session: input.session_id, message: input.message, permission: event === 'waiting' && !!(hook.permission && hook.permission(input)) });
    } catch { /* never block the harness */ }
    try { if (hook && hook.stdout) fs.writeSync(1, hook.stdout); } catch { /* ignore */ }
    process.exit(0);
  };
  process.stdin.on('data', (c) => { data += c; });
  process.stdin.on('end', done);
  process.stdin.on('error', done);
  setTimeout(done, 3000); // stdin never closed: give up quietly
}

module.exports = { runHook };
if (require.main === module) runHook(process.argv[2] ?? '');
