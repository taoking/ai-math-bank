#!/usr/bin/env bash
# Prepare a Codex task that the product owner runs by hand in Codex CLI.
# Only runs git: creates the local worktree + branch. Never invokes codex.
# Usage: scripts/codex-prep.sh <task-id, e.g. T008> <branch-name> <brief-file>
set -euo pipefail

TASK="${1:?task id}"
BRANCH="${2:?branch name, e.g. feat/T008-xxx}"
BRIEF="${3:?brief file}"

REPO_ROOT="$(git rev-parse --show-toplevel)"
WT_ROOT="$(cd "${REPO_ROOT}/.." && pwd)/ai-math-bank-worktrees"
WT="${WT_ROOT}/${BRANCH//\//-}"
BRIEF_ABS="$(cd "$(dirname "$BRIEF")" && pwd)/$(basename "$BRIEF")"
mkdir -p "$WT_ROOT"

if [ ! -d "$WT" ]; then
  git -C "$REPO_ROOT" worktree add -b "$BRANCH" "$WT" main
fi

cat <<EOF

${TASK} ready.
  Worktree: ${WT}
  Prompt:   ${BRIEF_ABS}

Open Codex CLI in the worktree and paste the prompt.
When Codex finishes, tell the coordinator "${TASK} 完成". Do not commit; the coordinator commits.
EOF
