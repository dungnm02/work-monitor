// Pure board logic: Jira issues + local events -> kanban columns, WIP rules, priority.
import fs from 'node:fs';
import path from 'node:path';
import type { Card, DocLink, Flag, Phase, Proposal, Wip } from '../../../shared/src/state.ts';
import { taskKeyFromBranch } from '../../../lib/task-key.js';
import { ACTIONS } from '../runner/actions.ts';
import { descriptionSections, missingFields, pullRequestUrl, type Missing, type SubtaskKind } from './description.ts';

export { taskKeyFromBranch };

export type Column = 'todo' | 'ai' | 'you' | 'doing' | 'done';
export type { Card };

export const COLUMNS: Column[] = ['todo', 'ai', 'you', 'doing', 'done'];
const WIP_COLUMNS = new Set<string>(['ai', 'you', 'doing']);

export type StatusCategory = 'new' | 'indeterminate' | 'done';

// A Jira issue link as the board reads it: the link type name ("Relates") and the key of the other issue.
export interface IssueLink {
  type: string;
  key: string;
}

// One worklog of the current user, as Jira returns it: `started` keeps Jira's offset.
export interface MyWorklog {
  started: string;
  minutes: number;
  comment?: string;
}

// Raw issue from a Jira adapter (jira/index.ts): time fields in seconds, dates 'YYYY-MM-DD'.
export interface RawIssue {
  key: string;
  summary: string;
  subtask?: boolean;
  statusCategory: StatusCategory;
  parentKey?: string | null;
  url?: string | null;
  description?: unknown; // string (wiki) or ADF object
  links?: IssueLink[]; // absent = []
  oe?: number | null;
  remaining?: number | null;
  logged?: number | null;
  loggedTotal?: number | null;
  due?: string | null;
  start?: string | null;
  // The current user's worklogs since Monday (local): Jira is the source of truth for what is already logged.
  myWorklogs?: MyWorklog[] | null;
}

export interface Sprint {
  name: string;
  start?: string | null;
  end?: string | null;
}

export interface PhaseDef {
  id: string;
  label: string;
  re: RegExp;
}

export interface ClassifyOpts {
  reviewRegex: RegExp;
  parentReviewRegex?: RegExp;
  excludeRegex: RegExp;
  phases?: PhaseDef[];
}

export interface WipConfig {
  limit: number;
  reviewLimit: number;
}

// The status line an agent writes (status.jsonl), as the events carry it.
export interface BoardStatus {
  status?: string;
  step?: string | null;
  next?: string | null;
  output?: string | null;
  skill?: string | null;
  mode?: string | null;
  target?: string | null;
  note?: string | null;
  size?: string | null;
  findings?: unknown;
}

// One progress.jsonl line on a run-end event: the numbered step, its mode's step count, the label, first-seen time.
export interface BoardProgressStep {
  step: number;
  of: number;
  label?: string;
  at?: string;
}

// One line of events.jsonl (hook events, runner run-start / run-end, manual moves).
export interface BoardEvent {
  event: string;
  task: string;
  ts: string;
  root?: string;
  cwd?: string;
  repo?: string;
  status?: BoardStatus | null;
  statusMtime?: string;
  action?: string;
  harness?: string;
  permission?: boolean;
  message?: string;
  timedOut?: boolean;
  canceled?: boolean;
  exitCode?: number | null;
  limit?: { resets?: string | null } | null;
  steps?: BoardProgressStep[];
  failReason?: string;
  failHint?: string;
  column?: string;
  // wait: true marks the card waiting (reason shown, frees a WIP slot); false clears it.
  on?: boolean;
  reason?: string;
  // Outbox lines: the queued write, the line's failure event and a retry relation.
  id?: string;
  newId?: string;
  outboxId?: string;
  [field: string]: unknown; // other fields of the line are not read by the board
}

// An event line as columnFromEvent reads it: only the event name is required.
type EventLike = Pick<BoardEvent, 'event'> & Partial<BoardEvent>;

interface StatusFields {
  step: string | null;
  next: string | null;
  skill: string | null;
  mode: string | null;
  target: string | null;
  findings: unknown;
  size: string | null;
}

// A card waiting for someone else: why, and since when. It keeps its column but frees a WIP slot.
export interface Waiting {
  reason: string;
  since: string;
  [field: string]: unknown;
}

// What an event implies for its card: the column, the reason shown, and the status fields it carried.
// waiting: undefined inherits the previous value; null clears it; an object sets it.
export interface Implied extends Partial<StatusFields> {
  column: string;
  reason: string;
  urgent?: boolean;
  blocked?: boolean;
  stepAt?: string;
  waiting?: Waiting | null;
}

type TaskState = Implied & { ts: string; repo?: string | null };

// What the card shows about its newest run-end: outcome, the last step reached, and the status line's next/output.
interface RunEndState {
  action: string;
  harness: string | null;
  startedAt: string | null;
  endedAt: string;
  outcome: string;
  steps: { step: number; of: number } | null;
  reason?: string;
  hint?: string;
  next: string | null;
  output: string | null;
  [field: string]: unknown;
}

interface RunStart {
  action?: string;
  harness?: string;
  ts: string;
}

export interface Board {
  sprint: Sprint | null;
  columns: Column[];
  cards: Card[];
  wip: Wip;
}

