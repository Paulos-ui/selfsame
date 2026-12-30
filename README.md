# Selfsame

Clone a running machine and you clone its memory, including the numbers its programs believe are random. Selfsame looks for values that a clone repeats from its source.

Built for the [virtax holiday hackathon](https://virtax.dev/hackathon/), 21 December 2026 to 2 January 2027. All code here was written during the hackathon.

## Status

The problem is real and common: [a survey](#the-survey) of 34 widely used images found 15 of 30 that repeat random values in a clone. A detector finds them, a [repair](repair) renews them, and holding the programs for a capture closes the time in which a clone answers before its repair. On real virtax it catches [Redis, nginx, Node.js and Python](https://github.com/Paulos-ui/selfsame/actions/runs/51943134843) and passes a Python server that only uses safe sources. MariaDB 11.8 passed too: its login salt differs in each clone.

In [the run of 26 December 2026](https://github.com/Paulos-ui/selfsame/actions/runs/51874488797) on virtax 0.1.21, source and clone were each asked for five new values after the clone was made:

| App | Value | Same in clone | Same in separate machine |
|---|---|---|---|
| Redis 8 | `ACL GENPASS` | 5 of 5 | 0 |
| nginx 1.29 | `$request_id` | 5 of 5 | 0 |
| Node.js 24 | `crypto.randomUUID` | 5 of 5 | 0 |
| Node.js 24 | `crypto.randomBytes` | 5 of 5 | 0 |
| Node.js 24 | `Math.random` | 5 of 5 | 0 |
| Python 3.13 | `random.getrandbits` | 5 of 5 | 0 |
| Python 3.13 | `uuid.uuid4` | 0 of 5 | 0 |
| Python 3.13 | `secrets.token_hex` | 0 of 5 | 0 |

Values read straight from the kernel never repeated. [A second run](https://github.com/Paulos-ui/selfsame/actions/runs/51939594223) the same day gave the same counts. Each run makes one clone per app.

## The repair

`repair/` is a virtax guest service. Init tells it when a machine has started from a point, and it gives the programs inside new random state. In [its second real run](https://github.com/Paulos-ui/selfsame/actions/runs/51998302171) each app was checked without it and with it:

| App | How | Without | With | Took, in one clone |
|---|---|---|---|---|
| nginx 1.29 | reload | repeats | differs | 227 ms |
| nginx 1.29 with TLS | reload | repeats | differs | 226 ms |
| Python 3.13 | restart | repeats | differs | 1.5 s |
| Redis 8 | restart | repeats | differs | 1.5 s |
| Node.js 24 | restart | repeats | differs | 1.4 s |

In [the first run](https://github.com/Paulos-ui/selfsame/actions/runs/51994342149) one Node.js clone was not renewed, because Node.js did not end when asked to. That is fixed.

A reload keeps nginx's open connections. **A restart loses what the program held only in memory**, so it happens only when the service's config names the program, and the machine needs `--when-it-ends restart`:

```sh
vx machine create ... --service selfsame --when-it-ends restart \
  --config 'selfsame={"programs":[{"program":"redis-server","how":"restart"}]}'
```

**By itself, the repair is late: a clone gives copied values until it is done.** [A test](experiments/window) knocks on the clone's address from before the clone exists and compares each answer with what the source said next. In [this run](https://github.com/Paulos-ui/selfsame/actions/runs/52157238680), with three clones for each way:

| App | Without repair | Repair alone | Programs held for the capture |
|---|---|---|---|
| nginx 1.29 | copied to the end | copied for 493 to 514 ms | none copied in 6,809 answers |
| Node.js 24 | copied to the end | copied for 197 to 198 ms | none copied in 6,135 answers |
| Python 3.13 | copied to the end | copied for 204 to 207 ms | none copied in 5,993 answers |
| Redis 8 | copied to the end | copied for 254 to 271 ms | none copied in 5,900 answers |

Times count from the clone's first answer. The held clones shared no value with each other either. Virtax gives a hook five seconds, then lets the clone go on without it.

### Holding the programs for a capture

This closes that gap. It is off unless the config asks, with the longest time in milliseconds that the programs may stand still:

```sh
--config 'selfsame={"hold":5000,"programs":[{"program":"redis-server","how":"restart"}]}'
```

The programs are stopped before the capture, so a clone starts with them stopped. There, they only answer again once renewed. The source has the same memory and cannot tell that it is not the clone, so whoever captures has to say so. One command does both:

```sh
POINT=$(node src/cli.ts capture "$SOURCE" --name before-deploy)
```

It refuses a machine without the guest service or without a hold, and prints the point's id once the capture is over and the source has been let go. Its exit code is 1 if the programs did not stand still to the end, so that a script does not clone that point. Stopped with Ctrl-C, or after a failure, it still lets the source go and removes the point. Without the command, call `/selfsame.Repair/Release` on the source yourself after `vx point wait`. If nobody does, the source goes on by itself when the hold is over. What it costs:

- The source answers nothing from the start of the capture until the release: 331 to 579 ms in that run, one capture per app.
- A clone's first answer comes later, by about 0.4 s for nginx and 1.4 to 1.7 s for the programs that restart.
- A clone's programs that are set to restart end at once, without a chance to save. For nginx, connections that were open at the capture are cut in the clone.
- A clone's program that cannot be renewed stays stopped, as no answer is better than a copied one.
- If the capture, or a clone's start, takes longer than the hold, a clone may go on before its repair.

## The detector

```sh
npm ci --ignore-scripts
export VIRTAX_API=... VIRTAX_API_KEY=...
node src/cli.ts check MACHINE
node src/cli.ts check MACHINE --probe 'ids=psql -Atc "select gen_random_uuid()"'
```

It needs Node.js 22.18 or later, and a running machine made from a container image that has `sh`, `cat` and `readlink`.

1. It captures a point of the machine, which pauses it for a moment, and starts a copy from it. The machine itself is asked nothing.
2. It uses the programs in that copy once, then clones the copy into two twins. Some programs only make their random state on first use, so twins of an idle program would look safe.
3. Each copy gets a network of its own and may send nothing out.
4. It finds the programs that listen inside, and asks each one in both twins for fresh values: HTTP headers and pages, the TLS handshake, Redis passwords, the MySQL login salt, the SSH key exchange. `--probe` adds a command of your own.
5. A value that changes from one request to the next, but turns up in both twins, is reported as repeating, with the program that gave it.
6. The copies, their disks, their networks and the points are removed.

The exit code is 0 for a pass, 1 when a value repeats, and 2 when nothing could be concluded. A check that found no random value never passes.

It cannot see:

- programs that do not listen on a port, unless a `--probe` asks them
- a random value that stays the same inside each twin, such as a token made once at start. It looks like a setting, so the JSON report lists it as constant
- values built by a program from a counter in a way that looks random. They are reported as repeating

## The survey

[A survey](experiments/survey) runs the detector on 34 widely used images on real virtax, one image per GitHub runner: databases and caches, web servers and proxies, SSH servers, applications, and language runtimes. It asks each what any client could ask: a TLS handshake, the page that hands out a session, a Redis password, a database login salt. For PostgreSQL, ClickHouse and Vault it also runs one query inside each clone. Each language runtime serves a few lines that print what its usual random functions give.

**In [the first run](https://github.com/Paulos-ui/selfsame/actions/runs/52595039936), on 29 December 2026, 15 of the 30 images that started repeat random values in a clone.** 13 showed no repeat, 2 gave nothing random to compare, and 4 did not start with my setup.

| Image | Kind | Result | What repeats in the clone |
|---|---|---|---|
| `redis:8` | database | **repeats** | `ACL GENPASS` passwords |
| `valkey/valkey:8` | database | **repeats** | `ACL GENPASS` passwords |
| `eqalpha/keydb:latest` | database | **repeats** | `ACL GENPASS` passwords |
| `mysql:8.4` | database | **repeats** | the login salt |
| `mariadb:11.8` | database | no repeat seen | |
| `postgres:17` | database | no repeat seen | |
| `clickhouse/clickhouse-server:25.8` | database | no repeat seen | |
| `couchdb:3` | database | nothing to compare | |
| `nginx:1.29` | web server | **repeats** | the TLS server random |
| `haproxy:3.2` | web server | **repeats** | the TLS server random |
| `httpd:2.4` | web server | no repeat seen | |
| `caddy:2` | web server | no repeat seen | |
| `traefik:v3` | web server | no repeat seen | |
| `envoyproxy/envoy:v1.34-latest` | web server | no repeat seen | |
| `kong:3.9` | web server | did not start | |
| `linuxserver/openssh-server` | SSH | no repeat seen | |
| `atmoz/sftp:debian` | SSH | did not start | |
| `gitea/gitea:1` | app | **repeats** | the script nonce of the sign-in page |
| `quay.io/jupyter/base-notebook:python-3.12` | app | **repeats** | a value on the sign-in page |
| `phpmyadmin:5` | app | no repeat seen | |
| `adminer:5` | app | no repeat seen | |
| `redmine:6` | app | no repeat seen | |
| `hashicorp/vault:1.20` | app | no repeat seen | |
| `jenkins/jenkins:lts-jdk21` | app | nothing to compare | |
| `quay.io/keycloak/keycloak:26.3` | app | did not start | |
| `syncthing/syncthing:2` | app | did not start | |
| `node:24-slim` | runtime | **repeats** | `crypto.randomUUID`, `crypto.randomBytes`, `Math.random` |
| `oven/bun:1` | runtime | **repeats** | `crypto.randomUUID`, `crypto.getRandomValues`, `Math.random` |
| `denoland/deno:2.9.10` | runtime | **repeats** | `crypto.randomUUID`, `crypto.getRandomValues`, `Math.random` |
| `python:3.13-slim` | runtime | **repeats** | `random.getrandbits` |
| `ruby:3.4-slim` | runtime | **repeats** | `rand` |
| `golang:1.25` | runtime | **repeats** | `math/rand/v2` |
| `eclipse-temurin:21-jdk` | runtime | **repeats** | `java.util.Random`, `ThreadLocalRandom` |
| `php:8.4-cli` | runtime | no repeat seen | |

Each image ran once, in one clone pair, so this is one observation per image. The nginx and HAProxy result is the TLS handshake itself: two clones send the same server random to their clients. Caddy, Traefik and Envoy, which use other TLS libraries, did not. In the language runtimes, the functions meant for security in Python, Ruby and Java gave different values, and so did both of PHP's, while the JavaScript runtimes repeated even `crypto.randomUUID`. I have not yet looked into what the Jupyter value is.

What it can and cannot say:

- "Repeats" means that two clones of one running machine gave the same random value. The cause is the clone, not a fault of that software in normal use.
- "No repeat seen" covers only what was asked. Other parts of the same program may still repeat.
- The setups are mine and kept small. Some images needed a certificate or a setting to start, and those are in [the list](experiments/survey/cases.json). An image that does not start is reported as such, not left out.

To run one image yourself: `bash experiments/survey/run.sh redis`, with `VIRTAX_API` and `VIRTAX_API_KEY` set.

## The experiment

[`experiments/clone/run.sh`](experiments/clone/run.sh) starts an app, lets it draw a few values, clones the running machine and asks both machines for new ones.

| App | Values compared |
|---|---|
| Redis 8, official image | `ACL GENPASS` passwords |
| nginx 1.29, official image | `$request_id` |
| Node.js 24, small test server | `crypto.randomUUID`, `crypto.randomBytes`, `Math.random` |
| Python 3.13, small test server | `random.getrandbits`, `uuid.uuid4`, `secrets.token_hex` |

Two controls must never repeat: values read straight from the kernel, and values from a machine booted separately from the same image. If either repeats, the run fails as invalid.

It needs a virtax cluster, `vx` signed in, `jq` and Python 3:

```sh
bash experiments/clone/run.sh
CASES=redis bash experiments/clone/run.sh
```

[The workflow](.github/workflows/clone-experiment.yml) installs virtax on a GitHub runner and runs all four. [Another](.github/workflows/detector.yml) runs the detector on the same apps, on nginx with TLS, on MariaDB, and on a Python server that has to pass.

## Tests

```sh
npm run check
npm test
python3 tests/test_report.py
```
