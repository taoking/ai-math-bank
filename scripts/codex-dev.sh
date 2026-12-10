#!/usr/bin/env bash
# Dispatch a development task to Codex in an isolated local git worktree.
# Codex commits locally; nothing is pushed (the product owner pushes manually).
# Usage: scripts/codex-dev.sh <task-id, e.g. T003> <branch-name> <brief-file>
set -euo pipefail

TASK="${1:?task id}"
BRANCH="${2:?branch name, e.g. feat/12-import-page}"
BRIEF="${3:?brief file}"

REPO_ROOT="$(git rev-parse --show-toplevel)"
WT_ROOT="${REPO_ROOT}/../ai-math-bank-worktrees"
WT="${WT_ROOT}/${BRANCH//\//-}"
LOG_DIR="${REPO_ROOT}/.codex-runs"
mkdir -p "$WT_ROOT" "$LOG_DIR"
BRIEF_ABS="$(cd "$(dirname "$BRIEF")" && pwd)/$(basename "$BRIEF")"
LAST_MSG="${LOG_DIR}/${TASK}-last-message.md"
EVENTS="${LOG_DIR}/${TASK}-events.jsonl"

if [ ! -d "$WT" ]; then
  git -C "$REPO_ROOT" worktree add -b "$BRANCH" "$WT" main
fi

# Codex runs sandboxed (workspace-write, no network). The main repo's .git
# must be writable so commits from the worktree can be recorded.
codex exec \
  -C "$WT" \
  -s workspace-write \
  --add-dir "${REPO_ROOT}/.git" \
  --json \
  -o "$LAST_MSG" \
  - < "$BRIEF_ABS" > "$EVENTS"

if [ -z "$(git -C "$WT" log main..HEAD --oneline)" ]; then
  echo "Codex made no commits on ${BRANCH}. See ${LAST_MSG}" >&2
  exit 1
fi

echo "Done. Branch: ${BRANCH}  Worktree: ${WT}"
echo "Commits:"; git -C "$WT" log main..HEAD --oneline
echo "Codex summary: ${LAST_MSG}"
