#!/usr/bin/env bash
# Kéo toàn bộ comment của một PR GitHub ra .agent-work/<MÃ-TASK>/pr-comments.md để đưa cho agent.
# Dùng: scripts/pr-comments.sh <số PR> <MÃ-TASK>   (chạy trong repo, cần gh đã login)
# shortcut: không lọc thread đã resolve (REST API không trả trạng thái này); cần thì đổi sang GraphQL reviewThreads.
set -euo pipefail

PR="${1:?Dùng: $0 <số PR> <MÃ-TASK>}"
TASK="${2:?Dùng: $0 <số PR> <MÃ-TASK>}"
OUT=".agent-work/$TASK/pr-comments.md"
mkdir -p "$(dirname "$OUT")"

{
  echo "# Comment PR #$PR"
  echo
  echo "## Comment theo dòng code"
  gh api "repos/{owner}/{repo}/pulls/$PR/comments" --paginate --jq '.[] |
    "### \(.path):\(.line // .original_line // "?") — @\(.user.login) (id \(.id)\(if .in_reply_to_id then ", trả lời \(.in_reply_to_id)" else "" end))\n\n\(.body)\n"'
  echo "## Review tổng"
  gh pr view "$PR" --json reviews --jq '.reviews[] | select(.body != "") |
    "### \(.state) — @\(.author.login)\n\n\(.body)\n"'
  echo "## Comment chung"
  gh pr view "$PR" --json comments --jq '.comments[] |
    "### @\(.author.login)\n\n\(.body)\n"'
} > "$OUT"

echo "Đã ghi $OUT"
