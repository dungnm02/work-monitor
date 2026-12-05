// @ts-check
// Harness adapters: one file per agent CLI. The rest of the monitor (runner, agents, doctor, server, web) only talks to this interface.
//
// Adapter contract (docs/07-harness-adapters.md section 3):
//   name                 string, used in RUNNER_HARNESS, ⚙ Agents and agents.json
//   bin                  string, the CLI command; doctor runs `<bin> --version`
//   permissions          { scoped: bool, inspect?: string }
//       scoped true  = the board's per-action rules (allow.verify / allow.docs, nothing else) are enforced through the command line
//       scoped false = the harness's own config decides what the agent may run; the board cannot restrict it (board warning, declaration via AGENT-SETUP step 5b)
//       inspect      optional, read-only way for the setup agent to see that config
//   command(run, platform) -> { cmd, args, env?, verbatim? }
//       run = { query, model, session, allow: { verify, docs }, tools, dirs }
//         query    constant text; the real prompt always goes through stdin
//         model    model name (already checked) or null
//         session  { id, resume } or null (only when the adapter has sessions: true)
//         allow    verify: may run `npm run verify`; docs: may read Jira / Confluence
//         tools    tool names in the harness's own format (JIRA_SYNC_TOOLS)
//         dirs     extra folders the run may read (JIRA_SYNC_SKILL_DIR); [] when none
//         repo     false when the cwd is not a git repo (the Jira sync run); otherwise absent
//   sessions             optional, true = the runner passes session { id, resume } (id is a UUID made by the runner)
//   sessionNotFound(text, id)  optional, true when a resume failed because the session is gone -> runner retries once with a new session
//   usageLimit(text)     optional, { resets } when the output is a quota-limit message, otherwise null
//   usage(text)          optional, { input, output, cacheRead } token counts from the run output, otherwise null
//   inlineSkill          optional, true = the adapter cannot read the skill folder outside the worktree, so the prompt carries the skill text itself
//   hook                 optional, the harness's hook system (installer, doctor and hooks/harness-hook.js read it):
//     file(env, home)    -> absolute path of the settings file the installer edits
//     events             { <native hook_event_name>: 'prompt' | 'waiting' | 'stop' }
//     permission(input)  optional -> bool, is this 'waiting' event a permission request
//     timeout            number, in the harness's own unit (claude / codex: seconds, gemini: milliseconds)
//     stdout             '' | '{}', what the hook prints; harnesses that parse stdout as JSON need '{}'
//     extra              optional, extra fields on the installed handler object
//     legacyMarks        optional, older command substrings that also count as ours
//
// To add a harness: add a file, add one require line below, add a test in test/harnesses.test.js.
'use strict';
const { QUERY, shim } = require('./shared');

/** @type {import('./shared.js').HarnessAdapter[]} */
const ADAPTERS = [require('./claude'), require('./gemini'), require('./codex'), require('./opencode')];
const HARNESSES = Object.fromEntries(ADAPTERS.map((a) => [a.name, a]));

const harnessNames = () => Object.keys(HARNESSES);

/**
 * @param {string} name
 * @returns {import('./shared.js').HarnessAdapter}
 */
function getHarness(name) {
  const h = HARNESSES[name];
  if (!h) throw new Error(`Harness không hỗ trợ: ${name}`);
  return h;
}

module.exports = { QUERY, HARNESSES, harnessNames, getHarness, shim };
