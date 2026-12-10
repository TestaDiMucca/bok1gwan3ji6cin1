#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Keep runtime selection consistent with the other focused checks.
source scripts/check-node.sh

# Reuse this workstation's existing browser installation when available.
# An explicit setting always takes precedence; other machines use Playwright defaults.
if [[ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" && -d /private/tmp/baseball-playwright ]]; then
  export PLAYWRIGHT_BROWSERS_PATH=/private/tmp/baseball-playwright
fi

exec npm run test:e2e -- "$@"
