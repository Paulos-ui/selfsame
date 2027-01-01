<p align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="brand/logo-dark.svg">
<img src="brand/logo.svg" alt="Selfsame" width="300">
</picture>
</p>

<p align="center"><b>Finds and repairs the random values that a cloned virtual machine repeats from its source.</b><br>
Built on <a href="https://github.com/boxd-sh/virtax">virtax</a> for the virtax holiday hackathon, 21 December 2026 to 2 January 2027.</p>

<p align="center">
<a href=".github/workflows/detector.yml"><img src="https://github.com/Paulos-ui/selfsame/actions/workflows/detector.yml/badge.svg" alt="detector on virtax"></a>
<a href=".github/workflows/repair.yml"><img src="https://github.com/Paulos-ui/selfsame/actions/workflows/repair.yml/badge.svg" alt="repair on virtax"></a>
<a href=".github/workflows/clone-experiment.yml"><img src="https://github.com/Paulos-ui/selfsame/actions/workflows/clone-experiment.yml/badge.svg" alt="clone experiment on virtax"></a>
<a href=".github/workflows/soak.yml"><img src="https://github.com/Paulos-ui/selfsame/actions/workflows/soak.yml/badge.svg" alt="soak on virtax"></a>
</p>

virtax can clone a running machine in a moment, memory and all. That is what makes it fast, and it is also the catch: the programs inside wake up in every clone holding the same random state their source had. Redis hands out the same passwords. nginx sends the same TLS server random to clients of different clones. Node.js gives the same `crypto.randomUUID()`. The kernel's own randomness is renewed in a clone; the programs never ask for it again.

I wanted to know how real this is, so I measured it on virtax first and built the tools after:

- **`selfsame check`** proves it for one machine. It clones the machine into two isolated twins, asks both the same questions over the network, and reports every value that should be new each time but comes back the same in both.
- **A guest service** fixes it inside the machine. virtax calls it when a clone starts, and it reloads or restarts the programs that hold copied state.
- **`selfsame capture`** closes the last gap. It stops those programs just before the capture, so no clone ever answers with its source's values, and lets the source go once the point is kept.
- **It renews what names the machine too:** a new `/etc/machine-id` and new SSH host keys in every clone.
- **A survey** ran the check on 34 widely used images on real virtax 0.1.27, three rounds each. **17 of the 31 that started repeat random values, or files that name the machine, in a clone.**
- **A soak** then started 705,176 clones on 20 runners for over five hours. **Every one was repaired, and none of their 208,291,145 values was given twice.**

