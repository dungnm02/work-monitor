// The board's live state: the Jira sprint, the agent runner, the task context cache, and the last computed board.
import type { ServerResponse } from 'node:http';
import { declPath, declSummary, readDeclarations } from '../../lib/harness-decl.js';
import { appendEvent, readEvents } from '../../lib/events.js';
import { buildBoard, phaseFor, stallInfo, typicalDuration, type BoardEvent, type Card, type RawIssue } from './board/board.ts';
import { descriptionSections, designUrl } from './board/description.ts';
import { blindCounts } from './board/review-comments.ts';
import { tourRisk } from './board/tour.ts';
import { calibration, capacity, daysOffFor, failedOutboxIds as restoredOutboxIds, localDate, timeBadge, weekOf } from './board/time.ts';
import type { Config } from './config.ts';
import { agentDocs } from './docs/agent-docs.ts';
import type { JiraAdapter, OutboxFailure, SprintData } from './jira/index.ts';
import type { AgentCliRegistry } from './ports/agent-cli.ts';
import type { CodeHost } from './ports/code-host.ts';
import type { DocSource } from './ports/doc-source.ts';
import type { Editor } from './ports/editor.ts';
import type { Vcs } from './ports/vcs.ts';
import { listAgents } from './agents/agents.ts';
import { ACTIONS, suggestAction } from './runner/actions.ts';
import { createRunner } from './runner/index.ts';
import { reviewCoverage } from './runner/tour-files.ts';
import { contextDocs, createContextQueue, gatherContext, hasImplementContext, IMPLEMENT_TASK_LABEL, readIndex, type ContextQueue, type ContextStatus } from './context/task-context.ts';

// Column order of the queue: the cards that need a human first, then the rest (done cards are never fetched).
const CONTEXT_ORDER = ['you', 'ai', 'doing'];

const round1 = (h: number) => Math.round(h * 10) / 10;
const statusLabel = (to?: string) => (to === 'done' ? 'Done' : to === 'indeterminate' ? 'In Progress' : to || '?');

// The Vietnamese line shown both as the card's danger flag and in the failure banner.
function failureText(f: OutboxFailure): string {
  if (f.type === 'worklog') return `Log ${round1((f.minutes ?? 0) / 60)}h vào ${f.key} thất bại: ${f.error}`;
  return `Chuyển ${f.key} sang ${statusLabel(f.to)} thất bại: ${f.error}`;
}

