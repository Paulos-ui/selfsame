#!/usr/bin/env bash
# Runs the detector on real machines. Usage: run.sh CASE [EXPECTED EXIT CODE]
# With no expected code, both a pass and a fail are results; anything else is an error.
set -euo pipefail
cd "$(dirname "$0")"
. ../apps/setup.sh
OUT=${OUT:-$PWD/results}
mkdir -p "$OUT"
c=$1 want=${2:-}
id() { jq -er .id; }
setup "$c"

net=$(vx network create --name "app-$c" --json | id)
boot=$(vx disk from-image "$IMAGE" --name "app-$c" --json | id)
vx disk wait "$boot"
machine=$(vx machine create "$boot" --name "$c" --memory 1G --net "eth0=$net" ${EXTRA[@]+"${EXTRA[@]}"} --wait --json -- "${COMMAND[@]}" | id)

hex=$(printf '%04X' "$PORT")
for i in $(seq 90); do
  vx machine exec "$machine" -- sh -c "cat /proc/net/tcp /proc/net/tcp6 | grep -q ':$hex [0-9A-F:]* 0A'" 2>/dev/null && break
  [ "$i" -lt 90 ] || { echo "$c never listened on port $PORT" >&2; vx machine logs "$machine" --tail 60 >&2 || true; exit 2; }
  sleep 1
done

code=0
SECONDS=0
node ../../src/cli.ts check "$machine" --json "$OUT/$c.json" | tee "$OUT/$c.txt" || code=$?
echo "took ${SECONDS}s, exit code $code" | tee -a "$OUT/$c.txt"

# Only what this script made may be left.
left=$(for kind in machine point; do vx --json "$kind" list | jq -r ".${kind}s[].name"; done | grep -c '^selfsame-' || true)
[ "$left" = 0 ] || { echo "the detector left $left things behind" >&2; exit 2; }
if [ -n "$want" ]; then [ "$code" = "$want" ]; else [ "$code" -le 1 ]; fi