interface PhaseSub {
  phase: PhaseDef;
  issue: RawIssue;
}

// One due sub-task whose description misses fields; items [] means the sub-task is complete.
interface MissingEntry {
  issue: string;
  label: string;
  url: string | null;
  items: Missing[];
}

type HoursFn = (s: number | null | undefined) => number | null;

const PARENT_REVIEW_RE = /^review/i;
export const DEFAULT_CLASSIFY: ClassifyOpts & { parentReviewRegex: RegExp } = { reviewRegex: /\breview\b/i, parentReviewRegex: PARENT_REVIEW_RE, excludeRegex: /fix/i };
// Shown on a review card whose relates-to link is missing (docs/13 §4): the card stays, the warning says why.
const NO_IMPLEMENT_LINK: Flag = { id: 'no-implement-link', level: 'warn', text: 'Thiếu liên kết relates to tới task implement' };

// Company sub-tasks of a Task Implement, in workflow order. Override with JIRA_PHASES (see parsePhases).
const PHASES: PhaseDef[] = [
  { id: 'analyze', label: 'Analyze', re: /analy[sz]/i },
  { id: 'design', label: 'Design', re: /design/i },
  { id: 'implement', label: 'Implement', re: /implement/i },
  { id: 'selftest', label: 'Self test', re: /self[\s-]?test|integrat/i },
];
// Workflow step (docs/03-workflow-rebuild.md) -> the phase it works in.
const STEP_PHASE: Record<string, string> = {
  P1: 'analyze', P2: 'analyze',
  P3: 'design', P4: 'design',
  P7: 'implement', P8: 'implement', P9: 'implement',
  P10: 'selftest',
};
// Action the runner started (run-start event) -> the phase it works in. Used when it is newer than the step.
// `review` has no entry: it works in whatever phase the step is in.
const ACTION_PHASE: Record<string, string> = {
  analyze: 'analyze', options: 'design', design: 'design',
  plan: 'implement', implement: 'implement',
  'test-checklist': 'selftest',
};
// Short Vietnamese names of the steps, shown on the card.
const STEP_LABELS: Record<string, string> = {
  P1: 'Nhận yêu cầu', P2: 'Duyệt phân tích', P3: 'Chọn phương án', P4: 'Duyệt design',
  P7: 'Duyệt plan logic', P8: 'Duyệt diff + finding', P9: 'Chạy với BE thật',
  P10: 'Self test', P14: 'Duyệt worklog', R1: 'Duyệt design + checklist', R2: 'Quyết định design', R3: 'Duyệt PR + finding',
  R4: 'Chạy thử local', R5: 'Quyết định PR',
};

// JIRA_PHASES="Analyze=analy[sz];Design=design" -> [{ id, label, re }]. Throws on a bad entry or regex.
function parsePhases(text: unknown): PhaseDef[] {
  const out: PhaseDef[] = [];
  for (const part of String(text).split(';')) {
    if (!part.trim()) continue;
    const eq = part.indexOf('=');
    const label = eq < 0 ? '' : part.slice(0, eq).trim();
    const src = eq < 0 ? '' : part.slice(eq + 1).trim();
    const id = label.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!label || !src || !id) throw new Error(`phase entry needs Label=regex: "${part.trim()}"`);
    let re: RegExp;
    try { re = new RegExp(src, 'i'); } catch (e) { throw new Error(`bad regex for ${label}: ${(e as Error).message}`); }
    out.push({ id, label, re });
  }
  if (!out.length) throw new Error('no phases given');
  return out;
}

// A sub-task that is neither a review nor excluded, and whose summary matches a phase -> that phase (else null).
function phaseFor(issue: RawIssue, opts: ClassifyOpts = DEFAULT_CLASSIFY): PhaseDef | null {
  if (!issue.subtask) return null;
  const summary = issue.summary || '';
  if (opts.excludeRegex.test(summary) || opts.reviewRegex.test(summary)) return null;
  return (opts.phases || PHASES).find((p) => p.re.test(summary)) || null;
}

// -> 'task' | 'review' | null (not shown on the board)
function classify(issue: RawIssue, opts: ClassifyOpts = DEFAULT_CLASSIFY): 'task' | 'review' | null {
  const excluded = opts.excludeRegex.test(issue.summary);
  if (issue.subtask) {
    // Review sub-tasks are always cards, also while To Do (they have their own flow, not the author's phases).
    // Phase sub-tasks (Analyze, Design...) are not cards: buildBoard attaches them to their parent.
    const isReview = opts.reviewRegex.test(issue.summary) && !excluded;
    return isReview ? 'review' : null;
  }
  // Parent "Task Review" is just a container; parent "Task Implement" is the main card.
  // Container = title starts with "Review" (WM-10 — "review" mid-title is a normal task).
  const parentReviewRegex = opts.parentReviewRegex || PARENT_REVIEW_RE;
  return parentReviewRegex.test(issue.summary) && !excluded ? null : 'task';
}

// The implement task a review sub-task reviews: the first relates-to link on its Task Review parent container.
// Only that parent carries the link in Jira; the sub-task's own links are never read.
function implementKeyOf(issue: RawIssue, parent?: RawIssue | null, opts?: Pick<ClassifyOpts, 'parentReviewRegex'>): string | null {
  if (!parent || parent.subtask || !(opts?.parentReviewRegex || PARENT_REVIEW_RE).test(parent.summary)) return null;
  const skip = new Set([issue.key, parent.key]);
  return (parent.links || []).find((l) => /relat/i.test(l.type) && !skip.has(l.key))?.key || null;
}

