#!/usr/bin/env bash
# Runs one image of the survey on real virtax and checks it. Usage: run.sh NAME
# Whatever the image does, the outcome is written to results/NAME.status.json, and the script ends well:
# an image that would not start is a result of the survey too. Only a fault of this script fails it.
# Each image is checked ROUNDS times, 3 unless set, each time from a capture of its own: results/NAME.1.json and so on.
set -euo pipefail
cd "$(dirname "$0")"
. ../apps/setup.sh
OUT=${OUT:-$PWD/results}
declare -F selfsame > /dev/null || selfsame() { node ../../src/cli.ts "$@"; }
mkdir -p "$OUT"
name=$1
field() { node case.mjs "$name" "$1"; }
list() { mapfile -d '' -t "$1" < <(node case.mjs "$name" "$2"); }
field image > /dev/null

IMAGE=$(field image) PORT=$(field port) MEMORY=$(field memory) WAIT=$(field wait)
EXTRA=() CHECK=()
list COMMAND command
list ENV env
for pair in ${ENV[@]+"${ENV[@]}"}; do EXTRA+=(--env "$pair"); done
app=$(field app)
[ -z "$app" ] || EXTRA+=(--env "APP=$(cat "$app")")
if [ "$(field tls)" = true ]; then
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj /CN=localhost \
    -keyout "$OUT/.key.pem" -out "$OUT/.cert.pem" 2> /dev/null
  EXTRA+=(--env "KEY=$(cat "$OUT/.key.pem")" --env "CERT=$(cat "$OUT/.cert.pem")")
  rm -f "$OUT/.key.pem" "$OUT/.cert.pem"
fi
path=$(field path)
[ -z "$path" ] || CHECK+=(--path "$path")
list PROBES probes
for probe in ${PROBES[@]+"${PROBES[@]}"}; do CHECK+=(--probe "$probe"); done

status() {
  node -e 'const [name, image, stage, codes, seconds] = process.argv.slice(1); console.log(JSON.stringify({ name, image, stage, codes: codes.split(" ").filter(Boolean).map(Number), seconds: Number(seconds) }))' \
    "$name" "$IMAGE" "$1" "$2" "$SECONDS" > "$OUT/$name.status.json"
}

SECONDS=0
# A program that ends is started again, so that the machine keeps running and its log can still be read.
if ! start "$name" "survey-$name" --when-it-ends restart 2> "$OUT/$name.start.txt"; then
  tail -n 60 "$OUT/$name.start.txt" >&2
  status "did not start" 2
  exit 0
fi
codes=""
for round in $(seq "${ROUNDS:-3}"); do
  code=0
  selfsame check "$MACHINE" ${CHECK[@]+"${CHECK[@]}"} --json "$OUT/$name.$round.json" > "$OUT/$name.$round.txt" || code=$?
  echo "round $round, exit code $code"
  cat "$OUT/$name.$round.txt"
  codes="$codes $code"
done
status checked "$codes"
