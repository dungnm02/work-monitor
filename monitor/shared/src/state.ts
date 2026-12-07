// Schemas for GET /api/state and the SSE stream. Field types follow monitor/server/src/board/board.ts (buildBoard) and server.js (state()).
// Objects are .passthrough(): a field the server adds later must not blank the board. Fields the server may omit are optional.
import { z } from 'zod';

const hours = z.number().nullish();

// One warning shown on a card's time chip and in its tooltip.
export const FlagSchema = z
  .object({ id: z.string(), level: z.enum(['plain', 'info', 'warn', 'danger']), text: z.string() })
  .passthrough();
export type Flag = z.infer<typeof FlagSchema>;

// One worklog of the current user on Jira: `started` keeps Jira's offset, minutes logged, optional comment.
export const MyWorklogSchema = z.object({ started: z.string(), minutes: z.number(), comment: z.string().nullish() });
export type MyWorklog = z.infer<typeof MyWorklogSchema>;

export const PhaseSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    key: z.string(),
    title: z.string().nullish(),
    statusCategory: z.string(),
    url: z.string().nullish(),
    oe: hours,
    remaining: hours,
    logged: hours,
    // The user's Jira worklogs since Monday: what the draft already subtracts.
    myWorklogs: z.array(MyWorklogSchema).nullish(),
  })
  .passthrough();
export type Phase = z.infer<typeof PhaseSchema>;

export const ProposalSchema = z.object({ issue: z.string(), label: z.string(), to: z.string() }).passthrough();
export type Proposal = z.infer<typeof ProposalSchema>;

// A description field a due sub-task is missing (docs/13 §3): warn still runs, block does not.
export const MissingItemSchema = z.object({ field: z.string(), level: z.enum(['warn', 'block']), reason: z.string() });
export type MissingItem = z.infer<typeof MissingItemSchema>;

// One due sub-task of a card whose description misses fields.
export const MissingSchema = z.object({ issue: z.string(), label: z.string(), url: z.string().nullish(), items: z.array(MissingItemSchema) });
export type Missing = z.infer<typeof MissingSchema>;

// Agent docs are files (open in the doc dialog); Jira/Confluence links are external (http(s) only, checked by the UI).
// source 'context' marks a cached task-context file (file under context/); its href is the original page, or null.
// stale (agent docs only, server.js): the reason a based-on input changed since this doc was written (docs/09 §2.7).
export const DocLinkSchema = z.union([
  z.object({ label: z.string(), file: z.string(), href: z.string().nullish(), source: z.literal('context').optional(), error: z.string().optional(), stale: z.string().optional() }).passthrough(),
  z.object({ label: z.string(), href: z.string(), source: z.literal('context').optional(), error: z.string().optional(), stale: z.string().optional() }).passthrough(),
]);
export type DocLink = z.infer<typeof DocLinkSchema>;

export const TimeBadgeSchema = z
  .object({
    text: z.string(),
    label: z.string(),
    level: z.string(),
    flags: z.array(FlagSchema),
  })
  .passthrough()
  .nullable();

export const StallSchema = z.object({ minutes: z.number() }).passthrough().nullable();

// One progress.jsonl line (agent appends while a run goes): the numbered skill step and when the runner first saw it.
export const RunStepSchema = z.object({ step: z.number(), of: z.number(), label: z.string(), at: z.string() }).passthrough();
export type RunStep = z.infer<typeof RunStepSchema>;

// Live progress of a running card: the steps reached and the action's typical duration (null = unknown).
export const RunProgressSchema = z
  .object({
    action: z.string(),
    harness: z.string().nullish(),
    startedAt: z.string(),
    steps: z.array(RunStepSchema),
    typicalMs: z.number().nullable(),
  })
  .passthrough();
export type RunProgress = z.infer<typeof RunProgressSchema>;

// The newest run-end of a card: outcome, last step reached, the failure reason/hint, and the status line's next/output.
export const LastRunSchema = z
  .object({
    action: z.string(),
    harness: z.string().nullish(),
    startedAt: z.string().nullish(),
    endedAt: z.string(),
    outcome: z.string(),
    steps: z.object({ step: z.number(), of: z.number() }).nullable(),
    reason: z.string().optional(),
    hint: z.string().optional(),
    next: z.string().nullish(),
    output: z.string().nullish(),
  })
  .passthrough();
export type LastRun = z.infer<typeof LastRunSchema>;

