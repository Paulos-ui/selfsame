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
    mariadb) IMAGE=docker.io/library/mariadb:11.8; 
      # The image's /run/mysqld is not there in a machine, and the entrypoint stops without it.
      # The shell stays when the database ends, so that its log can be read.
      COMMAND=(sh -c 'install -d -o mysql -g mysql /run/mysqld; docker-entrypoint.sh mariadbd; echo "mariadbd ended with code $?"; sleep 600'); PORT=3306; EXTRA=(--env MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1) ;;
    node) IMAGE=docker.io/library/node:24-slim; COMMAND=(node -e "$(cat "$APPS/server.js")") ;;
    python) IMAGE=docker.io/library/python:3.13-slim; COMMAND=(python -c "$(cat "$APPS/server.py")") ;;
    # Draws from the kernel every time, so it has to pass.
    python-safe) IMAGE=docker.io/library/python:3.13-slim; COMMAND=(python -c "$(grep -v getrandbits "$APPS/server.py" | sed 's/^import random, /import /')") ;;
    *) echo "unknown case: $1" >&2; return 2 ;;
  esac
}
