import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMonitor, reviewRunWarnings } from '../src/monitor.ts';
import { readIndex, writeContext } from '../src/context/task-context.ts';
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

async function monitorWith(data: SprintData, opts: {
  context?: Record<string, { description: string | null; comments: { author?: string; created?: string; body?: string }[] }>;
  docs?: DocSource;
  seed?: (tmp: string) => void;
} = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-review-inputs-'));
  opts.seed?.(tmp);
  const tracker: JiraAdapter = {
    name: 'fake',
    getSprint: async () => data,
    logWork: async () => undefined,
    transition: async () => undefined,
    agentAccess: () => ({ via: 'none' }),
    ...(opts.context ? { getIssueContext: async (key: string) => opts.context![key] ?? { description: '', comments: [] } } : {}),
  };
  const docs: DocSource = opts.docs ?? { kind: 'none', canRead: () => false, getPage: async () => { throw new Error('unused'); } };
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

test('review card context includes the linked implement task tree under Related sections and its Confluence pages', async () => {
  const IMPL_URL = 'https://acme.atlassian.net/wiki/spaces/FE/pages/7/Spec';
  const docs: DocSource = {
    kind: 'confluence-rest',
    canRead: (url) => url.startsWith('https://acme.atlassian.net/'),
    getPage: async () => ({ title: 'Spec bộ lọc', markdown: 'Nội dung spec bộ lọc' }),
  };
  const context = {
    'RV-2': { description: REVIEW_DESCRIPTION, comments: [{ author: 'Reviewer', created: '2026-11-30T09:00:00+07:00', body: 'comment review' }] },
    'IMPL-1': { description: `Mô tả implement. Spec ${IMPL_URL}`, comments: [{ author: 'Impl', created: '2026-11-30T10:00:00+07:00', body: 'comment implement' }] },
    'IMPL-2': { description: ANALYZE_DESCRIPTION, comments: [{ author: 'Analyzer', created: '2026-11-30T11:00:00+07:00', body: 'comment analyze' }] },
  };
  const monitor = await monitorWith(sprint, { context, docs });
  const queue = monitor.contextQueue;
  assert.ok(queue, 'context queue exists when the tracker has getIssueContext');
  await queue.idle();
  const root = monitor.config.contextRoot;
  const index = readIndex(root, 'RV-2');
  assert.ok(index, 'context cached for the review card');
  assert.equal(index.implementKey, 'IMPL-1');
  const jira = fs.readFileSync(path.join(root, 'RV-2', 'jira.md'), 'utf8');
  assert.match(jira, /## Related Implement task · IMPL-1\n/);
  assert.match(jira, /## Related Analyze · IMPL-2\n/);
  assert.match(jira, /Mô tả implement\. Spec https:\/\/acme\.atlassian\.net\/wiki\/spaces\/FE\/pages\/7\/Spec/);
  assert.match(jira, /comment implement/);
  assert.match(jira, /comment analyze/);
  assert.doesNotMatch(jira, /## Sub-task Implement task|## Sub-task Analyze/);
  const page = index.files.find((f) => f.title === 'Spec bộ lọc');
  assert.ok(page, 'linked page fetched from the implement task');
  assert.match(fs.readFileSync(path.join(root, 'RV-2', page.file), 'utf8'), /Nội dung spec bộ lọc/);

  const plain = readIndex(root, 'RV-31');
  assert.ok(plain, 'context cached for the review card without a link');
  assert.equal('implementKey' in plain, false, 'a plain review card has no implementKey');
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'RV-31', 'jira.md'), 'utf8'), /## Related /);

  const keys = monitor.state().cards.map((c) => c.key);
  for (const key of ['IMPL-1', 'IMPL-2']) assert.equal(keys.includes(key), false, `${key} is related context, not a card`);
});

test('a review card linked implement tree is found when the implement task and its sub-tasks are in issues', async () => {
  const data: SprintData = {
    sprint: null,
    issues: [
      issue('RV-5', 'Review Bộ lọc mới', { links: [{ type: 'Relates', key: 'IMPL-5' }] }),
      issue('RV-6', 'Review code Bộ lọc mới', { subtask: true, parentKey: 'RV-5', description: REVIEW_DESCRIPTION }),
      issue('IMPL-5', 'Bộ lọc mới'),
      issue('IMPL-6', 'Analyze Bộ lọc mới', { subtask: true, parentKey: 'IMPL-5', description: ANALYZE_DESCRIPTION }),
    ],
    related: [],
  };
  const context = {
    'RV-6': { description: REVIEW_DESCRIPTION, comments: [] },
    'IMPL-5': { description: 'Mô tả implement', comments: [] },
    'IMPL-6': { description: ANALYZE_DESCRIPTION, comments: [] },
  };
  const monitor = await monitorWith(data, { context });
  await monitor.contextQueue!.idle();
  const root = monitor.config.contextRoot;
  const jira = fs.readFileSync(path.join(root, 'RV-6', 'jira.md'), 'utf8');
  assert.match(jira, /## Related Implement task · IMPL-5\n/);
  assert.match(jira, /## Related Analyze · IMPL-6\n/);
  assert.equal(readIndex(root, 'RV-6')?.implementKey, 'IMPL-5');
});

test('a review card child present in both issues and related yields one Related section', async () => {
  const analyze = issue('IMPL-9', 'Analyze Bộ lọc trùng', { subtask: true, parentKey: 'IMPL-8', description: ANALYZE_DESCRIPTION });
  const data: SprintData = {
    sprint: null,
    issues: [
      issue('RV-8', 'Review Bộ lọc trùng', { links: [{ type: 'Relates', key: 'IMPL-8' }] }),
      issue('RV-9', 'Review code Bộ lọc trùng', { subtask: true, parentKey: 'RV-8', description: REVIEW_DESCRIPTION }),
      issue('IMPL-8', 'Bộ lọc trùng'),
      analyze,
    ],
    related: [analyze],
  };
  const context = {
    'RV-9': { description: REVIEW_DESCRIPTION, comments: [] },
    'IMPL-8': { description: 'Mô tả implement', comments: [] },
    'IMPL-9': { description: ANALYZE_DESCRIPTION, comments: [] },
  };
  const monitor = await monitorWith(data, { context });
  await monitor.contextQueue!.idle();
  const jira = fs.readFileSync(path.join(monitor.config.contextRoot, 'RV-9', 'jira.md'), 'utf8');
  const headings = jira.split(/\r?\n/).filter((l) => l.startsWith('## Related '));
  assert.equal(headings.filter((l) => l === '## Related Implement task · IMPL-8').length, 1);
  assert.equal(headings.filter((l) => l === '## Related Analyze · IMPL-9').length, 1);
});

test('a cached review card whose Jira text contains the Related heading is still re-fetched once', async () => {
  const context = {
    'RV-2': { description: REVIEW_DESCRIPTION, comments: [] },
    'IMPL-1': { description: 'Mô tả implement', comments: [] },
    'IMPL-2': { description: ANALYZE_DESCRIPTION, comments: [] },
  };
  const monitor = await monitorWith(sprint, {
    context,
    seed: (tmp) => writeContext(path.join(tmp, 'context'), 'RV-2', {
      description: 'Bản cache cũ\n## Related Implement task · IMPL-1',
      comments: [],
      pages: [],
    }),
  });
  await monitor.contextQueue!.idle();
  const jira = fs.readFileSync(path.join(monitor.config.contextRoot, 'RV-2', 'jira.md'), 'utf8');
  assert.doesNotMatch(jira, /Bản cache cũ/);
  assert.match(jira, /## Related Implement task · IMPL-1\n/);
  assert.match(jira, /## Related Analyze · IMPL-2\n/);
  assert.equal(readIndex(monitor.config.contextRoot, 'RV-2')?.implementKey, 'IMPL-1');
});

test('a cached review card linked to a different implement key is re-fetched once with the new tree', async () => {
  const context = {
    'RV-21': { description: REVIEW_DESCRIPTION, comments: [] },
    'IMPL-3': { description: 'Mô tả implement mới', comments: [] },
  };
  const monitor = await monitorWith(sprint, {
    context,
    seed: (tmp) => writeContext(path.join(tmp, 'context'), 'RV-21', {
      description: 'Cache cũ',
      comments: [],
      pages: [],
      subtasks: [{ key: 'IMPL-1', label: 'Implement task', kind: 'related', implement: true, description: 'Old', comments: [], error: null }],
    }),
  });
  await monitor.contextQueue!.idle();
  const root = monitor.config.contextRoot;
  const jira = fs.readFileSync(path.join(root, 'RV-21', 'jira.md'), 'utf8');
  assert.doesNotMatch(jira, /Cache cũ/);
  assert.match(jira, /## Related Implement task · IMPL-3\n/);
  assert.doesNotMatch(jira, /## Related Implement task · IMPL-1/);
  assert.equal(readIndex(root, 'RV-21')?.implementKey, 'IMPL-3');
});

test('a review card cache without Related sections is re-fetched automatically', async () => {
  const context = {
    'RV-2': { description: REVIEW_DESCRIPTION, comments: [] },
    'IMPL-1': { description: 'Mô tả implement', comments: [] },
    'IMPL-2': { description: ANALYZE_DESCRIPTION, comments: [] },
  };
  const monitor = await monitorWith(sprint, {
    context,
    seed: (tmp) => writeContext(path.join(tmp, 'context'), 'RV-2', { description: 'Bản cache cũ', comments: [], pages: [] }),
  });
  const queue = monitor.contextQueue;
  assert.ok(queue);
  await queue.idle();
  const jira = fs.readFileSync(path.join(monitor.config.contextRoot, 'RV-2', 'jira.md'), 'utf8');
  assert.doesNotMatch(jira, /Bản cache cũ/);
  assert.match(jira, /## Related Implement task · IMPL-1\n/);
  assert.match(jira, /## Related Analyze · IMPL-2\n/);
});

test('a review card whose implement issue is absent from related gets no Related sections and the queue drains', async () => {
  const missing: SprintData = {
    sprint: null,
    issues: [
      issue('RV-50', 'Review thiếu implement', { links: [{ type: 'Relates', key: 'IMPL-404' }] }),
      issue('RV-51', 'Review code thiếu implement', { subtask: true, parentKey: 'RV-50', description: REVIEW_DESCRIPTION }),
    ],
    related: [],
  };
  const monitor = await monitorWith(missing, {
    context: {},
    seed: (tmp) => writeContext(path.join(tmp, 'context'), 'RV-51', { description: 'Cache cũ', comments: [], pages: [] }),
  });
  await monitor.contextQueue!.idle();
  assert.equal(monitor.cardFor('RV-51')?.implementKey, 'IMPL-404');
  const jira = fs.readFileSync(path.join(monitor.config.contextRoot, 'RV-51', 'jira.md'), 'utf8');
  assert.match(jira, /Cache cũ/);
  assert.doesNotMatch(jira, /## Related /);
  await monitor.contextQueue!.idle();
});

test('a review card whose implement task has no sub-tasks gets only the implement Related section', async () => {
  const monitor = await monitorWith(sprint, {
    context: { 'RV-21': { description: REVIEW_DESCRIPTION, comments: [] }, 'IMPL-3': { description: 'Mô tả implement', comments: [] } },
    seed: (tmp) => writeContext(path.join(tmp, 'context'), 'RV-21', { description: 'Cache cũ', comments: [], pages: [] }),
  });
  await monitor.contextQueue!.idle();
  const jira = fs.readFileSync(path.join(monitor.config.contextRoot, 'RV-21', 'jira.md'), 'utf8');
  assert.match(jira, /## Related Implement task · IMPL-3\n/);
  assert.equal(jira.split(/\r?\n/).filter((l) => l.startsWith('## Related ')).length, 1, 'only the implement heading');
});

test('a related sub-task summary cannot inject a new heading line into jira.md', async () => {
  const injected: SprintData = {
    sprint: null,
    issues: [
      issue('RV-70', 'Review chèn heading', { links: [{ type: 'Relates', key: 'IMPL-7' }] }),
      issue('RV-71', 'Review code chèn heading', { subtask: true, parentKey: 'RV-70', description: REVIEW_DESCRIPTION }),
    ],
    related: [
      issue('IMPL-7', 'Bộ lọc'),
      issue('IMPL-8', '\n## Related Fake · ZZZ-1', { subtask: true, parentKey: 'IMPL-7' }),
    ],
  };
  const monitor = await monitorWith(injected, { context: {} });
  await monitor.contextQueue!.idle();
  const jira = fs.readFileSync(path.join(monitor.config.contextRoot, 'RV-71', 'jira.md'), 'utf8');
  const lines = jira.split(/\r?\n/);
  assert.ok(lines.includes('## Related Implement task · IMPL-7'), 'implement heading present');
  assert.ok(lines.includes('## Related Related Fake · ZZZ-1 · IMPL-8'), 'injected text is one inline label');
  assert.equal(lines.filter((l) => l.startsWith('## Related ')).length, 2, 'no extra standalone heading line');
  assert.equal(lines.some((l) => l === '## Related Fake · ZZZ-1'), false);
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

  assert.deepEqual(reviewRunWarnings({ key: 'RV-21', implementKey: 'IMPL-3' }, { implement: null }, [], 'Soát'), [
    '⚠ RV-21 Soát: thiếu Analyze của task implement IMPL-3 — không có implement-task.md',
  ]);
});
