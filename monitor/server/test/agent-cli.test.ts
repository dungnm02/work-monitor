import test from 'node:test';
import assert from 'node:assert/strict';
import type { AgentRunRequest, SpawnSpec } from '../src/ports/agent-cli.ts';
import { ServiceError } from '../src/ports/errors.ts';
import { createAgentClis } from '../src/services/agent-cli/index.ts';

const AGENTS = createAgentClis();
const spec = (cli: ReturnType<typeof AGENTS.get>, req: AgentRunRequest, platform: NodeJS.Platform = 'linux'): SpawnSpec => {
  const out = cli.command(req, platform);
  if ('unsupported' in out) throw new Error(out.unsupported);
  return out;
};
const flagValues = (args: string[], name: string): string[] => {
  const i = args.indexOf(name);
  if (i < 0) return [];
  const rest = args.slice(i + 1);
  const end = rest.findIndex((a) => a.startsWith('--'));
  return end < 0 ? rest : rest.slice(0, end);
};

const REQ: AgentRunRequest = {
  prompt: 'do the skill',
  model: null,
  profile: null,
  session: null,
  grants: [],
  nativeTools: [],
  cwd: { path: '/w/ABC-1', isRepo: true },
  purpose: 'skill',
};

test('registry: names() lists every harness; an unknown name throws ServiceError not-found', () => {
  assert.deepEqual(AGENTS.names().sort(), ['claude', 'codex', 'gemini', 'opencode']);
  assert.throws(() => AGENTS.get('cursor'), (e: unknown) => e instanceof ServiceError && e.code === 'not-found' && /không hỗ trợ/.test(e.message));
});

test('capabilities: every adapter declares grants, MCP, sessions and skill reading', () => {
  const byName = Object.fromEntries(AGENTS.names().map((n) => [n, AGENTS.get(n).capabilities]));
  assert.deepEqual(byName.claude, { enforcesGrants: true, mcp: 'by-name', sessions: 'runner-id', readsOutsideCwd: true });
  assert.deepEqual(byName.gemini, { enforcesGrants: true, mcp: 'none', sessions: 'none', readsOutsideCwd: true });
  assert.deepEqual(byName.codex, { enforcesGrants: false, mcp: 'own-config', sessions: 'none', readsOutsideCwd: false });
  assert.deepEqual(byName.opencode, { enforcesGrants: false, mcp: 'own-config', sessions: 'harness-id', readsOutsideCwd: true });
});

test('command(): a skill request maps its mcp grant, model, session and native tools for claude', () => {
  const c = spec(AGENTS.get('claude'), {
    ...REQ,
    model: 'sonnet',
    session: { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', resume: true },
    grants: [{ kind: 'mcp', server: 'atlassian', access: 'read' }, { kind: 'shell', command: 'git-read' }],
    nativeTools: ['WebFetch'],
  });
  const args = c.args;
  const allowed = flagValues(args, '--allowedTools');
  assert.ok(allowed.includes('mcp__atlassian__getJiraIssue'));
  assert.ok(!allowed.includes('mcp__atlassian__executeWrite'), 'read grant gets no write tools');
  assert.ok(allowed.includes('Bash(git log *)'));
  assert.ok(allowed.includes('WebFetch'));
  assert.ok(args.includes('--disallowedTools'), 'skill runs carry the board block-list');
  assert.deepEqual([args[args.indexOf('--model') + 1], args[args.indexOf('--resume') + 1]], ['sonnet', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee']);
});

test('command(): a tracker-sync request is a sync run: no block-list, no session, cwd handled as a non-repo', () => {
  const claude = spec(AGENTS.get('claude'), { ...REQ, purpose: 'tracker-sync', cwd: { path: '/w', isRepo: false }, session: { id: 'a', resume: true } });
  assert.ok(!claude.args.includes('--disallowedTools'));
  assert.ok(!claude.args.includes('--resume') && !claude.args.includes('--session-id'));
  const codex = spec(AGENTS.get('codex'), { ...REQ, purpose: 'tracker-sync', cwd: { path: '/w', isRepo: false } });
  assert.ok(codex.args.includes('--skip-git-repo-check'), 'cwd.isRepo false reaches the codex adapter');
  const skill = spec(AGENTS.get('codex'), { ...REQ, cwd: { path: '/w', isRepo: true } });
  assert.ok(!skill.args.includes('--skip-git-repo-check'));
});

test('command(): opencodeAuto and the profile reach the opencode adapter; the prompt is never an arg', () => {
  const c = spec(AGENTS.get('opencode'), { ...REQ, profile: 'build', options: { opencodeAuto: true } });
  assert.ok(c.args.includes('--auto'));
  assert.deepEqual([c.args[c.args.indexOf('--agent') + 1], c.args.at(-1)], ['build', 'Follow the instructions given on stdin exactly.']);
  assert.ok(!c.args.includes(REQ.prompt));
});

test('parse: the adapter hooks stay reachable through the port; childEnv drops the board JIRA credentials', () => {
  assert.equal(AGENTS.get('claude').parse.sessionNotFound?.('No conversation found with session ID: x', 'x'), true);
  assert.equal(AGENTS.get('opencode').parse.sessionId?.('{"sessionID":"ses_abc123"}'), 'ses_abc123');
  assert.deepEqual(AGENTS.get('claude').parse.usageLimit?.("You've hit your 5-hour limit · resets 2:30am"), { resets: '2:30am' });
  const env = AGENTS.get('claude').childEnv({ WM_EXTRA: '1' }, { PATH: '/p', JIRA_TOKEN: 'x', ANTHROPIC_API_KEY: 'k' } as NodeJS.ProcessEnv);
  assert.equal(env.PATH, '/p');
  assert.equal(env.ANTHROPIC_API_KEY, 'k');
  assert.equal(env.WM_EXTRA, '1');
  assert.equal('JIRA_TOKEN' in env, false);
});