// events.jsonl lines written before the neutral events (docs/07 section 4): Claude hook names -> neutral names.
const LEGACY_EVENTS: Record<string, string> = { UserPromptSubmit: 'prompt', Notification: 'waiting', Stop: 'stop' };

// The action's button label (Phân tích, Code…) for card text; an unknown id is shown as it is.
const actionLabel = (action: string | undefined): string => ACTIONS[action ?? '']?.label ?? action ?? '';

// Map one local event to the column it implies. Returns null when the event does not move the card.
function columnFromEvent(ev: EventLike): Implied | null {
  switch (LEGACY_EVENTS[ev.event] || ev.event) {
    case 'prompt':
      return { column: 'ai', reason: 'AI đang chạy', waiting: null };
    case 'waiting': {
      const permission = ev.permission !== undefined ? !!ev.permission : /permission|quyền/i.test(ev.message || '');
      return { column: 'you', reason: permission ? 'AI đang xin quyền' : 'AI đang chờ bạn', urgent: permission };
    }
    case 'stop':
      return fromStatus(ev);
    case 'run-start':
      return { column: 'ai', reason: `▶ ${actionLabel(ev.action)} · ${ev.harness}`, waiting: null };
    case 'run-end':
      if (ev.status && ev.status.status) return fromStatus(ev);
      if (ev.timedOut) return { column: 'you', reason: `Quá thời gian — đã dừng ${actionLabel(ev.action)}`, blocked: true };
      if (ev.canceled) return { column: 'you', reason: `Đã huỷ ${actionLabel(ev.action)}` };
      if (ev.exitCode === 0) return { column: 'you', reason: `${actionLabel(ev.action)} xong (không có status) — xem Tiến độ` };
      if (ev.limit) return { column: 'you', reason: `Hết quota harness — ${ev.limit.resets ? `reset ${ev.limit.resets}` : 'thử lại sau'}` };
      return { column: 'you', reason: `Agent lỗi (exit ${ev.exitCode}) — xem Tiến độ`, blocked: true };
    case 'move': {
      const column = ev.column as string;
      // Old events.jsonl still holds moves to the removed column: park the card waiting instead of failing.
      if (column === 'others') return { column: 'doing', reason: 'Chờ người khác', waiting: { reason: 'Chờ người khác', since: ev.ts || '' } };
      return { column, reason: 'Bạn chuyển tay', ...((column === 'done' || column === 'todo') && { waiting: null }) };
    }
    default:
      return null;
  }
}

// A Stop event may carry the skill's status line (written during this run).
function fromStatus(ev: EventLike): Implied {
  const s = ev.status;
  if (!s || !s.status) return { column: 'you', reason: 'AI đã dừng', waiting: null };
  const base = statusFields(s);
  switch (s.status) {
    case 'waiting-others': {
      const reason = s.next || 'Chờ người khác';
      return { ...base, column: 'doing', reason, waiting: { reason, since: ev.ts || '' } };
    }
    case 'blocked':
    case 'failed':
      return { ...base, column: 'you', reason: s.note || s.next || 'Bị kẹt', blocked: true, waiting: null };
    default: // done | needs-human
      return { ...base, column: 'you', reason: s.next || 'AI đã xong', waiting: null };
  }
}

// Display fields of a status line. Agents write free text; only accept step codes from the rebuild doc (P7, R3, X6...).
function statusFields(s: BoardStatus): StatusFields {
  const step = /^[PRX]\d{1,2}$/.test(s.step || '') ? (s.step as string) : null;
  const target = typeof s.target === 'string' ? s.target : null; // reviewer: design | plan | code
  return { step, next: s.next || null, skill: s.skill || null, mode: s.mode || null, target, findings: s.findings || null, size: s.size || null };
}

// The last step the run-end's progress list holds (ordered by step), with its mode's step count.
function lastStepOf(steps: BoardProgressStep[] | undefined): { step: number; of: number } | null {
  if (!Array.isArray(steps)) return null;
  let best: { step: number; of: number } | null = null;
  for (const s of steps) {
    const step = Number(s?.step);
    const of = Number(s?.of);
    if (!Number.isInteger(step) || !Number.isInteger(of) || step < 1 || of < step) continue;
    if (!best || step >= best.step) best = { step, of };
  }
  return best;
}

// One run-end event -> the card's lastRun. A status line wins; failReason covers a failed run without one.
function runEndState(ev: BoardEvent, start: RunStart | undefined): RunEndState {
  const status = ev.status && ev.status.status ? ev.status : null;
  const outcome = status?.status || (ev.failReason ? 'failed' : ev.canceled ? 'canceled' : ev.exitCode === 0 ? 'done' : 'failed');
  return {
    action: ev.action || start?.action || '',
    harness: ev.harness || start?.harness || null,
    startedAt: start?.ts ?? null,
    endedAt: ev.ts,
    outcome,
    steps: lastStepOf(ev.steps),
    ...(ev.failReason ? { reason: ev.failReason } : {}),
    ...(ev.failHint ? { hint: ev.failHint } : {}),
    next: status?.next || null,
    output: status?.output || null,
  };
}

