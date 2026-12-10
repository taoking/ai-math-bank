#!/usr/bin/env bash
# Dispatch a development task to Codex in an isolated local git worktree.
# Codex commits locally; nothing is pushed (the product owner pushes manually).
# Usage: scripts/codex-dev.sh <task-id, e.g. T003> <branch-name> <brief-file>
# Set CODEX_NETWORK=1 to allow network inside the sandbox (e.g. pip/npm installs).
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

# Codex runs sandboxed (workspace-write, no network unless CODEX_NETWORK=1).
# It edits files only; this script makes the commit afterwards.
NET_OPTS=()
if [ "${CODEX_NETWORK:-0}" = "1" ]; then
  NET_OPTS=(-c sandbox_workspace_write.network_access=true)
fi
codex exec \
  -C "$WT" \
  -s workspace-write \
  ${NET_OPTS[@]+"${NET_OPTS[@]}"} \
  --json \
  -o "$LAST_MSG" \
  - < "$BRIEF_ABS" > "$EVENTS"

# Codex's sandbox keeps .git read-only, so it usually cannot commit.
# Commit its working-tree changes here, attributed to Codex.
if [ -n "$(git -C "$WT" status --porcelain)" ]; then
  git -C "$WT" add -A
  git -C "$WT" commit -q --author="Codex <codex@users.noreply.local>" \
    -m "chore: ${TASK} changes by Codex (${TASK})" \
    -m "$(head -c 3000 "$LAST_MSG")"
fi

if [ -z "$(git -C "$WT" log main..HEAD --oneline)" ]; then
  echo "Codex produced no changes on ${BRANCH}. See ${LAST_MSG}" >&2
  exit 1
fi

echo "Done. Branch: ${BRANCH}  Worktree: ${WT}"
echo "Commits:"; git -C "$WT" log main..HEAD --oneline
echo "Codex summary: ${LAST_MSG}"
