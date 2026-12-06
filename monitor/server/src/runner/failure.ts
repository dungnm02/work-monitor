// One-line failure summary and a fix hint for a run that did not succeed; canceled is not a failure.
export interface RunFailure {
  reason: string;
  hint: string | null;
}

export interface FailureInput {
  exitCode: number | null;
  error?: string | null;
  timedOut?: boolean;
  canceled?: boolean;
  limit?: { resets?: string | null } | null;
  harness: string;
  timeoutMin: number;
}

const MAX_REASON = 160;
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, MAX_REASON);

// Runner / board comments and the command line are not the agent's own last word.
const COMMENT = /^(\[runner\]|# |\$ )/;
function lastAgentLine(tail: string): string | null {
  const lines = tail.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = (lines[i] ?? '').trim();
    if (line && !COMMENT.test(line)) return line;
  }
  return null;
}

const HINTS: Array<[RegExp, (harness: string) => string]> = [
  [/not logged in|unauthori[sz]ed|\b401\b|auth login|invalid api key|login required/i, (h) => `Đăng nhập lại CLI ${h} rồi chạy lại`],
  [/ENOENT|is not recognized|command not found/i, (h) => `Chưa cài CLI ${h} hoặc không có trong PATH`],
  [/permission denied|denied by|not allowed/i, (h) => `Bị chặn quyền — xem deny rules của ${h}`],
];

// null when the run counts as a success: canceled runs are stopped by the human, not failed.
export function failureOf(tail: string, input: FailureInput): RunFailure | null {
  const { exitCode, error, timedOut, canceled, limit, harness, timeoutMin } = input;
  if (canceled) return null;
  if (!error && !timedOut && exitCode === 0) return null;
  const reason = timedOut
    ? `Quá ${timeoutMin} phút, đã dừng`
    : limit
      ? `Hết quota harness${limit.resets ? ` — reset ${limit.resets}` : ''}`
      : error
        ? oneLine(error)
        : oneLine(lastAgentLine(tail) || `Agent thoát với mã ${exitCode}`);
  const hint = HINTS.find(([re]) => re.test(tail))?.[1](harness) ?? null;
  return { reason, hint };
}