// Interactive session that stays "AI đang chạy" after its last prompt for stallMin minutes -> { minutes }, else null.
// Only a hook prompt counts: runner runs ('▶ …') have their own silence warning, and a manual move to 'ai' is not a prompt.
function stallInfo(card: { column?: string; reason?: string | null; since?: string | null } | null | undefined, nowMs: number, stallMin: number): { minutes: number } | null {
  if (!card || card.column !== 'ai' || card.reason !== 'AI đang chạy' || !card.since) return null;
  const since = Date.parse(card.since);
  if (!Number.isFinite(since)) return null;
  const minutes = (nowMs - since) / 60000;
  return minutes >= stallMin ? { minutes: Math.floor(minutes) } : null;
}

// Median duration of an action's last 10 successful runs (exit 0, not canceled / timed out), pairing each
// run-end with the run-start of the same task. Fewer than 3 samples -> null (too noisy to show).
function typicalDuration(events: BoardEvent[], action: string): number | null {
  const starts = new Map<string, { ts: string; action?: string }>(); // task -> its latest run-start
  const samples: number[] = [];
  for (const ev of events) {
    if (!ev || !ev.task || !ev.ts) continue;
    if (ev.event === 'run-start') {
      starts.set(ev.task, { ts: ev.ts, action: ev.action });
      continue;
    }
    if (ev.event !== 'run-end' || ev.action !== action) continue;
    const start = starts.get(ev.task);
    starts.delete(ev.task); // one run-end per run-start
    if (!start || start.action !== action || ev.canceled || ev.timedOut || ev.exitCode !== 0) continue;
    const ms = Date.parse(ev.ts) - Date.parse(start.ts);
    if (Number.isFinite(ms) && ms >= 0) samples.push(ms);
  }
  if (samples.length < 3) return null;
  const last = samples.slice(-10).sort((a, b) => a - b);
  const mid = Math.floor(last.length / 2);
  return Math.round(last.length % 2 ? last[mid]! : (last[mid - 1]! + last[mid]!) / 2);
}

interface BuildBoardInput {
  sprint: Sprint | null;
  issues: RawIssue[];
  events: BoardEvent[];
  classifyOpts?: ClassifyOpts;
  jiraBase?: string | null;
  wip?: WipConfig;
  // DocSource.canRead: a Design link must be a page the configured DocSource can read (docs/13 §3). Injected, so board/ stays I/O-free.
  confluenceHost?: (url: string) => boolean;
}

