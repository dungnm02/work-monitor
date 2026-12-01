// Column names, hints and colours of the old board (monitor/legacy/index.html COLS).
export const COLS: Record<string, { name: string; hint: string; dot: string }> = {
  todo: { name: '📋 Todo', hint: 'Task trong sprint, chưa bắt đầu', dot: 'bg-[#A1A1AA]' },
  ai: { name: '🤖 AI đang chạy', hint: 'Tính vào slot', dot: 'bg-accent' },
  you: { name: '🙋 Chờ bạn', hint: 'Ưu tiên từ trên xuống', dot: 'bg-warn' },
  doing: { name: '👤 Bạn đang làm', hint: 'Tính vào slot', dot: 'bg-[#0EA5E9]' },
  others: { name: '⏳ Chờ người khác', hint: 'Reviewer / BA / BE', dot: 'bg-[#A855F7]' },
  done: { name: '✅ Xong', hint: 'Jira: Done', dot: 'bg-ok' },
};
