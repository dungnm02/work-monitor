#!/usr/bin/env bash
# Chạy một skill ở chế độ headless trên harness bất kỳ (dùng cho CI / n8n / chạy tay).
# Dùng:  scripts/run-agent.sh <skill> <claude|codex|gemini> "<input>"
# Ví dụ: scripts/run-agent.sh reviewer gemini "ABC-123 mode=self target=code"
#
# Mặc định quyền hẹp: chỉ sửa file trong repo + chạy npm run verify.
# Skill cần git / gh (reviewer mode=peer) → đặt AGENT_FLAGS, và CHỈ chạy trong CI / container:
#   AGENT_FLAGS="--approval-mode yolo" scripts/run-agent.sh reviewer gemini "ABC-123 mode=peer target=code"
set -euo pipefail

SKILL="${1:?Dùng: $0 <skill> <claude|codex|gemini> \"<input>\"}"
HARNESS="${2:?Thiếu harness: claude | codex | gemini}"
INPUT="${3:-}"

cd "$(git rev-parse --show-toplevel)"
# Skill cài bằng `npx skills add` nằm ở .agents/skills (project) hoặc ~/.agents/skills (global, -g)
[ -f ".agents/skills/$SKILL/SKILL.md" ] || [ -f "$HOME/.agents/skills/$SKILL/SKILL.md" ] \
  || { echo "Chưa cài skill: $SKILL (npx skills add ... --skill $SKILL)" >&2; exit 1; }

PROMPT="Use the $SKILL skill. Input: $INPUT"

if [ -n "${AGENT_FLAGS:-}" ]; then
  read -r -a flags <<< "$AGENT_FLAGS"
else
  case "$HARNESS" in
    claude) flags=(--permission-mode acceptEdits --allowedTools "Bash(npm run verify)") ;;
    codex)  flags=(--sandbox workspace-write) ;;
    gemini) flags=(--approval-mode auto_edit) ;;
    *) echo "Harness không hỗ trợ: $HARNESS (claude | codex | gemini)" >&2; exit 1 ;;
  esac
fi

case "$HARNESS" in
  claude) exec claude -p "$PROMPT" "${flags[@]}" ;;
  codex)  exec codex exec "${flags[@]}" "$PROMPT" ;;
  gemini) exec gemini "${flags[@]}" -p "$PROMPT" ;;
  *) echo "Harness không hỗ trợ: $HARNESS (claude | codex | gemini)" >&2; exit 1 ;;
esac