function buildBoard({ sprint, issues, events, classifyOpts, jiraBase, wip = { limit: 2, reviewLimit: 1 }, confluenceHost }: BuildBoardInput): Board {
  const opts = classifyOpts || DEFAULT_CLASSIFY;
  const phaseDefs = opts.phases || PHASES;
  const phaseSubs = new Map<string, PhaseSub[]>(); // parentKey -> [{ phase, issue }]: phase sub-tasks, attached to their card below
  for (const issue of issues) {
    const phase = issue.parentKey && phaseFor(issue, opts);
    if (!phase || !issue.parentKey) continue;
    if (!phaseSubs.has(issue.parentKey)) phaseSubs.set(issue.parentKey, []);
    phaseSubs.get(issue.parentKey)?.push({ phase, issue });
  }
  const lastByTask = new Map<string, TaskState>();
  const lastPrompt = new Map<string, string>();
  const lastCwd = new Map<string, string>();
  const lastStatus = new Map<string, { fields: StatusFields; mtime: string }>(); // task -> newest status line seen, for Stops / run-ends without one
  const lastRun = new Map<string, RunStart>(); // task -> newest run-start (the action the runner started)
  const lastRunEnd = new Map<string, RunEndState>(); // task -> newest run-end, for the card's lastRun
  const ranPlan = new Set<string>(); // tasks with a run-start of plan: the design was accepted before planning
  // shortcut: events carry only the last status line of a run, so a chained run can miss the size; upgrade by reading status.jsonl.
  const analyzerSize = new Map<string, { size: string; mtime: string }>(); // task -> from requirement-analyzer, kept after later skills
  for (let ev of events) {
    if (!ev || !ev.task || !ev.ts) continue;
    if (LEGACY_EVENTS[ev.event]) ev = { ...ev, event: LEGACY_EVENTS[ev.event] as string };
    const root = ev.root || ev.cwd; // repo root holds .agent-work; old hook events only have cwd
    if (root) lastCwd.set(ev.task, root);
    if (ev.event === 'prompt' || ev.event === 'run-start') lastPrompt.set(ev.task, ev.ts);
    if (ev.event === 'run-start') {
      const run = lastRun.get(ev.task);
      if (!run || ev.ts >= run.ts) lastRun.set(ev.task, { action: ev.action, harness: ev.harness, ts: ev.ts });
      if (ev.action === 'plan') ranPlan.add(ev.task);
    }
    const ends = ev.event === 'stop' || ev.event === 'run-end';
    // Remember even a stale line (it is still the newest status of the task), but never an older one
    // than already remembered — another checkout of the same task may hold an older status.jsonl.
    if (ends && ev.status && ev.status.status) {
      const mtime = ev.statusMtime || ev.ts;
      const known = lastStatus.get(ev.task);
      if (!known || mtime >= known.mtime) lastStatus.set(ev.task, { fields: statusFields(ev.status), mtime });
    }
    // Before the stale-status nulling below: an analyzer line from an earlier run still holds the size.
    if (ends && ev.status && ev.status.skill === 'requirement-analyzer' && ev.status.size) {
      const mtime = ev.statusMtime || ev.ts;
      const known = analyzerSize.get(ev.task);
      if (!known || mtime >= known.mtime) analyzerSize.set(ev.task, { size: ev.status.size, mtime });
    }
    // A status line written before the current prompt belongs to an earlier run — ignore it.
    if (ends && ev.status && ev.statusMtime && lastPrompt.has(ev.task) && ev.statusMtime < (lastPrompt.get(ev.task) as string)) {
      ev = { ...ev, status: null };
    }
    if (ev.event === 'run-end') {
      const prev = lastRunEnd.get(ev.task);
      if (!prev || ev.ts >= prev.endedAt) lastRunEnd.set(ev.task, runEndState(ev, lastRun.get(ev.task)));
    }
    // The board's wait event moves no card by itself: it only sets or clears the waiting flag.
    if (ev.event === 'wait') {
      const prev = lastByTask.get(ev.task);
      if (prev && ev.ts < prev.ts) continue;
      if (ev.on === true) {
        const reason = typeof ev.reason === 'string' && ev.reason.trim() ? ev.reason.trim() : 'Chờ người khác';
        // From todo / ai it parks in doing; from you / doing it stays put.
        const column = prev && (prev.column === 'you' || prev.column === 'doing') ? prev.column : 'doing';
        lastByTask.set(ev.task, {
          ...(prev ?? { column: 'doing', reason: '' }),
          column,
          reason,
          waiting: { reason, since: ev.ts },
          ts: ev.ts,
          repo: ev.repo || prev?.repo || null,
        });
      } else if (prev) {
        lastByTask.set(ev.task, { ...prev, waiting: null, ts: ev.ts });
      }
      continue;
    }
    let implied = columnFromEvent(ev);
    if (!implied) continue;
    // No usable status now: keep the last known step / next / skill / mode (display only, never the column).
    const known = lastStatus.get(ev.task);
    if (ends && !(ev.status && ev.status.status) && known) {
      implied = { ...known.fields, stepAt: known.mtime, ...implied };
      if (ev.event === 'stop') implied.reason = ['AI đã dừng', implied.step, implied.next].filter(Boolean).join(' · ');
    }
    // When the step came from this event's own status line, it is as new as that line.
    if (implied.step && !implied.stepAt) implied.stepAt = ev.statusMtime || ev.ts;
    const prev = lastByTask.get(ev.task);
    // A non-urgent waiting notice right after a stop adds nothing; keep the richer stop details.
    if (ev.event === 'waiting' && !implied.urgent && prev && prev.column === 'you') continue;
    if (!prev || ev.ts >= prev.ts) {
      // waiting undefined = inherit; a prompt, run-start or a move to done/todo carries null.
      const waiting = implied.waiting !== undefined ? implied.waiting : (prev?.waiting ?? null);
      lastByTask.set(ev.task, { ...implied, waiting, ts: ev.ts, repo: ev.repo || (prev && prev.repo) || null });
    }
  }

  const hours: HoursFn = (s) => (s == null ? null : s / 3600);
  const issuesByKey = new Map(issues.map((i) => [i.key, i]));
  const reviewSubs = new Map<string, RawIssue[]>(); // parentKey -> review sub-task issues, for the parent's status in a review's proposals
  for (const issue of issues) {
    if (!issue.parentKey || classify(issue, opts) !== 'review') continue;
    if (!reviewSubs.has(issue.parentKey)) reviewSubs.set(issue.parentKey, []);
    reviewSubs.get(issue.parentKey)?.push(issue);
  }
  const cards: Card[] = [];
  for (const issue of issues) {
    const type = classify(issue, opts);
    if (!type) continue;
    const local = lastByTask.get(issue.key);
    let column: string;
    let extra: Partial<TaskState> = {};
    if (issue.statusCategory === 'done') column = 'done';
    else if (local) { column = local.column; extra = local; }
    else column = issue.statusCategory === 'new' ? 'todo' : 'doing';
    const phases = phaseList(phaseSubs.get(issue.key) || [], phaseDefs, { jiraBase, hours });
    const step = extra.step || null;
    const run = lastRun.get(issue.key) || null;
    const actionNewer = !!run && (!step || run.ts > (extra.stepAt || ''));
    const phase = pickPhase(step, phases, { action: run?.action, actionNewer });
    const isTask = type === 'task';
    const reviewKind = isTask ? null : reviewKindOf(issue.summary);
    const reviewParent = isTask ? null : issue.parentKey || null;
    const parentIssue = reviewParent ? issuesByKey.get(reviewParent) : undefined;
    const implementKey = isTask ? null : implementKeyOf(issue, parentIssue, opts);
    const siblings = reviewParent ? reviewSubs.get(reviewParent) || [] : [];
    const missing = isTask
      ? missingForTask(issue, {
        phase,
        phases,
        subs: phaseSubs.get(issue.key) || [],
        phaseDefs,
        size: analyzerSize.get(issue.key)?.size ?? null,
        jiraBase,
        confluenceHost,
      })
      : missingForReview(issue, reviewKind ?? reviewKindOf(issue.summary), { jiraBase, confluenceHost });
    cards.push({
      key: issue.key,
      title: issue.summary,
      type,
      column,
      statusCategory: issue.statusCategory,
      reason: extra.reason || null,
      waiting: column === 'done' ? null : extra.waiting ?? null,
      step,
      stepLabel: (step && STEP_LABELS[step]) || null,
      phases,
      phase,
      phaseHint: phaseHint(phases, phase),
      reviewKind,
      parentKey: reviewParent,
      implementKey,
      // The PR a peer code review reads (docs/13 §5.1 step 1); null for task cards and a review without one.
      pr: isTask ? null : pullRequestUrl(issue.description),
      flags: !isTask && !implementKey ? [NO_IMPLEMENT_LINK] : [],
      missing,
      proposals: isTask
        ? proposalsFor(phases, phase, {
          column,
          parent: { key: issue.key, statusCategory: issue.statusCategory },
          designReady: phase === 'selftest' || step === 'P7' || ranPlan.has(issue.key),
        })
        : reviewProposalsFor(issue, column, {
          parent: parentIssue,
          siblings: siblings.filter((s) => s.key !== issue.key),
        }),
      next: extra.next || null,
      skill: extra.skill || null,
      mode: extra.mode || null,
      target: extra.target || null,
      findings: extra.findings || null,
      size: extra.size || null,
      urgent: !!extra.urgent,
      blocked: !!extra.blocked,
      since: extra.ts || null,
      repo: extra.repo || null,
      url: safeUrl(issue.url) || (jiraBase ? `${jiraBase.replace(/\/$/, '')}/browse/${issue.key}` : null),
      docs: baLinks(issue.description),
      cwd: lastCwd.get(issue.key) || null,
      oe: hours(issue.oe),
      remaining: hours(issue.remaining),
      logged: hours(issue.logged),
      loggedTotal: hours(issue.loggedTotal),
      ...(issue.myWorklogs?.length ? { myWorklogs: issue.myWorklogs } : {}),
      due: issue.due || null,
      start: issue.start || null,
      analyzerSize: analyzerSize.get(issue.key)?.size ?? null,
      // The newest run-end of this card (server.ts buildState adds live `progress` while it runs).
      lastRun: lastRunEnd.get(issue.key) ?? null,
    });
  }

  sortCards(cards);
  return { sprint, columns: COLUMNS, cards, wip: wipState(cards, wip) };
}

