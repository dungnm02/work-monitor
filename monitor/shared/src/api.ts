// Request bodies of the board's POST routes. The server parses them (server/src/http/body.ts) and answers 400
// with the Vietnamese reason given here; the web types its calls with the inferred types.
import { z } from 'zod';

export const INVALID_BODY = 'Dữ liệu không hợp lệ';
export const KEY_REASON = 'Mã task không hợp lệ';
export const DAYS_OFF_REASON = 'Ngày nghỉ không hợp lệ (T2–T6 của tuần này)';
export const DATE_REASON = 'Ngày phải từ thứ Hai tuần này đến hôm nay';
export const HOURS_REASON = 'Số giờ phải > 0 và ≤ 12';
export const REMAINING_REASON = 'Remaining phải từ 0 đến 999 giờ';
export const COMMENT_REASON = 'Comment không hợp lệ';
export const SUB_TASK_REASON = 'Sub-task không thuộc thẻ này';
const ITEMS_REASON = 'Cần từ 1 đến 10 sub-task';
const TARGET_REASON = 'Trạng thái đích không hợp lệ';
const ENABLED_REASON = 'Trạng thái bật/tắt phải là true hoặc false';
const DESCRIPTION_REASON = 'Mô tả phải từ 1 đến 1024 ký tự, một dòng';
const PREAMBLE_REASON = 'Lời dặn chung: nội dung không hợp lệ';
export const DECISION_REASON = 'Lựa chọn phải là giữ, sửa hoặc gửi BA';
export const NOTE_REASON = 'Ghi chú tối đa 2000 ký tự';
export const NOTE_REQUIRED_REASON = 'Cần ghi chú khi chọn sửa';

export const MoveBody = z.object({
  key: z.string({ error: INVALID_BODY }),
  column: z.string({ error: INVALID_BODY }),
}, { error: INVALID_BODY });

export const WAIT_REASON = 'Lý do chờ tối đa 120 ký tự';

// Mark a card waiting for someone else (or stop waiting). The reason is trimmed here; the route defaults it.
export const WaitBody = z.object({
  key: z.string({ error: INVALID_BODY }),
  on: z.boolean({ error: INVALID_BODY }),
  reason: z.string({ error: WAIT_REASON }).trim().max(120, { error: WAIT_REASON }).optional(),
}, { error: INVALID_BODY });

export const DaysOffBody = z.object({
  days: z.array(z.string({ error: DAYS_OFF_REASON }), { error: DAYS_OFF_REASON }),
}, { error: DAYS_OFF_REASON });

export const WorklogBody = z.object({
  key: z.string({ error: KEY_REASON }),
  date: z.string({ error: DATE_REASON }),
  target: z.string({ error: SUB_TASK_REASON }).nullish(),
  hours: z.number({ error: HOURS_REASON }),
  remaining: z.union([z.number({ error: REMAINING_REASON }), z.literal('', { error: REMAINING_REASON })], { error: REMAINING_REASON }).nullish(),
  comment: z.string({ error: COMMENT_REASON }).nullish(),
}, { error: KEY_REASON });

// The Jira status categories a sub-task may move to (the board's transition dialog offers only these two).
export const TRANSITION_TARGETS = ['indeterminate', 'done'] as const;
export type TransitionTarget = (typeof TRANSITION_TARGETS)[number];

export const TransitionBody = z.object({
  key: z.string({ error: KEY_REASON }),
  items: z.array(
    z.object({
      issue: z.string({ error: SUB_TASK_REASON }),
      to: z.enum(TRANSITION_TARGETS, { error: TARGET_REASON }),
    }, { error: SUB_TASK_REASON }),
    { error: ITEMS_REASON },
  ).min(1, { error: ITEMS_REASON }).max(10, { error: ITEMS_REASON }),
}, { error: KEY_REASON });

export const ContextRefreshBody = z.object({ key: z.string({ error: KEY_REASON }) }, { error: KEY_REASON });

// An outbox line to retry or dismiss (a failed Jira write the board queued).
export const OutboxBody = z.object({ id: z.string({ error: INVALID_BODY }) }, { error: INVALID_BODY });

export const RunBody = z.object({
  key: z.string({ error: INVALID_BODY }),
  action: z.string({ error: INVALID_BODY }),
  note: z.string({ error: INVALID_BODY }).nullish(),
  session: z.string({ error: INVALID_BODY }).optional(),
  branch: z.string({ error: INVALID_BODY }).nullish(),
}, { error: INVALID_BODY });

export const KeyBody = z.object({ key: z.string({ error: INVALID_BODY }) }, { error: INVALID_BODY });

