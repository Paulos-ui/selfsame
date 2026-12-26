# Selfsame

Clone a running machine and you clone its memory, including the numbers its programs believe are random. Selfsame looks for values that a clone repeats from its source.

Built for the [virtax holiday hackathon](https://virtax.dev/hackathon/), 21 December 2026 to 2 January 2027. All code here was written during the hackathon.

## Status

Only the first experiment exists, and it shows the problem is real. There is no tool yet.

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

Values read straight from the kernel never repeated. This is one run with one clone per app.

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

[The workflow](.github/workflows/clone-experiment.yml) installs virtax on a GitHub runner and runs all four.

## Tests

```sh
python3 tests/test_report.py
```
