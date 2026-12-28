#!/bin/bash
# Keep the dedicated profile and all agent state outside the repository.
set -euo pipefail
export PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")/.."
if [[ ! -x node_modules/.bin/tsx ]]; then
  echo 'Run pnpm install --frozen-lockfile and pnpm exec playwright install chromium first.'
  exit 1
fi
if [[ "${JOBPILOT_LAUNCHER_DRY_RUN:-}" == 1 ]]; then
  echo "Dedicated runner ready at $PWD. No browser, model or application started."
  exit 0
fi
# Do not change the user's Ollama service or enable cloud routing.
export OLLAMA_HOST=127.0.0.1:11434
export OLLAMA_NO_CLOUD=1
if command -v ollama >/dev/null && ! curl --silent --fail --max-time 2 http://127.0.0.1:11434/api/tags >/dev/null; then
  ollama serve >/dev/null 2>&1 &
  local_model_pid=$!
  trap 'kill "$local_model_pid" 2>/dev/null || true' EXIT
  for i in {1..20}; do
    if curl --silent --fail --max-time 2 http://127.0.0.1:11434/api/tags >/dev/null; then break; fi
    sleep 0.5
  done
fi
node_modules/.bin/tsx runner/agent.mts
