#!/usr/bin/env bash
# Does a clone of a running machine repeat the "random" values of its source?
#
# For each app: start it, let it draw a few values, clone the running machine, then ask source and clone for new values.
# Two controls run beside it: a machine booted separately from the same image, and values read straight from the kernel.
# Neither may repeat. If one does, the experiment is broken and proves nothing.
set -euo pipefail
cd "$(dirname "$0")"
OUT=${OUT:-results}
DRAWS=${DRAWS:-5}
CASES=${CASES:-redis nginx node python}
mkdir -p "$OUT"

id() { jq -er .id; }

# What each machine runs. redis and nginx are the official images; nginx only gets a config that prints its own request id.
setup() {
  case $1 in
    redis) IMAGE=docker.io/library/redis:8; COMMAND=(redis-server --save "") ;;
    nginx) IMAGE=docker.io/library/nginx:1.29
      COMMAND=(sh -c 'echo "server { listen 8080; location / { return 200 \"\$request_id\\n\"; } }" > /etc/nginx/conf.d/default.conf; exec nginx -g "daemon off;"') ;;
    node) IMAGE=docker.io/library/node:24-slim; COMMAND=(node -e "$(cat apps/server.js)") ;;
    python) IMAGE=docker.io/library/python:3.13-slim; COMMAND=(python -c "$(cat apps/server.py)") ;;
    *) echo "unknown case: $1" >&2; return 2 ;;
  esac
}

# One draw, as lines of "label<TAB>value". Runs inside the machine, against the process that was already running.
draw_script() {
  case $1 in
    redis) echo 'printf "ACL GENPASS\t%s\n" "$(redis-cli ACL GENPASS)"' ;;
    nginx) echo 'printf "\$request_id\t%s\n" "$(curl -fsS http://127.0.0.1:8080/)"' ;;
    node) echo 'node -e "fetch(\"http://127.0.0.1:8080\").then(r=>r.text()).then(t=>process.stdout.write(t))"' ;;
    python) echo 'python -c "import urllib.request as u;print(u.urlopen(\"http://127.0.0.1:8080\").read().decode(),end=\"\")"' ;;
  esac
  echo 'printf "kernel urandom\t%s\n" "$(od -An -N16 -tx1 /dev/urandom | tr -d " \n")"'
}

draw() { # case machine count
  vx machine exec "$2" -- sh -c "set -e; i=0; while [ \$i -lt $3 ]; do $(draw_script "$1" | paste -sd';'); i=\$((i+1)); done"
}

ready() { # case machine: the app answers, and its generator has been used once
  local i
  for i in $(seq 60); do
    if draw "$1" "$2" 1 >/dev/null 2>&1; then return; fi
    sleep 0.5
  done
  echo "$1 did not answer in machine $2:" >&2
  draw "$1" "$2" 1 >&2
}

run_case() {
  local c=$1 dir="$OUT/$1" boot spare source fresh point frozen copy clone
  mkdir -p "$dir"
  setup "$c"
  echo "== $c ($IMAGE)"
  boot=$(vx disk from-image "$IMAGE" --name "sf-$c-boot" --json | id)
  vx disk wait "$boot"
  spare=$(vx disk copy "$boot" --name "sf-$c-fresh" --json | id)
  vx disk wait "$spare"

  source=$(vx machine create "$boot" --name "sf-$c-source" --memory 512M --net "eth0=$NET" --wait --json -- "${COMMAND[@]}" | id)
  fresh=$(vx machine create "$spare" --name "sf-$c-separate" --memory 512M --net "eth0=$NET" --wait --json -- "${COMMAND[@]}" | id)
  ready "$c" "$source"
  ready "$c" "$fresh"

  point=$(vx machine capture "$source" --name "sf-$c-point" --json | id)
  vx point wait "$point"
  frozen=$(vx point get "$point" --json | jq -er '.disks[] | select(.name == "boot") | .disk')
  copy=$(vx disk copy "$frozen" --name "sf-$c-clone" --json | id)
  vx disk wait "$copy"
  clone=$(vx machine create "$copy" --point "$point" --name "sf-$c-clone" --memory 512M --net "eth0=$NET" --wait --json | id)

  draw "$c" "$source" "$DRAWS" > "$dir/source.tsv"
  draw "$c" "$clone" "$DRAWS" > "$dir/clone.tsv"
  draw "$c" "$fresh" "$DRAWS" > "$dir/separate.tsv"
  echo "$IMAGE" > "$dir/image.txt"

  local m
  for m in "$source" "$clone" "$fresh"; do
    vx machine stop "$m" --wait >/dev/null
    vx machine remove "$m" --disks all >/dev/null
  done
  vx point remove "$point" >/dev/null
}

NET=$(vx network create --name selfsame --json | id)
for c in $CASES; do run_case "$c"; done
vx network remove "$NET" >/dev/null
"${PYTHON:-python3}" report.py "$OUT"
