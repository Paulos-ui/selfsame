#!/usr/bin/env bash
# Measures whether a clone answers before its repair is done. Usage: run.sh CASE
set -euo pipefail
cd "$(dirname "$0")"
. ../apps/setup.sh
OUT=${OUT:-$PWD/results}
mkdir -p "$OUT"
c=$1 CLONES=${CLONES:-3}
kind=http
block=10.64.77
[ "$c" != redis ] || kind=redis
ask() { vx machine exec "$prober" -- node -e "$(cat probe.js)" "$@"; }

for mode in plain repaired held; do
  setup "$c"
  FLAGS=()
  ADDRESS=$block.10
  case $mode in
    repaired) repair_flags "$c" ;;
    held) repair_flags "$c" 10000 ;;
  esac
  start "$c" "$c-$mode" ${FLAGS[@]+"${FLAGS[@]}"}

  # The one that asks, on the same network.
  boot=$(vx disk from-image docker.io/library/node:24-slim --name "prober-$mode" --json | id)
  vx disk wait "$boot"
  prober=$(vx machine create "$boot" --name "prober-$mode" --cpus 2 --memory 1G --net "eth0=$NETWORK" --wait --json -- sleep infinity | id)

  # Used once first, as some programs make their random state only then.
  ask ask "$ADDRESS" "$PORT" "$kind" 1 > /dev/null
  point=$(vx machine capture "$MACHINE" --name "$c-$mode" --json | id)
  vx point wait "$point"
  # The source stands still until it is told that the capture is over. Its clones are not told.
  [ "$mode" != held ] || vx machine call "$MACHINE" selfsame /selfsame.Repair/Release < /dev/null | tee "$OUT/$c-held-source.txt"
  ask ask "$ADDRESS" "$PORT" "$kind" 3000 > "$OUT/$c-$mode-expected.json"

  for n in $(seq "$CLONES"); do
    disk=$(vx disk copy "$(vx point get "$point" --json | jq -er '.disks[] | select(.name == "boot") | .disk')" --name "$c-$mode-$n" --json | id)
    vx disk wait "$disk"
    at=$block.$((n + 10))
    log=$(mktemp)
    ask watch "$at" "$PORT" "$kind" 12 > "$OUT/$c-$mode-clone$n.json" 2> "$log" &
    watching=$!
    for i in $(seq 50); do grep -q watching "$log" && break; sleep 0.1; done
    grep -q watching "$log" || { echo "the watcher did not start" >&2; cat "$log" >&2; exit 2; }
    clone=$(vx machine create "$disk" --point "$point" --name "$c-$mode-$n" --net "eth0=$NETWORK:$at" --wait --json | id)
    wait "$watching"
    [ "$mode" = plain ] || vx machine call "$clone" selfsame /selfsame.Repair/Last < /dev/null | tee -a "$OUT/$c-repairs.txt"
    vx machine stop "$clone" --wait > /dev/null
  done
  vx machine stop "$MACHINE" --wait > /dev/null
  vx machine stop "$prober" --wait > /dev/null
  block=10.64.$((${block##*.} + 1))
done
node report.mjs "$OUT" "$c" | tee "$OUT/$c.md"