| In numbers | | From |
|---|---|---|
| Images surveyed on virtax 0.1.27 | 34, of which 17 of the 31 that started repeat | [survey run](https://github.com/Paulos-ui/selfsame/actions/runs/52885546673) |
| Clones started and repaired in one soak | **705,176 of 705,176**, none failed | [soak run](https://github.com/Paulos-ui/selfsame/actions/runs/53020775587) |
| Random values compared across those clones | **208,291,145**, none given by two clones or by a clone and its source | [soak run](https://github.com/Paulos-ui/selfsame/actions/runs/53020775587) |
| Slowest repair in the soak | 3,982 ms, inside the 5 s virtax gives a hook | [soak run](https://github.com/Paulos-ui/selfsame/actions/runs/53020775587) |
| Copied values from clones held for the capture | 0 in 30,940 answers, over five apps | [hold](https://github.com/Paulos-ui/selfsame/actions/runs/52157238680), [own generator](https://github.com/Paulos-ui/selfsame/actions/runs/53015807279) |

All code here was written during the hackathon.

![Real output of selfsame check on three machines](docs/check.svg)

<sub>Output of three checks on virtax 0.1.21, from <a href="https://github.com/Paulos-ui/selfsame/actions/runs/51994342067">this run</a>.</sub>

## Contents

- [What virtax renews, and what is left](#what-virtax-renews-and-what-is-left)
- [How it works](#how-it-works)
- [What it found: 34 images](#what-it-found-34-images)
- [Proving the problem first](#proving-the-problem-first)
- [The repair](#the-repair)
- [Holding the programs for a capture](#holding-the-programs-for-a-capture)
- [Using it](#using-it)
- [Check it yourself](#check-it-yourself)
- [How it is tested](#how-it-is-tested), with [the soak](#the-soak)
- [Related entries](#related-entries)
- [Design decisions](#design-decisions)
- [Limits](#limits)
- [Repository](#repository)

## What virtax renews, and what is left

A start from a point is virtax's own feature, and [its docs](https://docs.virtax.dev/concepts/points) say what a copy keeps. virtax gives each copy fresh kernel randomness (since 0.1.27 even the first random number after the start) and tells guest services that asked about the start. It leaves the rest to the programs: random state they already drew, and files such as `/etc/machine-id` that a system writes once and every copy of the point then shares.

virtax's own guide to [forking a running machine](https://docs.virtax.dev/build/fork) now warns about both under "Watch out for": a program must make again what has to differ, or be started again after the fork. That warning was added after [boxd-sh/virtax#3066](https://github.com/boxd-sh/virtax/issues/3066) reported the same Node.js repeat that Selfsame found, and the maintainers agreed it is the programs' job, not virtax's. [boxd-sh/virtax#2980](https://github.com/boxd-sh/virtax/issues/2980) was the kernel's own first number, fixed in 0.1.27. What the guide cannot say is which of your programs this applies to.

That second half is what Selfsame is for. It measures, over the network, what each program inside actually hands out, repairs it with the hook virtax provides, and holds the programs during a capture so that no copy answers before it is repaired. It also compares the files that name a machine, and writes each copy a machine id of its own.

## How it works

![How Selfsame works on virtax](docs/how-it-works.svg)

**The detector** ([`src/`](src)) never asks the machine you give it anything. It captures a point of it, starts a rehearsal copy from that point, and uses each program in the copy once, because some programs only make their random state on first use: twins of an idle program would look safe. Then it captures the copy and starts two twins from it. Each twin gets a network of its own with no way out, so it cannot reach what its source reaches. In both twins it finds the programs that listen, and asks each the same questions:

| Protocol | What it asks for |
|---|---|
| TLS | the server random and key share of a fresh handshake |
| HTTP | random-looking headers, cookies and page values, on `/` or the page given with `--path` |
| Redis | `ACL GENPASS` |
| MySQL and MariaDB | the salt in the server's first packet |
| SSH | the cookie of the key exchange |
| any | a shell command of your own with `--probe` |

A value counts as random only if it changes from one request to the next inside a twin. If such a value turns up in both twins, it repeats, and the report names the program that gave it. Then every copy, disk, network and point is removed, also when the check is stopped or fails.

**The repair** ([`repair/`](repair)) is a guest service written in Go. It answers virtax's guest hooks over gRPC on a unix socket. After a machine starts from a point, it reloads nginx (SIGHUP) or restarts the programs its config names (SIGKILL, and virtax starts them again with `--when-it-ends restart`). With a `hold` in its config it also stops those programs (SIGSTOP) before a capture, waits until each of their processes is seen standing still, and only then lets the capture go on.

The virtax parts it uses:

| virtax | Used for |
|---|---|
| `machine.capture`, `point.get` | the moment that twins and clones start from |
| `machine.create` from a point, `disk.copy` | the rehearsal copy and the two twins |
| `network.create` with `egress: false` | twins that cannot reach anything outside |
| `machine.tunnel` | asking each twin's ports from outside, the way a client would |
| `machine.exec` | finding listening programs from `/proc`, and running `--probe` commands |
| guest services, hooks `before-capture` and `after-start-from-point` | the repair and the hold, inside the machine |
| `machine.service(...).unary` | `selfsame capture` releasing the source |
| `machine.remove`, `network.remove`, `point.remove` | leaving nothing behind |

## What it found: 34 images

![Survey: 17 of 31 widely used images repeat random values or machine identity in a clone](docs/survey.svg)

[The survey](experiments/survey) runs the detector on 34 widely used images on real virtax, [one GitHub runner per image](https://github.com/Paulos-ui/selfsame/actions/runs/52885546673): databases and caches, web servers and proxies, SSH servers, applications and language runtimes. It asks each what any client could ask: a TLS handshake, the page that hands out a session, a Redis password, a database login salt. For PostgreSQL, ClickHouse and Vault it also runs one query inside each clone. Each language runtime serves a few lines that print what its usual random functions give.

What stands out:

- **TLS depends on the library.** nginx and HAProxy, both on OpenSSL, send the same server random from both clones. Caddy and Traefik (Go) and Envoy (BoringSSL) did not.
- **Databases split.** Redis, Valkey and KeyDB repeat `ACL GENPASS` passwords, and MySQL repeats the salt it uses for logins. MariaDB did not. PostgreSQL gave different values, but its clones share one `/etc/machine-id`. ClickHouse repeated a query id in one round of three.
- **Files made once are shared.** Both SSH images give every clone the same host keys, so a client cannot tell the clones apart, and the SFTP image and PostgreSQL share `/etc/machine-id`. The repair renews both: the machine id, and the host keys, which sshd then reads again.
- **The JavaScript runtimes repeat even their secure functions.** Node.js, Bun and Deno repeat `crypto.randomUUID`. Python, Go and Java repeat only their ordinary random functions, and PHP repeated neither. Go repeated in two rounds of three.

<details>
<summary>All 34 images</summary>

| Image | Kind | Result, in rounds | What repeats in the clone |
|---|---|---|---|
| `redis:8` | database | **repeats**, 3 of 3 | `ACL GENPASS` passwords |
| `valkey/valkey:8` | database | **repeats**, 3 of 3 | `ACL GENPASS` passwords |
| `eqalpha/keydb:latest` | database | **repeats**, 3 of 3 | `ACL GENPASS` passwords |
| `mysql:8.4` | database | **repeats**, 3 of 3 | the login salt |
| `mariadb:11.8` | database | no repeat seen | |
| `postgres:17` | database | **repeats**, 3 of 3 | `/etc/machine-id` |
| `clickhouse/clickhouse-server:25.8` | database | **repeats**, 1 of 3 | the `X-ClickHouse-Query-Id` header |
| `couchdb:3` | database | nothing to compare | |
| `nginx:1.29` | web server | **repeats**, 3 of 3 | the TLS server random |
| `haproxy:3.2` | web server | **repeats**, 3 of 3 | the TLS server random |
| `httpd:2.4` | web server | no repeat seen | |
| `caddy:2` | web server | no repeat seen | |
| `traefik:v3` | web server | no repeat seen | |
| `envoyproxy/envoy:v1.34-latest` | web server | no repeat seen | |
| `kong:3.9` | web server | did not start | |
| `linuxserver/openssh-server` | SSH | **repeats**, 3 of 3 | the SSH host keys |
| `atmoz/sftp:debian` | SSH | **repeats**, 3 of 3 | `/etc/machine-id` and the SSH host keys |
| `gitea/gitea:1` | app | **repeats**, 3 of 3 | the script nonce of the sign-in page |
| `quay.io/jupyter/base-notebook:python-3.12` | app | no repeat seen | |
| `phpmyadmin:5` | app | no repeat seen | |
| `adminer:5` | app | no repeat seen | |
| `redmine:6` | app | no repeat seen | |
| `hashicorp/vault:1.20` | app | no repeat seen | |
| `jenkins/jenkins:lts-jdk21` | app | no repeat seen | |
| `quay.io/keycloak/keycloak:26.3` | app | did not start | |
| `syncthing/syncthing:2` | app | did not start | |
| `node:24-slim` | runtime | **repeats**, 3 of 3 | `crypto.randomUUID`, `crypto.randomBytes`, `Math.random` |
| `oven/bun:1` | runtime | **repeats**, 3 of 3 | `crypto.randomUUID`, `crypto.getRandomValues`, `Math.random` |
| `denoland/deno:2.9.10` | runtime | **repeats**, 3 of 3 | `crypto.randomUUID`, `crypto.getRandomValues`, `Math.random` |
| `python:3.13-slim` | runtime | **repeats**, 3 of 3 | `random.getrandbits` |
| `ruby:3.4-slim` | runtime | nothing to compare | |
| `golang:1.25` | runtime | **repeats**, 2 of 3 | `math/rand` and `math/rand/v2` |
| `eclipse-temurin:21-jdk` | runtime | **repeats**, 3 of 3 | `java.util.Random`, `ThreadLocalRandom` |
| `php:8.4-cli` | runtime | no repeat seen | |

</details>

Each image was checked in three rounds, each a new capture and clone pair, on virtax 0.1.27 on 31 December 2026 ([the run](https://github.com/Paulos-ui/selfsame/actions/runs/52885546673)). An image repeats when any round saw a repeat, and the table says in how many. "Repeats" means that two clones of one running machine gave the same random value: the cause is the clone, not a fault of that software in normal use. "No repeat seen" covers only what was asked, and other parts of the same program may still repeat. The setups are mine and kept small, and are all in [the list](experiments/survey/cases.json). An image that did not start with my setup is reported as such, not left out. Jupyter repeated in the first survey, on 0.1.21, and that was a false alarm: its sign-in page links several files, each named with a fixed hash, and the detector took them for one value that changes. It now counts a value as fresh only when one request gave it, and Jupyter shows no repeat. Ruby repeated `rand` in the first survey; in this one the check found no listening program in its clones, in all three rounds, and I have not found out why, so it is reported as nothing to compare.

## Proving the problem first

Before any tool, [an experiment](experiments/clone) started an app, let it draw a few values, cloned the running machine and asked both for five new values. Two controls must never repeat, or the run fails as invalid: values read straight from the kernel, and values from a machine booted separately from the same image. From [the run of 26 December 2026](https://github.com/Paulos-ui/selfsame/actions/runs/51874488797) on virtax 0.1.21:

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

Values read straight from the kernel never repeated. [A second run](https://github.com/Paulos-ui/selfsame/actions/runs/51939594223) the same day gave the same counts. The detector then caught [Redis, nginx, Node.js and Python](https://github.com/Paulos-ui/selfsame/actions/runs/51943134843) on real virtax, and passed a Python server that only uses safe sources.

## The repair

In [its second real run](https://github.com/Paulos-ui/selfsame/actions/runs/51998302171) each app was checked without the repair and with it:

| App | How | Without | With | Took, in one clone |
|---|---|---|---|---|
| nginx 1.29 | reload | repeats | differs | 227 ms |
| nginx 1.29 with TLS | reload | repeats | differs | 226 ms |
| Python 3.13 | restart | repeats | differs | 1.5 s |
| Redis 8 | restart | repeats | differs | 1.5 s |
| Node.js 24 | restart | repeats | differs | 1.4 s |
| Node.js 24, its own generator | restart | repeats | differs | 1.4 s |
| OpenSSH, host keys and machine id | rewrite, then HUP | shared | differs | 3.4 s |

The last two rows are from [a later run on virtax 0.1.27](https://github.com/Paulos-ui/selfsame/actions/runs/53015807279). In [the first run](https://github.com/Paulos-ui/selfsame/actions/runs/51994342149) one Node.js clone was not renewed, because Node.js did not end when asked to. That is fixed.

**Files that name the machine.** After a start from a point, the repair also writes a new `/etc/machine-id`, and the D-Bus copy of it when that is a file holding the old id. A machine with no id, or an empty or `uninitialized` one, is left alone, as systemd would make it at boot. `"machine_id": false` in the config turns this off. The check compares `/etc/machine-id`, the D-Bus copy and the SSH host keys of both twins by their SHA-256, never their contents, and lists one that is the same in both as shared.

**SSH host keys.** A clone also keeps its point's host keys, so whoever gets one clone's key can pass for all of them. The repair makes each key in `/etc/ssh` anew, of the same kind and size, with the same comment, owner and rights, in OpenSSH's own format, and sends sshd a HUP, which makes it read them again in the same process while open sessions go on. It waits until sshd listens again. A key with a certificate beside it is kept, as a new key would not match the certificate, and so is a kind it does not make, such as DSA. `"host_keys": false` in the config turns this off. The Go tests have OpenSSH's own `ssh-keygen` read every key it writes. On a runner, a new ed25519 and RSA 4096 pair took 3.4 s, nearly all of it the RSA key; virtax gives a hook five seconds, so an image with several large RSA keys on a slow host could run out of time, and its hook would then report the keys as not renewed.

A reload keeps nginx's open connections. **A restart loses what the program held only in memory**, so it happens only when the service's config names the program, and the machine needs `--when-it-ends restart`:

```sh
vx machine create ... --service selfsame --when-it-ends restart \
  --config 'selfsame={"programs":[{"program":"redis-server","how":"restart"}]}'
```

**By itself, the repair is late: a clone gives copied values until it is done.** [A test](experiments/window) knocks on the clone's address from before the clone exists, and compares each answer with what the source said next.

![How long a clone hands out its source's values](docs/window.svg)

| App | Without repair | Repair alone | Programs held for the capture |
|---|---|---|---|
| nginx 1.29 | copied to the end | copied for 493 to 514 ms | none copied in 6,809 answers |
| Node.js 24 | copied to the end | copied for 197 to 198 ms | none copied in 6,135 answers |
| Python 3.13 | copied to the end | copied for 204 to 207 ms | none copied in 5,993 answers |
| Redis 8 | copied to the end | copied for 254 to 271 ms | none copied in 5,900 answers |
| Node.js 24, its own generator | copied to the end | copied for 272 to 308 ms | none copied in 6,103 answers |

From [this run](https://github.com/Paulos-ui/selfsame/actions/runs/52157238680), with three clones for each way; the last row from [a later one](https://github.com/Paulos-ui/selfsame/actions/runs/53015807279) on virtax 0.1.27. Times count from the clone's first answer. The held clones shared no value with each other either. virtax gives a hook five seconds, then lets the clone go on without it.

## Holding the programs for a capture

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

## Using it

It needs Node.js 22.18 or later, a virtax cluster, and a running machine made from a container image that has `sh`, `cat` and `readlink`.

```sh
npm ci --ignore-scripts
export VIRTAX_API=... VIRTAX_API_KEY=...

node src/cli.ts check MACHINE
node src/cli.ts check MACHINE --path /login
node src/cli.ts check MACHINE --probe 'ids=psql -Atc "select gen_random_uuid()"'
node src/cli.ts check MACHINE --json report.json

POINT=$(node src/cli.ts capture MACHINE --name before-deploy)
```

The exit code of a check is 0 for a pass, 1 when a value repeats, and 2 when nothing could be concluded, so it can stop a pipeline. A check that found no random value never passes.

A check that fails ends with what to do about it, for the programs it caught, and the JSON report holds the same under `advice`:

```
To repair every clone, start the machine with the Selfsame guest service:
  vx machine create ... --service selfsame --when-it-ends restart --config 'selfsame={"programs":[{"program":"nginx","how":"reload"},{"program":"redis-server","how":"restart"}]}'
A restart loses what those programs held only in memory. Add "hold" to the config and use selfsame capture, so that no clone answers before it is repaired.
```

In GitHub Actions, on a runner that can reach your cluster, with Node.js 22.18 or later set up and `VIRTAX_API` and `VIRTAX_API_KEY` in the job's environment:

```yaml
- id: selfsame
  uses: Paulos-ui/selfsame@main
  with:
    machine: my-app
    path: /login
- run: echo "${{ steps.selfsame.outputs.verdict }}"
```

The step fails when a value repeats, unless `fail-on-repeat: false`, and writes the output to the job summary. Its inputs are in [action.yml](action.yml). The [detector workflow](.github/workflows/detector.yml) runs it on real virtax, on a machine that must fail and one that must pass.

To build the repair image: `docker build -t selfsame-repair repair`. To run one survey image yourself: `bash experiments/survey/run.sh redis`, with `VIRTAX_API` and `VIRTAX_API_KEY` set (see [.env.example](.env.example)); `ROUNDS=1` checks it once instead of three times.

## Check it yourself

Three ways in, from five minutes to half an hour:

1. **Read the runs.** Every number in this README links to the GitHub Actions run it came from. Each run has the full log, and the survey and repair runs keep their JSON reports as artifacts.
2. **Run the tests, no cluster needed.** `npm ci --ignore-scripts && npm test` runs the whole check against virtax's fake cluster, with real servers on your computer standing in for the programs.
3. **Run it on virtax.** Fork this repository and run the detector workflow from its Actions tab: each job installs virtax on a fresh runner, starts an app and checks it. Or, with a cluster of your own, `bash experiments/detect/run.sh redis 1` starts Redis and expects the check to fail.

| Claim | Where to check it |
|---|---|
| A clone repeats what its programs drew, and the kernel and a separate boot do not | [clone experiment, 26 Dec](https://github.com/Paulos-ui/selfsame/actions/runs/51874488797) and [again](https://github.com/Paulos-ui/selfsame/actions/runs/51939594223) |
| The detector fails apps that repeat and passes one that does not | [detector run](https://github.com/Paulos-ui/selfsame/actions/runs/51943134843) |
| 17 of the 31 images that started repeat, on virtax 0.1.27 | [survey run, 31 Dec](https://github.com/Paulos-ui/selfsame/actions/runs/52885546673), one job per image, three rounds each. The first survey, on 0.1.21: [run 52595039936](https://github.com/Paulos-ui/selfsame/actions/runs/52595039936) |
| With the repair, no app repeats | [repair run](https://github.com/Paulos-ui/selfsame/actions/runs/51998302171) |
| Held for the capture, no clone gave a copied value in 24,837 answers | [repair run with a hold](https://github.com/Paulos-ui/selfsame/actions/runs/52157238680) |
| On virtax 0.1.27, the same apps still repeat, each failure ends with its repair, and the GitHub Action fails Redis and passes the safe app | [detector run, 31 Dec](https://github.com/Paulos-ui/selfsame/actions/runs/52885546668) |
| On virtax 0.1.27, a clone shares `/etc/machine-id` with its source, and with the repair each clone gets its own, rewritten in 2 ms; nginx and Redis pass after their repair, and held clones gave no copied value | [repair run, 31 Dec](https://github.com/Paulos-ui/selfsame/actions/runs/52887393014) |
| An app with a generator of its own, xorshift128+, repeats its token in 5 of 5 draws in a clone; restarted by the repair in 1.4 s, it differs, and held for the capture, 3 clones gave no copied value in 6,103 answers | [detector run](https://github.com/Paulos-ui/selfsame/actions/runs/53015179807), [repair run](https://github.com/Paulos-ui/selfsame/actions/runs/53015807279), both 31 Dec |
| In 20 minutes on 2 runners, 4,722 clones were all repaired, and none of their 1,444,500 values was given by two clones or by a clone and its source | [soak run, 31 Dec](https://github.com/Paulos-ui/selfsame/actions/runs/53016728676) |
| In 320 minutes on 20 runners, 705,176 clones were all repaired, and none of their 208,291,145 values was given by two clones or by a clone and its source | [soak run, 31 Dec to 1 Jan](https://github.com/Paulos-ui/selfsame/actions/runs/53020775587) |
| An SSH image shares its machine id and both host keys with every clone; with the repair each clone gets new ed25519 and RSA 4096 keys in 3.4 s, sshd reads them on HUP, and the check passes | [repair run, 31 Dec](https://github.com/Paulos-ui/selfsame/actions/runs/53015807279) |

## How it is tested

Everything above ran on real virtax, installed as a single-node cluster on a fresh GitHub runner by [an action](.github/actions/virtax) for each job. Each result links to its run, with its logs and reports.

| Workflow | What it does on virtax |
|---|---|
| [clone experiment](.github/workflows/clone-experiment.yml) | clones four apps and counts repeated values, with both controls |
| [detector](.github/workflows/detector.yml) | runs `selfsame check` on apps that must fail and one that must pass |
| [repair](.github/workflows/repair.yml) | checks each app with and without the repair, and a machine that writes its own machine id; measures the gap with and without a hold |
| [survey](.github/workflows/survey.yml) | 34 images, one runner each, each checked from three captures of its own, and one report |
| [soak](.github/workflows/soak.yml) | started by hand: clones a repaired app over and over for a set time on many runners, and counts repairs and values |

### The soak

A handful of clones shows the repair works. The soak shows it keeps working. Each runner captures one running app with the repair, then starts clone after clone from that point, six at a time. For every clone it waits until the guest service says the repair is done, asks the app 150 times from inside the clone, keeps the values in a file of the clone's own, and removes the clone. Odd runners run the Node.js app (`crypto.randomUUID`, `crypto.randomBytes`, `Math.random`), even ones the app with its own xorshift generator. At the end one sort of all the files tells whether any value came from two clones, or from a clone and its source, which is what a clone that was not repaired would give.

| Run | Runners | Clones repaired | Failed | Values compared | Given twice | Repair p50 / p99 / max |
|---|---|---|---|---|---|---|
| [20 minutes, 31 Dec](https://github.com/Paulos-ui/selfsame/actions/runs/53016728676) | 2 | **4,722 of 4,722** | 0 | **1,444,500** | **0** | 1.9 / 2.3 / 2.5 s |
| [320 minutes, 31 Dec to 1 Jan](https://github.com/Paulos-ui/selfsame/actions/runs/53020775587) | 20 | **705,176 of 705,176** | 0 | **208,291,145** | **0** | 2.0 / 3.4 / 4.0 s |

The long run, by app:

| App | Runners | Clones repaired | Values compared | Given twice | Repair p50, median of runners / worst p99 / max |
|---|---|---|---|---|---|
| Node.js 24, `crypto.randomUUID`, `crypto.randomBytes`, `Math.random` | 10 | 341,716 | 153,772,145 | 0 | 2,075 / 3,387 / 3,982 ms |
| Node.js 24, its own xorshift128+ | 10 | 363,460 | 54,519,000 | 0 | 1,980 / 3,349 / 3,889 ms |

Each runner compares its own clones, which all come from one point, with each other and with the 150 to 450 values its source gave after the capture. A clone that had not been repaired would give exactly those. The repair time is the longest step in each clone, the restart of the program; with six clones starting at once on one runner, the slowest of 705,176 took 3,982 ms, inside the five seconds virtax gives a hook. The values counted are those that came back: 55 of the 153,772,200 the Node.js clones were asked for did not, because a request now and then failed inside the clone. A value that never came back is counted as neither a pass nor a repeat. The soak does not hold the programs for the capture, so it measures the repair, not the window before it.

Locally, without a cluster:

```sh
npm run check                 # TypeScript, strict
npm test                      # detector, capture, values, window and survey tests on virtax's fake cluster
python3 tests/test_report.py  # the experiment's report
cd repair && go test -race ./...
```

## Related entries

Other entries in this hackathon work on the same problem from other sides. I read their READMEs before writing this; what I say of them is what they say of themselves.

| Entry | What it does about copied state |
|---|---|
| [forkaudit](https://github.com/agadape/virtax-hackathon) | Finds known generators in a program's memory and reseeds them in place, so nothing restarts and nothing in memory is lost. It names the limit itself: the reseeding cannot see a generator a program wrote for itself, and its own `check`, which compares copies, found two of the three it tried. With `identity` it also renews the machine id and SSH host keys. |
| [Cordon](https://github.com/danielamodu/cordon) | Rust services on the host and in the guest. It reseeds Node.js and OpenSSL and fences a clone's HTTP writes, so a clone cannot act on the world before it is safe. |
| [virtax-seal](https://github.com/Dotman-Bei/virtax-seal) | Gives each clone an identity of its own: SPIFFE ids, a proxy that keeps secrets out of the machine, and a new machine id. |
| [vxmeta](https://github.com/Pradumnasaraf/vxmeta) | Cloud-init style metadata per clone: its own machine id, SSH host keys and host name. |
| [Twin Check](https://github.com/Gokuljawahar/twin-check) | Finds random state by experiment, as the Selfsame detector does. |

Where Selfsame stands: the detector never asks what a program is written in or which generator it uses. It compares what two twins answer, so a generator nobody has heard of is found like any other, and the repair renews it by restarting the program. That costs what the program held in memory, which in-place reseeding keeps. The two fit together: reseed what can be reseeded, restart the rest, and check the result from the outside. To show the gap, the detector and repair runs include [an app with a generator of its own](experiments/apps/homemade.js), xorshift128+ seeded once at start.

On scale: the largest soak another entry publishes is forkaudit's, which held, reseeded and let go running programs 187,920 times while they made 108 million values. Selfsame's soak counts something else, whole clones started from a point and repaired by the guest service: 705,176 of them, with 208,291,145 values compared. Both found no value given twice.

## Design decisions

- **The machine you check is asked nothing.** Asking it would use up its random state and change what you measure, so every question goes to copies.
- **Two twins, not source and clone.** Comparing a clone with its source mixes in whatever the source did since. Two twins from one point start exactly equal.
- **A rehearsal before the twins.** Programs that make their random state on first use would look safe as idle twins.
- **No network out.** A twin that can reach its source's database or peers could change them.
- **Never pass on nothing.** If no value was random, the result is inconclusive, not a pass.
- **Judge from the outside.** The detector compares answers, not code, so it needs no list of runtimes or generators, and it checks the repair the same way it finds the problem.
- **Restart what cannot be reloaded.** Reseeding in place keeps a program's memory but needs to know its generator. A restart costs the memory and works for any program, which is why it is never done unless the config names the program.
- **Count, do not sample.** The soak keeps every value of every clone and compares them all, rather than a few per clone.
- **Hold only on request, and never forever.** The hold has a limit of 1 to 30 seconds, the source goes on by itself when it is over, and a program that cannot be renewed in a clone stays stopped: no answer is better than a copied one.

More of the reasoning, with what was tried and dropped, is in [DECISIONS.md](DECISIONS.md).

## Limits

The detector cannot see:

- programs that do not listen on a port, unless a `--probe` asks them
- a random value that stays the same inside each twin, such as a token made once at start. It looks like a setting, so the JSON report lists it as constant. The files that name the machine are the exception: they are compared on purpose
- values built by a program from a counter in a way that looks random. They are reported as repeating

The repair renews only programs it knows how to renew: nginx by reload, others by restart, the machine id and the SSH host keys. Every result here comes from one single-node cluster on GitHub runners. The survey, detector and clone runs of 31 December are on virtax 0.1.27, and they show the same repeats as 0.1.21; the earlier runs linked here are on 0.1.21.

## Repository

```
src/                 the detector and the capture command (TypeScript, virtax SDK)
repair/              the guest service: repair and hold (Go)
experiments/apps/    the test apps, the one with its own generator among them
experiments/clone/   the first experiment that proved the problem
experiments/detect/  the detector on real machines
experiments/repair/  each app with and without the repair
experiments/window/  how long a clone answers with copied values
experiments/survey/  34 images and their report
experiments/soak/    clone after clone, every value kept and compared
tests/               tests on virtax's fake cluster
docs/                the figures in this README, drawn from run data by figures.py
.github/             virtax installed on a runner, and the five workflows
action.yml           selfsame check as a GitHub Action
```

## License

[MIT](LICENSE).
