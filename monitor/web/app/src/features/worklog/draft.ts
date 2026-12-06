import { z } from 'zod';

// GET /api/worklog-draft: the day's draft of one card, the log targets (parent card first) and the dates that can be logged.
const TargetSchema = z.object({
  key: z.string(),
  label: z.string(),
  statusCategory: z.string(),
  oe: z.number().nullish(),
  logged: z.number().nullish(),
  remaining: z.number().nullish(),
});

export const DraftSchema = z.object({
  ok: z.literal(true),
  key: z.string(),
  date: z.string(),
  dates: z.array(z.string()),
  hours: z.number(),
  started: z.string().nullish(),
  oe: z.number().nullish(),
  logged: z.number().nullish(),
  remaining: z.number().nullish(),
  targets: z.array(TargetSchema),
  target: z.string(),
});
export type Draft = z.infer<typeof DraftSchema>;

// GET /api/worklog-day: the day's drafts of the sprint cards, earliest start first.
const DayItemSchema = z.object({ key: z.string(), title: z.string(), hours: z.number(), started: z.string(), jiraHours: z.number() });
export const DaySchema = z.object({ date: z.string(), items: z.array(DayItemSchema) });
export type DayItem = z.infer<typeof DayItemSchema>;

// POST /api/worklog answers { ok: true } with optional `queued` (agent mode) and `warning` (partial success).
export interface WorklogReply {
  ok: true;
  queued?: boolean;
  warning?: string;
}