// A card parked outside the WIP count while it waits for someone else: the reason shown and since when.
export const WaitingSchema = z.object({ reason: z.string(), since: z.string() }).passthrough();
export type Waiting = z.infer<typeof WaitingSchema>;

export const CardSchema = z
  .object({
    key: z.string(),
    title: z.string(),
    type: z.string().nullish(),
    column: z.string(),
    reason: z.string().nullish(),
    // Set while the card waits for someone else (a skill's waiting-others status or the board's wait event).
    waiting: WaitingSchema.nullish(),
    step: z.string().nullish(),
    stepLabel: z.string().nullish(),
    // Action ids this card may run (server.js). A card without the list shows every action.
    actions: z.array(z.string()).optional(),
    // Review cards only: what is reviewed (design page or PR code), and the parent Task Review.
    reviewKind: z.enum(['design', 'code']).nullish(),
    parentKey: z.string().nullish(),
    // Review cards only: the task this review is for, from its first relates-to link (docs/13 §4); null without one.
    implementKey: z.string().nullish(),
    // Review cards only: the pull-request link in the review sub-task's PR section (docs/13 §5.1); null without one.
    pr: z.string().nullish(),
    // Warnings for the card: the board's own (docs/13 §4) and failed Jira writes; the time chip shows them.
    flags: z.array(FlagSchema).optional(),
    // Due sub-tasks whose description misses a required field (docs/13 §3). [] / absent = nothing missing.
    missing: z.array(MissingSchema).optional(),
    phases: z.array(PhaseSchema),
    // The task's own status on Jira (the parent in the transition dialog).
    statusCategory: z.enum(['new', 'indeterminate', 'done']).optional(),
    phase: z.string().nullish(),
    phaseHint: z.string().nullish(),
    proposals: z.array(ProposalSchema).optional(),
    queuedTransitions: z.array(ProposalSchema).optional(),
    next: z.string().nullish(),
    skill: z.string().nullish(),
    mode: z.string().nullish(),
    findings: z.unknown().optional(),
    size: z.string().nullish(),
    urgent: z.boolean().optional(),
    blocked: z.boolean().optional(),
    since: z.string().nullish(),
    repo: z.string().nullish(),
    url: z.string().nullish(),
    docs: z.array(DocLinkSchema),
    cwd: z.string().nullish(),
    oe: hours,
    remaining: hours,
    logged: hours,
    loggedTotal: hours,
    // The user's Jira worklogs since Monday on this card itself (its phases carry their own).
    myWorklogs: z.array(MyWorklogSchema).nullish(),
    due: z.string().nullish(),
    start: z.string().nullish(),
    analyzerSize: z.string().nullish(),
    analyzed: z.boolean().optional(),
    time: TimeBadgeSchema.optional(),
    stall: StallSchema.optional(),
    // Set only when a runner is configured (server.js state()).
    worktree: z.boolean().optional(),
    running: z.boolean().optional(),
    silent: z.boolean().optional(),
    lastOutputAt: z.string().nullish(),
    hasLog: z.boolean().optional(),
    // A review card whose .agent-work/<KEY>/diff.patch exists in the runner repo (no worktree).
    hasPatch: z.boolean().optional(),
    // A review card whose .agent-work/<KEY>/suggested-comments.json exists (docs/13 §5.1b).
    hasComments: z.boolean().optional(),
    // A review card whose .agent-work/<KEY>/tour.json exists (docs/13 §5.4 A).
    hasTour: z.boolean().optional(),
    // A review card with a tour: its coverage line and whether every hunk is handled (docs/13 §5.4 C).
    coverage: z.object({ line: z.string(), complete: z.boolean() }).optional(),
    // A review card with a tour: its risk queue numbers (docs/13 §5.4 R8); minutes is a rough estimate.
    risk: z.object({ red: z.number(), hunks: z.number(), minutes: z.number() }).optional(),
    resumable: z.array(z.string()).nullish(),
    suggest: z.string().nullish(),
    // Task context cache (server.js buildState): status of the last fetch for this key.
    context: z
      .object({ status: z.enum(['none', 'fetching', 'ok', 'error']), fetchedAt: z.string().optional(), error: z.string().optional() })
      .optional(),
    // While a run is going: its progress.jsonl steps and the action's typical duration.
    progress: RunProgressSchema.optional(),
    // The newest run-end of this card; null when it never ran.
    lastRun: LastRunSchema.nullish(),
  })
  .passthrough();
