import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMonitor, reviewRunWarnings } from '../src/monitor.ts';
import { ACTIONS } from '../src/runner/actions.ts';
import type { Config } from '../src/config.ts';
import type { JiraAdapter, SprintData } from '../src/jira/index.ts';
import type { RawIssue } from '../src/board/board.ts';
import type { DocSource } from '../src/ports/doc-source.ts';
import type { AgentCliRegistry } from '../src/ports/agent-cli.ts';
import type { Vcs } from '../src/ports/vcs.ts';
import type { CodeHost } from '../src/ports/code-host.ts';
import type { Editor } from '../src/ports/editor.ts';

const issue = (key: string, summary: string, extra: Partial<RawIssue> = {}): RawIssue => ({
  key,
  summary,
  subtask: false,
  statusCategory: 'indeterminate',
  ...extra,
});

const REVIEW_DESCRIPTION = [
  '*What needs to be done:* Review bộ lọc.',
  '*Why it must be done:* Kiểm tra trước khi merge.',
  '*PR:* https://github.com/acme/app/pull/7',
].join('\n');

const ANALYZE_DESCRIPTION = [
  '*What needs to be done:* Làm bộ lọc.',
  '*Why it must be done:* Người dùng cần lọc.',
  '*Analyze:* Cần thêm state cho filter.',
].join('\n');

const sprint: SprintData = {
  sprint: null,
  issues: [
    issue('RV-1', 'Review Bộ lọc', { links: [{ type: 'Relates', key: 'IMPL-1' }] }),
    issue('RV-2', 'Review code Bộ lọc', { subtask: true, parentKey: 'RV-1', description: REVIEW_DESCRIPTION }),
    issue('RV-20', 'Review Bộ lọc trạng thái', { links: [{ type: 'Relates', key: 'IMPL-3' }] }),
    issue('RV-21', 'Review code Bộ lọc trạng thái', { subtask: true, parentKey: 'RV-20', description: REVIEW_DESCRIPTION }),
    issue('RV-30', 'Review không liên kết'),
    issue('RV-31', 'Review code không liên kết', { subtask: true, parentKey: 'RV-30', description: REVIEW_DESCRIPTION }),
    issue('RV-40', 'Review Bộ lọc đã xong', { links: [{ type: 'Relates', key: 'IMPL-4' }] }),
    issue('RV-41', 'Review code Bộ lọc đã xong', { subtask: true, parentKey: 'RV-40', statusCategory: 'done', description: REVIEW_DESCRIPTION }),
  ],
  related: [
    // These would classify as task cards if they leaked into the board's issues.
    issue('IMPL-1', 'Bộ lọc đơn hàng'),
    issue('IMPL-2', 'Analyze Bộ lọc', { subtask: true, parentKey: 'IMPL-1', description: ANALYZE_DESCRIPTION }),
    issue('IMPL-3', 'Bộ lọc trạng thái'),
    issue('IMPL-4', 'Bộ lọc đã xong'),
  ],
};

function makeConfig(tmp: string): Config {
  return {
    port: 0,
    eventsPath: path.join(tmp, 'events.jsonl'),
    wip: { limit: 2, reviewLimit: 1 },
    stallMin: 20,
    classify: { reviewRegex: /\breview\b/i, parentReviewRegex: /^review/i, excludeRegex: /fix/i },
    jiraBaseUrl: undefined,
    jira: { kind: 'mock' },
    docs: { kind: 'none' },
    codeHost: 'none',
    editor: { kind: 'vscode', command: 'code', terminal: null },
    jiraPollMs: 10000,
    contextRoot: path.join(tmp, 'context'),
    webDist: tmp,
    webDistOverride: true,
    runner: null,
  };
}

async function monitorWith(data: SprintData) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-review-inputs-'));
  const tracker: JiraAdapter = {
    name: 'fake',
    getSprint: async () => data,
    logWork: async () => undefined,
    transition: async () => undefined,
    agentAccess: () => ({ via: 'none' }),
  };
  const docs: DocSource = { kind: 'none', canRead: () => false, getPage: async () => { throw new Error('unused'); } };
  const agents: AgentCliRegistry = { names: () => [], get: () => { throw new Error('unused'); } };
  const vcs = { history: { headOf: () => null } } as unknown as Vcs;
  const codeHost = {} as unknown as CodeHost;
  const editor = {} as unknown as Editor;
  const monitor = createMonitor(makeConfig(tmp), { tracker, docs, agents, vcs, codeHost, editor });
  await monitor.pollJira();
  return monitor;
}

