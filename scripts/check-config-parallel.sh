#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
CHECK_MODE=parallel exec bash "$root/check-config.sh" "$@"
