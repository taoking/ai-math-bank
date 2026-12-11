#!/usr/bin/env bash
# Prepare a Codex task for the product owner to run by hand.
# Creates the local worktree + branch and prints what to run.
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
  Brief:    ${BRIEF_ABS}

Run (interactive, paste the brief as the first message):
  cd "${WT}" && codex

Or non-interactive:
  cd "${WT}" && codex exec -s workspace-write - < "${BRIEF_ABS}"

When Codex finishes, tell the coordinator "${TASK} 完成". Do not commit; the coordinator commits.
EOF
