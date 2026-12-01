// Column names, hints and pill colours of the board (the old board's COLS, without emoji).
export const COLS: Record<string, { name: string; hint: string; pill: string }> = {
  todo: { name: 'Todo', hint: 'Task trong sprint, chưa bắt đầu', pill: 'bg-todo text-todo-ink' },
  ai: { name: 'AI đang chạy', hint: 'Tính vào slot', pill: 'bg-ai text-ai-line' },
  you: { name: 'Chờ bạn', hint: 'Ưu tiên từ trên xuống', pill: 'bg-you text-you-line' },
  doing: { name: 'Bạn đang làm', hint: 'Tính vào slot', pill: 'bg-doing text-doing-ink' },
  others: { name: 'Chờ người khác', hint: 'Reviewer / BA / BE', pill: 'bg-others text-others-ink' },
  done: { name: 'Xong', hint: 'Jira: Done', pill: 'bg-done text-done-ink' },
};