// Phase sub-tasks of one card -> [{ id, label, key, title, statusCategory, url, oe, remaining, logged }] in phase order.
function phaseList(subs: PhaseSub[], phaseDefs: PhaseDef[], { jiraBase, hours }: { jiraBase?: string | null; hours: HoursFn }): Phase[] {
  const order = (id: string) => phaseDefs.findIndex((p) => p.id === id);
  return subs
    .slice()
    .sort((a, b) => order(a.phase.id) - order(b.phase.id) || a.issue.key.localeCompare(b.issue.key, undefined, { numeric: true }))
    .map(({ phase, issue }) => ({
      id: phase.id,
      label: phase.label,
      key: issue.key,
      title: issue.summary,
      statusCategory: issue.statusCategory,
      url: safeUrl(issue.url) || (jiraBase ? `${jiraBase.replace(/\/$/, '')}/browse/${issue.key}` : null),
      oe: hours(issue.oe),
      remaining: hours(issue.remaining),
      logged: hours(issue.logged),
      ...(issue.myWorklogs?.length ? { myWorklogs: issue.myWorklogs } : {}),
    }));
}

// Due phase sub-tasks of a task card and the fields their own descriptions miss (docs/13 §3).
// The Analyze sub-task is checked at once; the others once the card reaches their phase (or they started/done).
// What/Why may be empty on later phases: the Analyze sub-task is the fallback.
function missingForTask(
  issue: RawIssue,
  { phase, phases, subs, phaseDefs, size, jiraBase, confluenceHost }: {
    phase: string | null;
    phases: Phase[];
    subs: PhaseSub[];
    phaseDefs: PhaseDef[];
    size: string | null;
    jiraBase?: string | null;
    confluenceHost?: (url: string) => boolean;
  },
): MissingEntry[] {
  const order = (id: string) => phaseDefs.findIndex((p) => p.id === id);
  const analyze = subs.find((s) => s.phase.id === 'analyze')?.issue;
  const fallback = analyze ? descriptionSections(analyze.description) : null;
  const reached = subs.reduce((max, s) => {
    const idx = order(s.phase.id);
    return s.issue.statusCategory === 'new' || idx < 0 ? max : Math.max(max, idx);
  }, -1);
  const dueAt = Math.max(phase ? order(phase) : -1, reached);
  const byKey = new Map(subs.map((s) => [s.issue.key, s]));
  const out: MissingEntry[] = [];
  for (const p of phases) {
    const sub = byKey.get(p.key);
    if (!sub) continue;
    if (p.id !== 'analyze' && order(p.id) > dueAt) continue;
    out.push({
      issue: sub.issue.key,
      label: p.label,
      url: safeUrl(sub.issue.url) || (jiraBase ? `${jiraBase.replace(/\/$/, '')}/browse/${sub.issue.key}` : null),
      items: missingFields(p.id as SubtaskKind, descriptionSections(sub.issue.description), { size, fallback, confluenceHost }),
    });
  }
  return out;
}

