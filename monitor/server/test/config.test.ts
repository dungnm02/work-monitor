import test from 'node:test';
import assert from 'node:assert/strict';
import { docsConfigFromEnv, editorConfigFromEnv, jiraConfigFromEnv, loadConfig } from '../src/config.ts';
import { createServices } from '../src/services/index.ts';

const agent = {
  TRACKER: 'agent',
  TRACKER_AGENT_HARNESS: 'claude',
  TRACKER_AGENT_FILE: '/tmp/wm/sprint.json',
};

test('TRACKER picks the tracker; unset is mock; JIRA_ADAPTER=mcp is not a kind', () => {
  assert.equal(loadConfig({}).jira.kind, 'mock');
  assert.equal(loadConfig({ TRACKER: 'mock' }).jira.kind, 'mock');
  assert.equal(loadConfig({ TRACKER: 'rest' }).jira.kind, 'rest');
  assert.equal(loadConfig({ TRACKER: 'script' }).jira.kind, 'script');
  assert.equal(loadConfig(agent).jira.kind, 'agent');
  assert.throws(() => jiraConfigFromEnv({ TRACKER: 'mcp' }), /TRACKER không hợp lệ: mcp/);
});

test('JIRA_DONE_STATUSES / JIRA_PROGRESS_STATUSES: comma list, trimmed, order kept; defaults otherwise', () => {
  const rest = jiraConfigFromEnv({ TRACKER: 'rest', JIRA_DONE_STATUSES: ' Closed , Done ,, ', JIRA_PROGRESS_STATUSES: 'Doing' });
  assert.equal(rest.kind, 'rest');
  if (rest.kind !== 'rest') return;
  assert.deepEqual(rest.doneStatuses, ['Closed', 'Done']);
  assert.deepEqual(rest.progressStatuses, ['Doing']);
  const defaults = jiraConfigFromEnv({ ...agent });
  assert.equal(defaults.kind, 'agent');
  if (defaults.kind !== 'agent') return;
  assert.deepEqual(defaults.doneStatuses, ['Done']);
  assert.deepEqual(defaults.progressStatuses, ['In Progress']);
});

test('TRACKER=rest carries JIRA_REVIEW_REGEX / JIRA_PARENT_REVIEW_REGEX / JIRA_EXCLUDE_REGEX into classify', () => {
  const env = { TRACKER: 'rest', JIRA_REVIEW_REGEX: 'soát', JIRA_PARENT_REVIEW_REGEX: '^CR', JIRA_EXCLUDE_REGEX: 'fix' };
  const jira = jiraConfigFromEnv(env);
  assert.equal(jira.kind, 'rest');
  if (jira.kind !== 'rest') return;
  assert.equal(jira.classify.reviewRegex.source, 'soát');
  assert.equal(jira.classify.parentReviewRegex!.source, '^CR');
  assert.equal(jira.classify.excludeRegex.source, 'fix');
  const cfg = loadConfig(env);
  assert.equal(cfg.classify.reviewRegex.source, jira.classify.reviewRegex.source);
  assert.equal(cfg.classify.parentReviewRegex!.source, jira.classify.parentReviewRegex!.source);
  assert.equal(cfg.classify.excludeRegex.source, jira.classify.excludeRegex.source);
});

test('TRACKER=agent carries JIRA_REVIEW_REGEX / JIRA_PARENT_REVIEW_REGEX / JIRA_EXCLUDE_REGEX into classify', () => {
  const jira = jiraConfigFromEnv({ ...agent, JIRA_REVIEW_REGEX: 'soát', JIRA_PARENT_REVIEW_REGEX: '^CR', JIRA_EXCLUDE_REGEX: 'fix' });
  assert.equal(jira.kind, 'agent');
  if (jira.kind !== 'agent') return;
  assert.equal(jira.classify.reviewRegex.source, 'soát');
  assert.equal(jira.classify.parentReviewRegex!.source, '^CR');
  assert.equal(jira.classify.excludeRegex.source, 'fix');
});

test('agent config reads TRACKER_AGENT_* only', () => {
  const jira = jiraConfigFromEnv({ ...agent, TRACKER_AGENT_SKILL: 'company-jira', TRACKER_AGENT_SKILL_DIR: '/skills/jira', TRACKER_AGENT_NATIVE_TOOLS: 'Bash Read', RUNNER_HARNESS: 'gemini' });
  assert.equal(jira.kind, 'agent');
  if (jira.kind !== 'agent') return;
  assert.equal(jira.file, '/tmp/wm/sprint.json');
  assert.equal(jira.harness, 'claude');
  assert.equal(jira.skill, 'company-jira');
  assert.equal(jira.skillDir, '/skills/jira');
  assert.deepEqual(jira.tools, ['Bash', 'Read']);
  assert.equal(jira.mcp, null);
});

test('TRACKER=agent requires TRACKER_AGENT_HARNESS, with no fallback to RUNNER_HARNESS', () => {
  assert.throws(() => jiraConfigFromEnv({ TRACKER: 'agent' }), /TRACKER_AGENT_HARNESS/);
  assert.throws(() => jiraConfigFromEnv({ TRACKER: 'agent', RUNNER_HARNESS: 'gemini' }), /TRACKER_AGENT_HARNESS/);
});

