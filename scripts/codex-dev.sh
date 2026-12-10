#!/usr/bin/env bash
# Dispatch a development task to Codex in an isolated git worktree,
# then push the branch and open a PR.
# Usage: scripts/codex-dev.sh <issue-number> <branch-name> <brief-file>
set -euo pipefail

ISSUE="${1:?issue number}"
BRANCH="${2:?branch name, e.g. feat/12-import-page}"
BRIEF="${3:?brief file}"

REPO_ROOT="$(git rev-parse --show-toplevel)"
WT_ROOT="${REPO_ROOT}/../ai-math-bank-worktrees"
WT="${WT_ROOT}/${BRANCH//\//-}"
LOG_DIR="${REPO_ROOT}/.codex-runs"
mkdir -p "$WT_ROOT" "$LOG_DIR"
BRIEF_ABS="$(cd "$(dirname "$BRIEF")" && pwd)/$(basename "$BRIEF")"
LAST_MSG="${LOG_DIR}/${ISSUE}-last-message.md"
EVENTS="${LOG_DIR}/${ISSUE}-events.jsonl"

git -C "$REPO_ROOT" fetch origin main
if [ ! -d "$WT" ]; then
  git -C "$REPO_ROOT" worktree add -b "$BRANCH" "$WT" origin/main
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

if [ -z "$(git -C "$WT" log origin/main..HEAD --oneline)" ]; then
  echo "Codex made no commits on ${BRANCH}. See ${LAST_MSG}" >&2
  exit 1
fi

git -C "$WT" push -u origin "$BRANCH"
gh pr create \
  --repo taoking/ai-math-bank \
  --head "$BRANCH" \
  --base main \
  --title "$(git -C "$WT" log -1 --format=%s)" \
  --label dev:codex \
  --body "$(printf 'Closes #%s\n\n## Codex 摘要\n\n%s\n' "$ISSUE" "$(cat "$LAST_MSG")")"