// A review card reads its own description; Design must be a readable Confluence page, PR a pull-request link.
function missingForReview(issue: RawIssue, kind: 'design' | 'code', { jiraBase, confluenceHost }: { jiraBase?: string | null; confluenceHost?: (url: string) => boolean }): MissingEntry[] {
  return [{
    issue: issue.key,
    label: issue.summary,
    url: safeUrl(issue.url) || (jiraBase ? `${jiraBase.replace(/\/$/, '')}/browse/${issue.key}` : null),
    items: missingFields(`review-${kind}` as SubtaskKind, descriptionSections(issue.description), { confluenceHost }),
  }];
}

// The phase the card is in: the started action's phase when it is newer than the step (and has a sub-task),
// else the step's phase when that has a sub-task, else the first one In Progress.
function pickPhase(step: string | null, phases: Phase[], { action, actionNewer }: { action?: string; actionNewer?: boolean } = {}): string | null {
  const fromAction = actionNewer && action ? ACTION_PHASE[action] : undefined;
  if (fromAction && phases.some((p) => p.id === fromAction)) return fromAction;
  const fromStep = step && STEP_PHASE[step];
  if (fromStep && phases.some((p) => p.id === fromStep)) return fromStep;
  const active = phases.find((p) => p.statusCategory === 'indeterminate');
  return active ? active.id : null;
}

// Display only: the current phase's sub-task is not started, or an earlier phase is not Done yet.
function phaseHint(phases: Phase[], phase: string | null): string | null {
  const idx = phases.findIndex((p) => p.id === phase);
  const cur = phases[idx];
  if (!phase || !cur) return null;
  if (cur.statusCategory === 'new') return `${cur.label} chưa In Progress trên Jira`;
  const earlier = phases.slice(0, idx).find((p) => p.statusCategory !== 'done');
  return earlier ? `${earlier.label} chưa Done trên Jira` : null;
}

// Review sub-task summary -> which review it is. Task cards have no review kind (null).
const reviewKindOf = (summary: string | undefined): 'design' | 'code' => (/design/i.test(summary || '') ? 'design' : 'code');

// Status changes of a review card (applied only after the user confirms). `parent` is the raw Task Review issue (or undefined),
// `siblings` the other review sub-tasks of that parent (raw issues).
// - column todo: nothing. Column done: the sub-task -> done; the parent -> done once every sibling is done.
// - any other column: the sub-task still To Do -> indeterminate; the parent still To Do -> indeterminate.
function reviewProposalsFor(review: RawIssue, column: string, { parent, siblings }: { parent?: RawIssue | null; siblings: RawIssue[] }): Proposal[] {
  const parentLabel = 'Task Review (cha)';
  if (column === 'todo') return [];
  if (column === 'done') {
    const out: Proposal[] = [];
    if (review.statusCategory !== 'done') out.push({ issue: review.key, label: review.summary, to: 'done' });
    if (parent && parent.statusCategory !== 'done' && siblings.every((s) => s.statusCategory === 'done')) out.push({ issue: parent.key, label: parentLabel, to: 'done' });
    return out;
  }
  const out: Proposal[] = [];
  if (review.statusCategory === 'new') out.push({ issue: review.key, label: review.summary, to: 'indeterminate' });
  if (parent && parent.statusCategory === 'new') out.push({ issue: parent.key, label: parentLabel, to: 'indeterminate' });
  return out;
}

// Status changes the board proposes (applied only after the user confirms). Task cards only: `parent` is { key, statusCategory }.
// - column 'done' (moved by hand, or Jira says Done): every open phase and the parent -> done.
// - else with a current phase: earlier phases not Done -> done (Design only when designReady: the design review is over);
//   the current phase still To Do -> indeterminate; the parent still To Do -> indeterminate (last).
// [] without a current phase, unless the column is done.
function proposalsFor(phases: Phase[], phase: string | null, { column, parent, designReady }: { column?: string; parent?: { key: string; statusCategory: StatusCategory } | null; designReady?: boolean } = {}): Proposal[] {
  const parentItem = (to: string): Proposal[] => (parent && parent.statusCategory !== 'done' ? [{ issue: parent.key, label: 'Task (cha)', to }] : []);
  if (column === 'done') {
    return [
      ...phases.filter((p) => p.statusCategory !== 'done').map((p) => ({ issue: p.key, label: p.label, to: 'done' })),
      ...parentItem('done'),
    ];
  }
  if (!phase) return [];
  const idx = phases.findIndex((p) => p.id === phase);
  const cur = phases[idx];
  if (!cur) return [];
  const out: Proposal[] = phases.slice(0, idx)
    .filter((p) => p.statusCategory !== 'done' && (p.id !== 'design' || designReady))
    .map((p) => ({ issue: p.key, label: p.label, to: 'done' }));
  if (cur.statusCategory === 'new') out.push({ issue: cur.key, label: cur.label, to: 'indeterminate' });
  if (parent && parent.statusCategory === 'new') out.push(...parentItem('indeterminate'));
  return out;
}

// Only http(s) links: a javascript: or data: URL from the sprint file must never reach an href.
const safeUrl = (u: unknown): string | null => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);

