#!/usr/bin/env bash
# Runs the detector on real machines. Usage: run.sh CASE [EXPECTED EXIT CODE]
# With no expected code, both a pass and a fail are results; anything else is an error.
set -euo pipefail
cd "$(dirname "$0")"
. ../apps/setup.sh
OUT=${OUT:-$PWD/results}
mkdir -p "$OUT"
c=$1 want=${2:-}
setup "$c"
start "$c" "$c"

code=0
SECONDS=0
node ../../src/cli.ts check "$MACHINE" --json "$OUT/$c.json" | tee "$OUT/$c.txt" || code=$?
echo "took ${SECONDS}s, exit code $code" | tee -a "$OUT/$c.txt"

# Only what this script made may be left.
left=$(for kind in machine point; do vx --json "$kind" list | jq -r ".${kind}s[].name"; done | grep -c '^selfsame-' || true)
[ "$left" = 0 ] || { echo "the detector left $left things behind" >&2; exit 2; }
if [ -n "$want" ]; then [ "$code" = "$want" ]; else [ "$code" -le 1 ]; fi
