#!/usr/bin/env bash
# Run a Codex task non-interactively in its local worktree (coordinator runs this).
# Codex edits files only; the coordinator reviews and commits as Codex afterwards.
# Usage: scripts/codex-run.sh <task-id, e.g. T017> <branch-name> <brief-file> [log-suffix]
# Model/effort default to gpt-6.2-sol / xhigh (override with CODEX_MODEL / CODEX_EFFORT).
# Full access (no sandbox, no approvals) as authorized by the product owner 2026-12-12.
set -euo pipefail

TASK="${1:?task id}"
BRANCH="${2:?branch name, e.g. feat/T017-xxx}"
BRIEF="${3:?brief file}"
SUFFIX="${4:-}"

REPO_ROOT="$(git rev-parse --show-toplevel)"
WT_ROOT="$(cd "${REPO_ROOT}/.." && pwd)/ai-math-bank-worktrees"
WT="${WT_ROOT}/${BRANCH//\//-}"
LOG_DIR="${REPO_ROOT}/.codex-runs"
BRIEF_ABS="$(cd "$(dirname "$BRIEF")" && pwd)/$(basename "$BRIEF")"
NAME="${TASK}${SUFFIX:+-${SUFFIX}}"
LAST_MSG="${LOG_DIR}/${NAME}-last-message.md"
EVENTS="${LOG_DIR}/${NAME}-events.jsonl"
mkdir -p "$WT_ROOT" "$LOG_DIR"

if [ ! -d "$WT" ]; then
  git -C "$REPO_ROOT" worktree add -b "$BRANCH" "$WT" main
fi

echo "Codex ${NAME} started $(date '+%F %T') in ${WT}"
codex exec \
  -C "$WT" \
  -m "${CODEX_MODEL:-gpt-6.2-sol}" \
  -c model_reasoning_effort="${CODEX_EFFORT:-xhigh}" \
  --dangerously-bypass-approvals-and-sandbox \
  --json \
  -o "$LAST_MSG" \
  - < "$BRIEF_ABS" > "$EVENTS"
STATUS=$?

echo "Codex ${NAME} finished $(date '+%F %T') status=${STATUS}"
echo "Changed files:"; git -C "$WT" status --short | head -50
echo "Summary: ${LAST_MSG}"