export type Card = z.infer<typeof CardSchema>;

export const ColumnSchema = z.string();

export const WipSchema = z
  .object({
    slots: z.number(),
    reviews: z.number(),
    limit: z.number(),
    reviewLimit: z.number(),
    over: z.boolean(),
  })
  .passthrough();
export type Wip = z.infer<typeof WipSchema>;

export const CapacitySchema = z
  .object({
    week: z.string(),
    daysOff: z.array(z.string()),
    hours: z.number(),
    committed: z.number(),
    logged: z.number(),
    remaining: z.number(),
    left: z.number(),
    warnings: z.array(z.string()),
  })
  .passthrough();
export type Capacity = z.infer<typeof CapacitySchema>;

export const SprintSchema = z
  .object({ name: z.string(), start: z.string().nullish(), end: z.string().nullish() })
  .passthrough()
  .nullable();

// A failed queued Jira write (agent outbox), as the board shows it in the banner (text) and on the card flag.
export const OutboxFailureSchema = z
  .object({
    id: z.string(),
    key: z.string(),
    type: z.enum(['worklog', 'transition']),
    minutes: z.number().nullish(),
    to: z.string().nullish(),
    error: z.string(),
    at: z.string(),
    text: z.string(),
  })
  .passthrough();
export type OutboxFailure = z.infer<typeof OutboxFailureSchema>;

export const JiraInfoSchema = z
  .object({
    adapter: z.string(),
    error: z.string().nullable(),
    context: z.boolean().optional(),
    // Failed queued Jira writes (agent outbox): shown on the cards and in the banner until retried or dismissed.
    failed: z.number().optional(),
    failures: z.array(OutboxFailureSchema).optional(),
  })
  .passthrough();
export type JiraInfo = z.infer<typeof JiraInfoSchema>;

export const AgentSchema = z
  .object({
    name: z.string(),
    description: z.string().nullish(),
    actions: z.array(z.string()),
    review: z.boolean(),
    enabled: z.boolean().optional(),
    harness: z.string().nullish(),
    model: z.string().nullish(),
    agent: z.string().nullish(),
    defaultHarness: z.string().nullish(),
  })
  .passthrough();
export type Agent = z.infer<typeof AgentSchema>;

export const RunningSchema = z
  .object({
    key: z.string(),
    action: z.string(),
    harness: z.string().nullish(),
    startedAt: z.string(),
    lastOutputAt: z.string(),
    silent: z.boolean(),
    // progress.jsonl steps read so far and the action's median duration of recent successful runs.
    steps: z.array(RunStepSchema).optional(),
    typicalMs: z.number().nullable().optional(),
  })
  .passthrough();
export type Running = z.infer<typeof RunningSchema>;

export const RunnerInfoSchema = z.union([
  z.object({ enabled: z.literal(false) }).passthrough(),
  z
    .object({
      enabled: z.literal(true),
      repo: z.string().nullish(),
      harness: z.string().nullish(),
      reviewHarness: z.string().nullish(),
      // CODE_HOST: 'gh' can read a PR link, 'none' falls back to a hand-typed branch (docs/13 §5.1 step 5).
      codeHost: z.string().optional(),
      harnesses: z.array(z.string()).optional(),
      harnessInfo: z.record(z.string(), z.unknown()).optional(),
      actions: z.array(z.object({ id: z.string(), label: z.string(), skill: z.string() }).passthrough()).optional(),
      agents: z.array(AgentSchema).optional(),
      running: z.array(RunningSchema).optional(),
    })
    .passthrough(),
]);
export type RunnerInfo = z.infer<typeof RunnerInfoSchema>;

export const BoardStateSchema = z
  .object({
    sprint: SprintSchema,
    columns: z.array(ColumnSchema),
    cards: z.array(CardSchema),
    wip: WipSchema,
    capacity: CapacitySchema.optional(),
    jira: JiraInfoSchema.optional(),
    runner: RunnerInfoSchema.optional(),
    // Blind reviews (docs/13 §5.4 B): blind = reveals that did not skip, total = all reveals on the events log.
    blindReview: z.object({ blind: z.number(), total: z.number() }).optional(),
    generatedAt: z.string().optional(),
  })
  .passthrough();
export type BoardState = z.infer<typeof BoardStateSchema>;
