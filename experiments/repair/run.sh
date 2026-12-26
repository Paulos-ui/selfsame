#!/usr/bin/env bash
# Checks one app twice: as it is, where it must repeat, and with the repair, where it must not. Usage: run.sh CASE
set -euo pipefail
cd "$(dirname "$0")"
. ../apps/setup.sh
OUT=${OUT:-$PWD/results}
mkdir -p "$OUT"
c=$1
case $c in
  nginx | nginx-tls) flags=(--service selfsame) ;;
  redis) flags=(redis-server) ;;
  node) flags=(node) ;;
  python) flags=(python3.13) ;;
  *) echo "no repair for: $c" >&2; exit 2 ;;
esac
if [ "${flags[0]}" != --service ]; then
  # These have no way to reload, so init starts them again. What they held in memory is lost.
  flags=(--service selfsame --config "selfsame={\"programs\":[{\"program\":\"${flags[0]}\",\"how\":\"restart\"}]}" --when-it-ends restart)
fi

check() { # name expected
  local code=0
  node ../../src/cli.ts check "$MACHINE" --json "$OUT/$c-$1.json" | tee "$OUT/$c-$1.txt" || code=$?
  echo "$c $1: exit code $code, expected $2" | tee -a "$OUT/$c-$1.txt"
  [ "$code" = "$2" ] || failed=1
}

failed=
setup "$c"
start "$c" "$c-before"
check before 1
vx machine stop "$MACHINE" --wait >/dev/null

start "$c" "$c-after" "${flags[@]}"
check after 0

# One clone by hand, to read what the repair says it did and how long it took.
point=$(vx machine capture "$MACHINE" --name "$c-point" --json | id)
vx point wait "$point"
disk=$(vx disk copy "$(vx point get "$point" --json | jq -er '.disks[] | select(.name == "boot") | .disk')" --name "$c-clone" --json | id)
vx disk wait "$disk"
net=$(vx network create --name "$c-clone" --json | id)
clone=$(vx machine create "$disk" --point "$point" --name "$c-clone" --net "eth0=$net" --wait --json | id)
{
  echo "what the repair did in a clone:"
  vx machine call "$clone" selfsame /selfsame.Repair/Last < /dev/null
  vx machine logs "$clone" --tail 30
} 2>&1 | tee "$OUT/$c-repair.txt" || failed=1
grep -q '"renewed":true' "$OUT/$c-repair.txt" || failed=1
[ -z "$failed" ]