function wipState(cards: Card[], { limit, reviewLimit }: WipConfig): Wip {
  // A waiting card sits in a WIP column but frees its slot.
  const inWip = cards.filter((c) => WIP_COLUMNS.has(c.column) && !c.waiting);
  const reviews = inWip.filter((c) => c.type === 'review').length;
  return { slots: inWip.length, reviews, limit, reviewLimit, over: inWip.length > limit || reviews > reviewLimit };
}

// Can `card` be moved to column `to` by hand? Moves inside the WIP area are always fine.
function canMove(board: Pick<Board, 'cards' | 'wip'>, key: string, to: string): { ok: boolean; reason?: string } {
  if (!(COLUMNS as string[]).includes(to)) return { ok: false, reason: `Cột không tồn tại: ${to}` };
  const card = board.cards.find((c) => c.key === key);
  if (!card) return { ok: false, reason: `Không có thẻ ${key}` };
  if (!WIP_COLUMNS.has(to) || WIP_COLUMNS.has(card.column)) return { ok: true };
  const { slots, reviews, limit, reviewLimit } = board.wip;
  if (slots >= limit) return { ok: false, reason: `Đã đủ ${limit} slot. Xong hoặc đánh dấu 1 việc "đang chờ" trước.` };
  if (card.type === 'review' && reviews >= reviewLimit) return { ok: false, reason: `Đã có ${reviewLimit} review đang mở. Tối đa ${reviewLimit} review cùng lúc.` };
  return { ok: true };
}

// Priority inside "Chờ bạn": blocked/permission > approvals > the rest; then longest waiting.
const APPROVALS = new Set<string>(['P2', 'P3', 'P4', 'P7', 'P8', 'R1', 'R3']);
function priority(card: { blocked?: boolean | null; urgent?: boolean | null; step?: string | null }): number {
  if (card.blocked || card.urgent) return 0;
  if (APPROVALS.has(card.step ?? '')) return 1;
  return 2;
}

function sortCards(cards: Card[]): void {
  cards.sort((a, b) => {
    // Group by column first: the rules below compare cards inside one column.
    const ac = COLUMNS.indexOf(a.column as Column);
    const bc = COLUMNS.indexOf(b.column as Column);
    if (ac !== bc) return ac - bc;
    // Waiting cards go last inside their column.
    if (!!a.waiting !== !!b.waiting) return a.waiting ? 1 : -1;
    if (a.column === 'you' && b.column === 'you' && priority(a) !== priority(b)) return priority(a) - priority(b);
    if (a.since && b.since && a.since !== b.since) return a.since < b.since ? -1 : 1;
    return a.key.localeCompare(b.key, undefined, { numeric: true });
  });
}

// Confluence page URLs in a Jira text (wiki string or ADF JSON), deduped, in order of appearance.
// `\` is excluded so an escaped newline (`\n`) in the ADF JSON ends the URL.
function confluenceUrls(description: unknown): string[] {
  if (!description) return [];
  const text = typeof description === 'string' ? description : JSON.stringify(description);
  const found = (text.match(/https?:\/\/[^\s/"'<>|\]\[()\\]+\/wiki\/[^\s"'<>|\]\[()\\]+/gi) || []).map((u) => u.replace(/[.,;:!?]+$/, ''));
  return [...new Set(found)];
}

// Confluence page URLs in a Jira description -> [{label: 'BA' | 'BA n', href}].
function baLinks(description: unknown): DocLink[] {
  const urls = confluenceUrls(description);
  return urls.map((href, i) => ({ label: urls.length > 1 ? `BA ${i + 1}` : 'BA', href }));
}

// A doc is stale when its first line `<!-- based-on: analysis.md@<sha>, … -->` names an input
// whose newest commit is no longer that sha (docs/09-context-and-versioning.md §2.7).
// No such line, an unknown input, or no history -> null (never warn by guess).
// The board rebuilds state on every event: only the first line is read, never a whole long doc.
// `newestCommit` is injected: the board stays pure, the monitor passes history.headOf.
const BASED_ON_HEAD_BYTES = 4096;
function firstLineOf(file: string): string {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(BASED_ON_HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).toString('utf8').split(/\r?\n/, 1)[0] ?? '';
  } finally {
    fs.closeSync(fd);
  }
}

function staleOf(dir: string, file: string | null | undefined, newestCommit: (dir: string, file: string) => string | null): string | null {
  let line: string;
  try {
    if (!file || file.includes('\0') || path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) return null;
    line = firstLineOf(path.join(dir, file));
  } catch {
    return null;
  }
  const m = /^<!--\s*based-on:\s*(.*?)\s*-->$/.exec(line);
  if (!m) return null;
  const stale: string[] = [];
  for (const part of (m[1] ?? '').split(',')) {
    const at = part.lastIndexOf('@');
    if (at < 1) continue;
    const input = part.slice(0, at).trim();
    const sha = part.slice(at + 1).trim();
    if (!input || !sha) continue;
    let head: string | null;
    try { head = newestCommit(dir, input); } catch { continue; }
    if (head && !head.startsWith(sha) && !stale.includes(input)) stale.push(input);
  }
  return stale.length ? `dựa trên ${stale.join(', ')} cũ` : null;
}

export { WIP_COLUMNS, PHASES, STEP_PHASE, ACTION_PHASE, STEP_LABELS, classify, phaseFor, parsePhases, columnFromEvent, buildBoard, implementKeyOf, proposalsFor, stallInfo, canMove, priority, baLinks, confluenceUrls, staleOf, typicalDuration };