test('reviewInputs reads implement Analyze sub-task from related; implementKey comes from the Review parent', async () => {
  const monitor = await monitorWith(sprint);
  assert.equal(monitor.cardFor('RV-2')?.implementKey, 'IMPL-1');
  const inputs = monitor.reviewInputs('RV-2');
  assert.equal(inputs.what, 'Review bộ lọc.');
  assert.equal(inputs.why, 'Kiểm tra trước khi merge.');
  assert.equal(inputs.pr, 'https://github.com/acme/app/pull/7');
  assert.deepEqual(inputs.implement, {
    key: 'IMPL-1',
    what: 'Làm bộ lọc.',
    why: 'Người dùng cần lọc.',
    analyze: 'Cần thêm state cho filter.',
  });
  assert.equal(monitor.reviewInputs('RV-21').implement, null, 'no Analyze sub-task in related');
});

test('state flags no-implement-context only when implementKey has no Analyze sections; related never becomes cards', async () => {
  const monitor = await monitorWith(sprint);
  const state = monitor.state();
  const keys = state.cards.map((c) => c.key);
  for (const key of ['IMPL-1', 'IMPL-2', 'IMPL-3', 'IMPL-4']) {
    assert.equal(keys.includes(key), false, `${key} is related context, not a card`);
  }
  const byKey = Object.fromEntries(state.cards.map((c) => [c.key, c]));

  const withContext = byKey['RV-2']!;
  assert.equal(withContext.implementKey, 'IMPL-1');
  assert.equal(withContext.flags?.some((f) => f.id === 'no-implement-context'), false);

  const missingContext = byKey['RV-21']!;
  assert.equal(missingContext.implementKey, 'IMPL-3');
  assert.deepEqual(missingContext.flags?.find((f) => f.id === 'no-implement-context'), {
    id: 'no-implement-context',
    level: 'warn',
    text: 'Thiếu Analyze của task implement IMPL-3',
  });

  const noLink = byKey['RV-31']!;
  assert.equal(noLink.implementKey, null);
  assert.equal(noLink.flags?.some((f) => f.id === 'no-implement-link'), true);
  assert.equal(noLink.flags?.some((f) => f.id === 'no-implement-context'), false);

  const done = byKey['RV-41']!;
  assert.equal(done.column, 'done');
  assert.equal(done.implementKey, 'IMPL-4');
  assert.equal(done.flags?.some((f) => f.id === 'no-implement-context'), false, 'Done cards need no context warning');
});

test('reviewRunWarnings appends the missing implement warning for peer reviews only', () => {
  const base = ['⚠ RV-21 Review: thiếu What'];
  const missing = reviewRunWarnings({ key: 'RV-21', implementKey: 'IMPL-3' }, { implement: null }, base);
  assert.deepEqual(missing, [
    '⚠ RV-21 Review: thiếu What',
    '⚠ RV-21 Review: thiếu Analyze của task implement IMPL-3 — không có implement-task.md',
  ]);
  assert.deepEqual(base, ['⚠ RV-21 Review: thiếu What'], 'input warnings are not mutated');

  assert.deepEqual(reviewRunWarnings({ key: 'RV-2', implementKey: 'IMPL-1' }, { implement: { key: 'IMPL-1', what: 'a', why: 'b', analyze: 'c' } }, base), base);
  assert.deepEqual(reviewRunWarnings({ key: 'RV-21', implementKey: 'IMPL-3' }, null, base), base, 'non-peer runs keep warnings');
  assert.deepEqual(reviewRunWarnings({ key: 'RV-31', implementKey: null }, { implement: null }, base), base, 'no link keeps warnings');

  const reviewAction = ACTIONS.review;
  assert.ok(reviewAction);
  const originalLabel = reviewAction.label;
  reviewAction.label = 'Soát';
  try {
    assert.deepEqual(reviewRunWarnings({ key: 'RV-21', implementKey: 'IMPL-3' }, { implement: null }, []), [
      '⚠ RV-21 Soát: thiếu Analyze của task implement IMPL-3 — không có implement-task.md',
    ]);
  } finally {
    reviewAction.label = originalLabel;
  }
});