test('TRACKER_AGENT_TOOLS=mcp:<server> builds the MCP access; a bad value throws', () => {
  const jira = jiraConfigFromEnv({
    ...agent,
    TRACKER_AGENT_TOOLS: 'mcp:atlassian',
    JIRA_BASE_URL: 'https://acme.atlassian.net',
    JIRA_BOARD_ID: '34',
    JIRA_START_FIELD: 'customfield_7',
  });
  assert.equal(jira.kind, 'agent');
  if (jira.kind !== 'agent') return;
  assert.deepEqual(jira.mcp, { server: 'atlassian', site: 'acme.atlassian.net', boardId: '34', startField: 'customfield_7' });
  assert.equal(jira.skill, null, 'the MCP path does not also use the skill');
  for (const bad of ['atlassian', 'mcp:', 'mcp:atlassian, mcp:other']) {
    assert.throws(() => jiraConfigFromEnv({ ...agent, TRACKER_AGENT_TOOLS: bad }), /TRACKER_AGENT_TOOLS không hợp lệ/, bad);
  }
  assert.throws(() => jiraConfigFromEnv({ ...agent, TRACKER_AGENT_TOOLS: 'mcp:atlassian', JIRA_BASE_URL: 'https://acme.atlassian.net' }), /JIRA_BOARD_ID/);
});

test('docs default follows TRACKER=rest; an explicit DOCS wins', () => {
  assert.equal(docsConfigFromEnv({ TRACKER: 'rest' }).kind, 'confluence-rest');
  assert.equal(docsConfigFromEnv({}).kind, 'none');
  assert.equal(docsConfigFromEnv({ DOCS: 'script', DOCS_SCRIPT_PAGE: 'node page.js' }).kind, 'script');
});

test('editor config uses EDITOR_KIND / EDITOR_COMMAND, default vscode', () => {
  assert.deepEqual(editorConfigFromEnv({}), { kind: 'vscode', command: 'code', terminal: null });
  assert.deepEqual(editorConfigFromEnv({ EDITOR_KIND: 'command', EDITOR_COMMAND: 'smerge' }), { kind: 'command', command: 'smerge', terminal: null });
  assert.deepEqual(editorConfigFromEnv({ EDITOR_KIND: 'nvim', EDITOR_TERMINAL: 'xterm -e' }), { kind: 'nvim', command: 'code', terminal: 'xterm -e' });
  assert.throws(() => editorConfigFromEnv({ EDITOR_KIND: 'emacs' }), /EDITOR_KIND/);
});

test('every renamed variable is refused, naming its replacement', () => {
  const reps = {
    JIRA_ADAPTER: 'TRACKER',
    JIRA_SYNC_HARNESS: 'TRACKER_AGENT_HARNESS',
    JIRA_SYNC_SKILL: 'TRACKER_AGENT_SKILL',
    JIRA_SYNC_SKILL_DIR: 'TRACKER_AGENT_SKILL_DIR',
    JIRA_SYNC_TOOLS: 'TRACKER_AGENT_NATIVE_TOOLS',
    JIRA_MCP_SERVER: 'TRACKER_AGENT_TOOLS=mcp:<server>',
    RUNNER_EDITOR: 'EDITOR_KIND=command + EDITOR_COMMAND',
    JIRA_SPRINT_FILE: 'TRACKER_AGENT_FILE',
  };
  for (const [oldName, newName] of Object.entries(reps)) {
    assert.throws(() => loadConfig({ [oldName]: 'x' }), (e: unknown) => e instanceof Error && e.message.includes(`${oldName} → ${newName}`), oldName);
  }
});

test('one error lists every renamed variable that is set', () => {
  const env = { JIRA_ADAPTER: 'rest', JIRA_SYNC_HARNESS: 'claude', RUNNER_EDITOR: 'smerge', JIRA_SPRINT_FILE: 'x' };
  assert.throws(() => loadConfig(env), (e: unknown) => {
    if (!(e instanceof Error)) return false;
    assert.match(e.message, /^Biến cấu hình đã đổi tên: /);
    for (const pair of ['JIRA_ADAPTER → TRACKER', 'JIRA_SYNC_HARNESS → TRACKER_AGENT_HARNESS', 'RUNNER_EDITOR → EDITOR_KIND=command + EDITOR_COMMAND', 'JIRA_SPRINT_FILE → TRACKER_AGENT_FILE']) {
      assert.ok(e.message.includes(pair), pair);
    }
    assert.doesNotMatch(e.message, /JIRA_SYNC_TOOLS/);
    return true;
  });
});

test('an unknown RUNNER_HARNESS / RUNNER_REVIEW_HARNESS stops startup, naming the value and the valid names', () => {
  const env = { RUNNER_REPO: '/x/fe-app', RUNNER_HARNESS: 'nope' };
  assert.throws(() => createServices(loadConfig(env)), /RUNNER_HARNESS không hợp lệ: nope \(claude \| gemini \| codex \| opencode\)/);
  assert.throws(() => createServices(loadConfig({ RUNNER_REPO: '/x/fe-app', RUNNER_REVIEW_HARNESS: 'nope' })), /RUNNER_REVIEW_HARNESS không hợp lệ: nope/);
  assert.doesNotThrow(() => createServices(loadConfig({ RUNNER_REPO: '/x/fe-app', RUNNER_HARNESS: 'gemini' })));
});
