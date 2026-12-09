#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Shells launched by Codex can still have an older Node version on PATH.
if [[ "$(node -p 'process.versions.node.split(".")[0]')" != "24" ]]; then
  nvm_script="${NVM_DIR:-$HOME/.nvm}/nvm.sh"
  if [[ ! -f "$nvm_script" ]]; then
    echo 'Browser tests need Node 24. Run nvm use first.' >&2
    exit 1
  fi
  source "$nvm_script" --no-use
  nvm use --silent 24
fi

# Reuse this workstation's existing browser installation when available.
# An explicit setting always takes precedence; other machines use Playwright defaults.
if [[ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" && -d /private/tmp/baseball-playwright ]]; then
  export PLAYWRIGHT_BROWSERS_PATH=/private/tmp/baseball-playwright
fi

exec npm run test:e2e -- "$@"
