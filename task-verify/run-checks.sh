#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if ! command -v node >/dev/null 2>&1; then
  for candidate_dir in "$HOME/.local/bin" /home/feedback/.local/bin /usr/local/bin /usr/bin; do
    if [ -x "$candidate_dir/node" ]; then
      export PATH="$candidate_dir:$PATH"
      break
    fi
  done
fi

node --version

node --expose-gc task-verify/prerender-acceptance.js
node --expose-gc task-verify/prerender-bench.js --strict --samples=3
node --expose-gc task-verify/prerender-css-cache.js --strict

echo "PRERENDER BATCH CHECKS OK"
