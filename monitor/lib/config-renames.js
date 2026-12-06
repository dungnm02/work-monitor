// @ts-check
// Config names retired at S7 (docs/11-external-services.md section 5). One table for the server and for doctor:
// a set old name is never read, it stops startup with the new name to use.
'use strict';

/** @type {Readonly<Record<string, string>>} */
const RENAMED = {
  JIRA_ADAPTER: 'TRACKER',
  JIRA_SYNC_HARNESS: 'TRACKER_AGENT_HARNESS',
  JIRA_SYNC_SKILL: 'TRACKER_AGENT_SKILL',
  JIRA_SYNC_SKILL_DIR: 'TRACKER_AGENT_SKILL_DIR',
  JIRA_SYNC_TOOLS: 'TRACKER_AGENT_NATIVE_TOOLS',
  JIRA_MCP_SERVER: 'TRACKER_AGENT_TOOLS=mcp:<server>',
  RUNNER_EDITOR: 'EDITOR_KIND=command + EDITOR_COMMAND',
  JIRA_SPRINT_FILE: 'TRACKER_AGENT_FILE',
};

/**
 * One Vietnamese message naming every old variable that is set, or null when none is.
 * @param {NodeJS.ProcessEnv} env
 * @returns {string | null}
 */
function renameError(env) {
  const found = Object.entries(RENAMED).filter(([old]) => env[old] !== undefined);
  if (!found.length) return null;
  return `Biến cấu hình đã đổi tên: ${found.map(([old, next]) => `${old} → ${next}`).join(', ')}. Đổi tên trong monitor/.env và monitor/profiles/*.env.`;
}

module.exports = { RENAMED, renameError };
