# Selfsame

Clone a running machine and you clone its memory, including the numbers its programs believe are random. Selfsame looks for values that a clone repeats from its source.

Built for the [virtax holiday hackathon](https://virtax.dev/hackathon/), 21 December 2026 to 2 January 2027. All code here was written during the hackathon.

## Status

The problem is real, and a first detector exists. On real virtax it catches [Redis, nginx, Node.js and Python](https://github.com/Paulos-ui/selfsame/actions/runs/51943134843) and passes a Python server that only uses safe sources. MariaDB 11.8 passed too: its login salt differs in each clone. A first [repair](repair) works on nginx, Redis, Python and Node.js.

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

**A repaired clone still gives copied values before its repair is done.** [A test](experiments/window) knocks on the clone's address from before the clone exists and compares each answer with what the source said next. In [its first run](https://github.com/Paulos-ui/selfsame/actions/runs/52149382166), with three clones per app:

| App | Copied values for | Copied answers per clone | Then no answer for |
|---|---|---|---|
| nginx 1.29 | 457 to 465 ms | 89 to 91 | none |
| Node.js 24 | 400 to 413 ms | 95 to 99 | 1.4 s |
| Redis 8 | 108 to 114 ms | 27 or 28 | 1.3 s |

Times count from the clone's first answer. The clones without the repair gave only copied values until the test stopped. Python is not measured: my test app listened only inside its own machine. Virtax gives a hook five seconds, then lets the clone go on without it.

### Holding the programs for a capture

This is meant to close that gap. It is built and passes its own tests, but **has not run on real virtax yet**. It is off unless the config asks, with the longest time in milliseconds that the programs may stand still:

```sh
--config 'selfsame={"hold":5000,"programs":[{"program":"redis-server","how":"restart"}]}'
```

The programs are stopped before the capture, so a clone starts with them stopped. There, they only answer again once renewed. The source has the same memory and cannot tell that it is not the clone, so whoever captures has to say so:

```sh
vx point wait "$POINT"
vx machine call "$SOURCE" selfsame /selfsame.Repair/Release < /dev/null
```

Without that call the source goes on by itself when the time is over. What it costs:

- The source answers nothing from the start of the capture until the release.
- A clone's programs that are set to restart end at once, without a chance to save.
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
