#!/usr/bin/env bash
# Starts one app with the repair, captures it once, and clones it for MINUTES, then checks that no value was given by
# two clones, or by a clone and its source. Usage: run.sh CASE. MINUTES, PARALLEL and ASKS change the usual 20, 6, 150.
set -euo pipefail
cd "$(dirname "$0")"
. ../apps/setup.sh
OUT=${OUT:-$PWD/results}
mkdir -p "$OUT"
c=$1
setup "$c"
repair_flags "$c"
MEMORY=${MEMORY:-512M} start "$c" "soak-$c" "${FLAGS[@]}"
# Used once first, as some programs make their random state only then.
vx machine exec "$MACHINE" -- node -e 'require("http").get("http://127.0.0.1:8080", (r) => r.resume())' > /dev/null
point=$(vx machine capture "$MACHINE" --name "soak-$c" --json | id)
vx point wait "$point"

node soak.ts "$point" "$MACHINE" "$OUT" --minutes "${MINUTES:-20}" --parallel "${PARALLEL:-6}" --asks "${ASKS:-150}"

# Each file holds one clone's values once each, so a line seen twice was given by two of them. File 0 is the source.
mkdir -p "$OUT/sort"
shared=$(find "$OUT/values" -type f -exec cat {} + | LC_ALL=C sort -S 1G -T "$OUT/sort" | uniq -d | tee "$OUT/shared.txt" | wc -l)
rm -rf "$OUT/sort"
files=$(find "$OUT/values" -type f | wc -l)
jq --arg c "$c" --argjson shared "$shared" --argjson files "$files" '. + {case: $c, shared: $shared, files: $files}' "$OUT/summary.json" > "$OUT/summary.tmp"
mv "$OUT/summary.tmp" "$OUT/summary.json"
cat "$OUT/summary.json"
echo "values given by two of the $files files: $shared"
# The values themselves are too many to keep, and say nothing once compared.
rm -rf "$OUT/values"
[ "$shared" = 0 ] && [ "$(jq .repaired "$OUT/summary.json")" -gt 0 ]