export const WRONG_REASON = 'Lý do sai từ 1 đến 2000 ký tự';
// Mark one suggested comment wrong; the reason is trimmed here, so the route only checks the id.
export const ReviewWrongBody = z.object({
  key: z.string({ error: KEY_REASON }),
  id: z.string({ error: INVALID_BODY }),
  reason: z.string({ error: WRONG_REASON }).trim().min(1, { error: WRONG_REASON }).max(2000, { error: WRONG_REASON }),
}, { error: INVALID_BODY });

// The review the board posts after a click; the event and the comments are checked by the route (docs/13 §5.1b).
export const ReviewSubmitBody = z.object({
  key: z.string({ error: KEY_REASON }),
  event: z.string({ error: INVALID_BODY }),
  summary: z.string({ error: INVALID_BODY }),
  comments: z.array(z.unknown(), { error: INVALID_BODY }),
  dryRun: z.boolean({ error: INVALID_BODY }).optional(),
}, { error: INVALID_BODY });

// Opens the AI findings of a PR review; skip ends the blind review without a comparison (docs/13 §5.4 B).
export const RevealBody = z.object({
  key: z.string({ error: KEY_REASON }),
  skip: z.boolean({ error: INVALID_BODY }).optional(),
}, { error: INVALID_BODY });
const TOUR_REASON = 'Cập nhật tour không hợp lệ: cần understood, raise hoặc cover';
const TourFlag = z.object({ value: z.boolean({ error: TOUR_REASON }) }, { error: TOUR_REASON });

// The reader's marks on a PR tour: a group "understood", a hunk raised from green to red (docs/13 §5.4 A).
export const TourBody = z.object({
  key: z.string({ error: KEY_REASON }),
  understood: TourFlag.extend({ group: z.string({ error: TOUR_REASON }) }).optional(),
  raise: TourFlag.extend({ hunk: z.string({ error: TOUR_REASON }) }).optional(),
  // state null clears the hunk's mark (docs/13 §5.4 C).
  cover: z.object({
    hunk: z.string({ error: TOUR_REASON }),
    state: z.enum(['human', 'accepted'], { error: TOUR_REASON }).nullable(),
  }, { error: TOUR_REASON }).optional(),
}, { error: KEY_REASON }).refine((b) => b.understood !== undefined || b.raise !== undefined || b.cover !== undefined, { error: TOUR_REASON });

export const VerifyBody = z.object({
  key: z.string({ error: KEY_REASON }),
}, { error: KEY_REASON });

export const AgentBody = z.object({
  name: z.string({ error: INVALID_BODY }),
  harness: z.string({ error: INVALID_BODY }).nullish(),
  model: z.string({ error: INVALID_BODY }).nullish(),
  agent: z.string({ error: INVALID_BODY }).nullish(),
  enabled: z.boolean({ error: ENABLED_REASON }),
}, { error: INVALID_BODY });

export const SkillBody = z.object({
  name: z.string({ error: INVALID_BODY }),
  version: z.string({ error: INVALID_BODY }),
  description: z.string({ error: DESCRIPTION_REASON }),
  preamble: z.string({ error: PREAMBLE_REASON }).optional(),
  sections: z.array(z.object({
    heading: z.string({ error: INVALID_BODY }),
    body: z.string({ error: INVALID_BODY }),
  }, { error: INVALID_BODY })).optional(),
}, { error: INVALID_BODY });

const DECISION_CHOICES = ['keep', 'change', 'ask-ba'] as const;

export const DecisionBody = z.object({
  key: z.string({ error: KEY_REASON }),
  file: z.string({ error: INVALID_BODY }),
  id: z.string({ error: INVALID_BODY }),
  choice: z.enum(DECISION_CHOICES, { error: DECISION_REASON }),
  note: z.string({ error: NOTE_REASON }).trim().max(2000, { error: NOTE_REASON }),
}, { error: INVALID_BODY });

export type MoveBody = z.infer<typeof MoveBody>;
export type WaitBody = z.infer<typeof WaitBody>;
export type DaysOffBody = z.infer<typeof DaysOffBody>;
export type WorklogBody = z.infer<typeof WorklogBody>;
export type TransitionBody = z.infer<typeof TransitionBody>;
export type ContextRefreshBody = z.infer<typeof ContextRefreshBody>;
export type OutboxBody = z.infer<typeof OutboxBody>;
export type RunBody = z.infer<typeof RunBody>;
export type KeyBody = z.infer<typeof KeyBody>;
export type AgentBody = z.infer<typeof AgentBody>;
export type SkillBody = z.infer<typeof SkillBody>;
