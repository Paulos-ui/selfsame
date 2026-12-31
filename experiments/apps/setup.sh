# What each machine runs: IMAGE, COMMAND, PORT and any extra flags for vx. Read by the scripts beside this folder.
# redis, nginx and mariadb are the official images. nginx only gets a config that prints its own request id.
APPS=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

setup() {
  EXTRA=()
  PORT=8080
  case $1 in
    redis) IMAGE=docker.io/library/redis:8; COMMAND=(redis-server --save ""); PORT=6379 ;;
    nginx) IMAGE=docker.io/library/nginx:1.29
      COMMAND=(sh -c 'echo "server { listen 8080; location / { return 200 \"\$request_id\\n\"; } }" > /etc/nginx/conf.d/default.conf; exec nginx -g "daemon off;"') ;;
    nginx-tls) IMAGE=docker.io/library/nginx:1.29; PORT=8443
      openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj /CN=localhost -keyout /tmp/sf-key.pem -out /tmp/sf-cert.pem 2>/dev/null
      EXTRA=(--env "KEY=$(cat /tmp/sf-key.pem)" --env "CERT=$(cat /tmp/sf-cert.pem)")
      COMMAND=(sh -c 'echo "$KEY" > /etc/nginx/key.pem; echo "$CERT" > /etc/nginx/cert.pem; echo "server { listen 8443 ssl; ssl_certificate /etc/nginx/cert.pem; ssl_certificate_key /etc/nginx/key.pem; }" > /etc/nginx/conf.d/default.conf; exec nginx -g "daemon off;"') ;;
    mariadb) IMAGE=docker.io/library/mariadb:11.8
      # The image's /run/mysqld is not there in a machine, and the entrypoint stops without it.
      # The shell stays when the database ends, so that its log can be read.
      COMMAND=(sh -c 'install -d -o mysql -g mysql /run/mysqld; docker-entrypoint.sh mariadbd; echo "mariadbd ended with code $?"; sleep 600'); PORT=3306; EXTRA=(--env MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1) ;;
    node) IMAGE=docker.io/library/node:24-slim; COMMAND=(node -e "$(cat "$APPS/server.js")") ;;
    python) IMAGE=docker.io/library/python:3.13-slim; COMMAND=(python -c "$(cat "$APPS/server.py")") ;;
    # Its own generator, which no list of known generators holds.
    homemade) IMAGE=docker.io/library/node:24-slim; COMMAND=(node -e "$(cat "$APPS/homemade.js")") ;;
    # The image makes its host keys at its first start, so every clone of a point has the same ones.
    ssh) IMAGE=docker.io/atmoz/sftp:debian; PORT=22
      COMMAND=(sh -c 'mkdir -p /run/sshd && exec /entrypoint selfsame:selfsame:::upload') ;;
    # Draws from the kernel every time, so it has to pass.
    python-safe) IMAGE=docker.io/library/python:3.13-slim; COMMAND=(python -c "$(grep -v getrandbits "$APPS/server.py" | sed 's/^import random, /import /')") ;;
    # Writes a machine id at its first start, as systemd does, then serves only what it draws from the kernel. So the
    # id is the one thing a clone can share with its source.
    identity) IMAGE=docker.io/library/python:3.13-slim
      COMMAND=(sh -c 'tr -d - < /proc/sys/kernel/random/uuid > /etc/machine-id; exec python -c "$0"' "$(grep -v getrandbits "$APPS/server.py" | sed 's/^import random, /import /')") ;;
    *) echo "unknown case: $1" >&2; return 2 ;;
  esac
}

id() { jq -er .id; }

# repair_flags CASE [HOLD]: sets FLAGS to what a machine of this case needs to be repaired. With HOLD, in milliseconds,
# its programs stand still for a capture until the source is released, or that time is over.
repair_flags() {
  local program hold=${2:+\"hold\":$2}
  case $1 in
    nginx | nginx-tls) FLAGS=(--service selfsame ${hold:+--config "selfsame={$hold}"}); return ;;
    # Nothing to restart: the repair only writes a new /etc/machine-id, or new host keys that sshd reads on HUP.
    identity | ssh) FLAGS=(--service selfsame); return ;;
    redis) program=redis-server ;;
    node | homemade) program=node ;;
    python) program=python3.13 ;;
    *) echo "no repair for: $1" >&2; return 2 ;;
  esac
  # These have no way to reload, so init starts them again. What they held in memory is lost.
  FLAGS=(--service selfsame --config "selfsame={${hold:+$hold,}\"programs\":[{\"program\":\"$program\",\"how\":\"restart\"}]}" --when-it-ends restart)
}

# start CASE NAME [FLAGS...]: runs what setup chose in a machine of its own, waits until it listens, and sets MACHINE and NETWORK.
# Its address is ADDRESS, when that is set. MEMORY and WAIT, in seconds, change the usual 1G and 90. With no COMMAND the image's own runs.
start() {
  local c=$1 name=$2 boot hex i
  shift 2
  NETWORK=$(vx network create --name "app-$name" --json | id)
  boot=$(vx disk from-image "$IMAGE" --name "app-$name" --json | id)
  vx disk wait "$boot"
  MACHINE=$(vx machine create "$boot" --name "$name" --memory "${MEMORY:-1G}" --net "eth0=$NETWORK${ADDRESS:+:$ADDRESS}" ${EXTRA[@]+"${EXTRA[@]}"} "$@" --wait --json ${COMMAND[@]+-- "${COMMAND[@]}"} | id)
  hex=$(printf '%04X' "$PORT")
  for i in $(seq "${WAIT:-90}"); do
    vx machine exec "$MACHINE" -- sh -c "cat /proc/net/tcp /proc/net/tcp6 | grep -q ':$hex [0-9A-F:]* 0A'" 2>/dev/null && return
    sleep 1
  done
  echo "$c never listened on port $PORT" >&2
  vx machine logs "$MACHINE" --tail 60 >&2 || true
  return 2
}
