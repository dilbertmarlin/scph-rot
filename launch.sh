#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)'; then
    printf '%s\n' '[SCPH-ROT] Install Node.js 18 or newer, then run ./launch.sh again.' >&2
    exit 1
fi
exec node scripts/launch.js