export function createMonitor(config: Config, services: { tracker: JiraAdapter; docs: DocSource; agents: AgentCliRegistry; vcs: Vcs; codeHost: CodeHost; editor: Editor }) {
  const adapter = services.tracker;
  const docs = services.docs;
  const agents = services.agents;
  const vcs = services.vcs;
  const codeHost = services.codeHost;
  const editor = services.editor;
  let jira: SprintData = { sprint: null, issues: [] };
  let jiraErrorMessage: string | null = null;
  let lastJson = '';
  let lastState: ReturnType<typeof buildState> | null = null;
  const clients = new Set<ServerResponse>();
  let boardEvents: BoardEvent[] = []; // newest events, so a running row can carry its action's typical duration

  const runnerConfig = config.runner;
  const runner = runnerConfig && createRunner({ config: runnerConfig, agents, vcs, editor, codeHost, docSource: docs, trackerAccess: adapter.agentAccess(), appendEvent: (ev) => appendEvent(ev, config.eventsPath), onChange: () => broadcast(), typicalMsFor: (action) => typicalDuration(boardEvents, action) });

  // Task context cache (task-context.ts): only when the tracker has getIssueContext. Background, one key at a time.
  // The core joins the Jira part with the pages of every link the DocSource can read.
  // A task card caches its phase sub-tasks (the board's phases); a review card caches the linked implement task tree under Related.
  const getIssueContext = adapter.getIssueContext?.bind(adapter);
  const contextQueue: ContextQueue | null = getIssueContext
    ? createContextQueue({
      getContext: (key) => gatherContext({ tracker: { getIssueContext }, docs }, key, contextSubtasksOf(key)),
      root: config.contextRoot,
      onChange: () => broadcast(),
    })
    : null;

  function contextSubtasksOf(key: string) {
    const card = cardFor(key);
    if (!card) return [];
    if (card.type === 'task') return (card.phases || []).map((p) => ({ key: p.key, label: p.label }));
    if (card.type !== 'review' || !card.implementKey) return [];
    const issues = contextIssues();
    const implement = issues.find((i) => i.key === card.implementKey);
    if (!implement) return [];
    const labelOf = (issue: RawIssue) => phaseFor(issue, config.classify)?.label || String(issue.summary || '').replace(/\s+/g, ' ').trim().replace(/^#+\s*/, '') || 'Sub-task';
    const seen = new Set<string>();
    const out: { key: string; label: string; kind: 'related'; implement?: boolean }[] = [];
    for (const s of [
      { key: implement.key, label: IMPLEMENT_TASK_LABEL, kind: 'related' as const, implement: true },
      ...issues.filter((i) => i.parentKey === card.implementKey).map((i) => ({ key: i.key, label: labelOf(i), kind: 'related' as const })),
    ]) {
      if (seen.has(s.key)) continue;
      seen.add(s.key);
      out.push(s);
    }
    return out;
  }

  function state() {
    lastState = buildState();
    return lastState;
  }

  function cardFor(key: string): Card | undefined {
    return (lastState || state()).cards.find((c) => c.key === key);
  }

  // Both lists matter for implement-task context; only jira.issues becomes cards.
  const contextIssues = () => [...(jira.issues || []), ...(jira.related || [])];

  // What a peer code review reads from the sprint besides the PR (docs/13 §5.1 step 4): the review sub-task's
  // What/Why and the linked implement task's Analyze sub-task. Missing parts stay null.
  function implementSectionsOf(issues: RawIssue[], key: string) {
    const analyze = issues.find((i) => i.parentKey === key && phaseFor(i, config.classify)?.id === 'analyze');
    if (!analyze) return null;
    const s = descriptionSections(analyze.description);
    if (!s.what && !s.why && !s.analyze) return null;
    return { key, what: s.what, why: s.why, analyze: s.analyze };
  }

  function reviewInputsOf(key: string) {
    const issues = jira.issues || [];
    const card = cardFor(key);
    const own = issues.find((i) => i.key === key);
    const sections = own ? descriptionSections(own.description) : null;
    return {
      pr: card?.pr ?? null,
      what: sections?.what || null,
      why: sections?.why || null,
      implement: card?.implementKey ? implementSectionsOf(contextIssues(), card.implementKey) : null,
      design: own ? designUrl(own.description, (url) => docs.canRead(url)) : null,
    };
  }

  function contextState(key: string, index: ReturnType<typeof readIndex>) {
    const q: { status: ContextStatus; error?: string } = contextQueue ? contextQueue.status(key) : { status: 'none' };
    // A cache from an earlier run counts as ok while nothing newer is fetching or failed.
    const status = q.status === 'none' && index ? 'ok' : q.status;
    return { status, ...(index && { fetchedAt: index.fetchedAt }), ...(q.error && { error: q.error }) };
  }

  // issue key -> `to` of transitions waiting in the agent outbox (empty for the other adapters).
  function pendingTransitionsOf() {
    return typeof adapter.pendingTransitions === 'function' ? adapter.pendingTransitions() : new Map<string | undefined, string | undefined>();
  }

  // Failed queued Jira writes still worth showing. The adapter drops the ids the user dismissed or retried.
  function outboxFailuresOf(): OutboxFailure[] {
    return adapter.failures?.(readEvents(config.eventsPath) as BoardEvent[]) ?? [];
  }

  // Per harness: whether the board can restrict its permissions, and what the setup agent declared about its own config.
  function harnessInfoOf(decls: ReturnType<typeof readDeclarations>) {
    return Object.fromEntries(agents.names().map((n) => {
      const d = decls[n] || null;
      return [n, { scoped: agents.get(n).capabilities.enforcesGrants, declared: d, summary: d ? declSummary(d) : null }];
    }));
  }

  // A review card runs only the peer review; a task card runs every lean action.
  const cardActions = (c: Card): string[] => (c.type === 'review' ? ['review'] : Object.keys(ACTIONS));

  function buildState() {
    // The JSON boundary: events.jsonl lines are trusted to the shape the board reads (a corrupt line is skipped on read).
    const events = readEvents(config.eventsPath) as BoardEvent[];
    boardEvents = events;
    const board = buildBoard({ ...jira, events, classifyOpts: config.classify, jiraBase: config.jiraBaseUrl, wip: config.wip, confluenceHost: (url) => docs.canRead(url) });
    const failures = adapter.failures?.(events) ?? [];
    const failureRows = failures.map((f) => ({ ...f, text: failureText(f) }));
    const today = localDate(new Date());
    const daysOff = daysOffFor(events, weekOf(today));
    const calib = calibration(board.cards);
    const nowMs = Date.now();
    const queued = pendingTransitionsOf();
    const combined = contextIssues();
    for (const c of board.cards) {
      // Agent mode: a proposal already waiting in the outbox (same issue, same target) shows as queued, not as a proposal.
      const isQueued = (p: { issue: string; to: string }) => queued.get(p.issue) === p.to;
      c.queuedTransitions = (c.proposals || []).filter(isQueued).map(({ issue, label, to }) => ({ issue, label, to }));
      c.proposals = (c.proposals || []).filter((p) => !isQueued(p));
      const index = readIndex(config.contextRoot, c.key);
      // A cached context replaces the BA links (its pages hold them, with their errors); agent docs stay as they are.
      c.docs = (index ? [...contextDocs(index), ...c.docs.filter((d) => !d.href || d.file), ...agentDocs(c, vcs.history.headOf)] : [...c.docs, ...agentDocs(c, vcs.history.headOf)]) as Card['docs'];
      c.context = contextState(c.key, index);
      c.analyzed = c.docs.some((d) => d.file === 'analysis.md');
      // A failed write for this issue (or one of its phase sub-tasks) is a danger flag on the time chip.
      const mine = failureRows.filter((f) => f.key === c.key || c.parentKey === f.key || (c.phases || []).some((p) => p.key === f.key));
      // A linked implement task with no buildable Analyze sections warns, but the review may still run (not on Done cards).
      const noContext = c.type === 'review' && c.column !== 'done' && c.implementKey && !implementSectionsOf(combined, c.implementKey)
        ? [{ id: 'no-implement-context', level: 'warn' as const, text: `Thiếu Analyze của task implement ${c.implementKey}` }]
        : [];
      if (mine.length || noContext.length) c.flags = [...mine.map((f) => ({ id: `jira-failed:${f.id}`, level: 'danger' as const, text: f.text })), ...noContext, ...(c.flags ?? [])];
      c.time = timeBadge(c, { today, daysOff, calib });
      c.stall = stallInfo(c, nowMs, config.stallMin);
      c.actions = cardActions(c);
    }
    const cardsCapacity = capacity(board.cards, { today, daysOff, events, failedIds: restoredOutboxIds(failures, events) });
    let agentRows: ReturnType<typeof listAgents> = [];
    const running = runner ? runner.running() : [];
    if (runner && runnerConfig) {
      agentRows = listAgents(runnerConfig.skillsDir, ACTIONS, runnerConfig.agentsFile, runnerConfig, agents.names());
      const off = new Set(agentRows.filter((a) => !a.enabled).map((a) => a.name));
      const wts = runner.worktreeMap(); // shortcut: one `git worktree list` per state(); cache it if state() gets hot
      for (const c of board.cards) {
        c.worktree = wts.has(c.key);
        c.running = runner.isRunning(c.key);
        c.hasLog = runner.hasLog(c.key, c.cwd);
        c.hasPatch = c.type === 'review' && runner.hasPatch(c.key);
        c.hasComments = c.type === 'review' && runner.hasComments(c.key);
        c.hasTour = c.type === 'review' && runner.hasTour(c.key);
        // Sổ phủ of the tour (docs/13 §5.4 C): the card shows the line, a Done card with a gap only warns.
        const tourDir = c.hasTour ? runner.patchDir(c.key) : null;
        const cover = tourDir ? reviewCoverage(tourDir, runner.patch(c.key), runner.reviewedHead(c.key)?.sha ?? null) : null;
        if (cover) c.coverage = { line: cover.line, complete: cover.complete };
        const tour = c.type === 'review' ? runner.tourOf(c.key) : null;
        if (tour) c.risk = tourRisk(tour.tour, tour.raised);
        // A Done review needs no more rounds: drop its read-only worktree (docs/13 §5.1c). Best effort, logged.
        // Never while its agent still runs: the run's cwd is that worktree.
        if (c.type === 'review' && c.statusCategory === 'done' && !runner.isRunning(c.key)) runner.removeReviewWorktree(c.key);
        c.resumable = runner.resumable(c.key, c.cwd);
        c.suggest = c.column === 'done' || c.running ? null : suggestAction(c);
        if (c.suggest && off.has(ACTIONS[c.suggest]?.skill ?? '')) c.suggest = null;
        const r = running.find((x) => x.key === c.key);
        c.silent = !!(r && r.silent);
        c.lastOutputAt = r ? r.lastOutputAt : null;
        if (r) c.progress = { action: r.action, harness: r.harness, startedAt: r.startedAt, steps: r.steps, typicalMs: r.typicalMs };
      }
    }
    return {
      ...board,
      capacity: cardsCapacity,
      jira: { adapter: adapter.name, error: jiraErrorMessage, ...(adapter.syncState ? adapter.syncState() : {}), failed: failureRows.length, failures: failureRows, context: !!contextQueue },
      runner: runner && runnerConfig
        ? { enabled: true, repo: runnerConfig.repo, harness: runnerConfig.harness, reviewHarness: runnerConfig.reviewHarness, codeHost: config.codeHost, harnesses: agents.names(), harnessInfo: harnessInfoOf(readDeclarations(declPath())), actions: Object.entries(ACTIONS).map(([id, a]) => ({ id, label: a.label, skill: a.skill })), agents: agentRows, running }
        : { enabled: false as const },
      blindReview: blindCounts(events),
      generatedAt: new Date().toISOString(),
    };
  }

  function broadcast(force = false) {
    const s = state();
    const json = JSON.stringify({ ...s, generatedAt: undefined });
    if (!force && json === lastJson) return;
    lastJson = json;
    const msg = `data: ${JSON.stringify(s)}\n\n`;
    for (const res of clients) res.write(msg);
  }

  // After a good sprint: queue every open card without a cached context. Queuing only starts work in the background.
  function queueContext() {
    if (!contextQueue) return;
    const rank = (c: Card) => (CONTEXT_ORDER.includes(c.column) ? CONTEXT_ORDER.indexOf(c.column) : CONTEXT_ORDER.length);
    const cards = state().cards.filter((c) => c.column !== 'done').sort((a, b) => rank(a) - rank(b));
    for (const c of cards) {
      const index = readIndex(config.contextRoot, c.key);
      if (!index) { contextQueue.enqueue(c.key); continue; } // enqueue refuses keys already queued or failed
      // A review cache from before the Related tree existed: re-fetch once when the implement tree is now resolvable.
      if (c.type !== 'review' || !c.implementKey) continue;
      if (contextSubtasksOf(c.key).length === 0) continue;
      if (!hasImplementContext(index, c.implementKey)) contextQueue.enqueue(c.key);
    }
  }

  async function pollJira() {
    try {
      jira = await adapter.getSprint();
      jiraErrorMessage = null;
    } catch (e) {
      jiraErrorMessage = e instanceof Error ? e.message : String(e); // keep the last good sprint on screen
    }
    if (!jiraErrorMessage) {
      try { queueContext(); } catch (e) { console.error('queueContext failed:', e); }
    }
    try {
      broadcast();
    } catch (e) {
      console.error('broadcast failed:', e); // a throw here must not become an unhandled rejection
    }
  }

  return {
    config,
    adapter,
    vcs,
    codeHost,
    contextQueue,
    clients,
    state,
    cardFor,
    reviewInputs: reviewInputsOf,
    broadcast,
    pollJira,
    pendingTransitions: pendingTransitionsOf,
    outboxFailures: outboxFailuresOf,
    // Outbox ids a failed worklog event must not subtract from the draft (dismissed ones stay restored).
    failedOutboxIds: () => restoredOutboxIds(outboxFailuresOf(), readEvents(config.eventsPath) as BoardEvent[]),
    jiraError: () => jiraErrorMessage,
    // The runner with its config and the CLI registry, or null when RUNNER_REPO is not set (the runner routes answer 400 then).
    agentRunner: () => (runner && runnerConfig ? { runner, config: runnerConfig, agents } : null),
  };
}

export type Monitor = ReturnType<typeof createMonitor>;

// Peer review warnings: the existing description warnings plus a missing linked implement task's Analyze sections.
export function reviewRunWarnings(card: Pick<Card, 'key' | 'implementKey'>, peer: { implement?: unknown } | null, warnings: readonly string[] = [], label: string = ACTIONS.review?.label ?? 'review'): string[] {
  const out = [...warnings];
  if (peer && card.implementKey && !peer.implement) {
    out.push(`⚠ ${card.key} ${label}: thiếu Analyze của task implement ${card.implementKey} — không có implement-task.md`);
  }
  return out;
}
