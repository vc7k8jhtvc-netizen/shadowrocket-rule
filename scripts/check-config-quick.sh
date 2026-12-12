#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
node "$root/scripts/sync-ai-rules.js" --check
node "$root/scripts/sync-proxy-groups.js" --check
node "$root/scripts/sync-version.js" --check
node "$root/scripts/check-shadowrocket-routing.js"
node "$root/scripts/check-claude-routing.js"
node "$root/scripts/check-version.js"
