#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { connect, id } from "virtax";
import { check, type Probe, type Verdict } from "./check.ts";
import { print } from "./print.ts";

const usage = `selfsame check MACHINE [--probe NAME=COMMAND]... [--draws N] [--json FILE]

Clones a running virtax machine twice and looks for random values that both clones give.
The machine itself is paused for a moment and asked nothing. The clones have no way out
to the network and are removed afterwards.

  --probe NAME=COMMAND  a shell command, run in both clones, that prints values to compare
  --draws N             how often each value is asked for, 5 unless given, 2 to 100
  --json FILE           also write the whole report to FILE

VIRTAX_API and VIRTAX_API_KEY say which cluster, as for vx.
Exit code: 0 pass, 1 a value repeats, 2 nothing could be concluded or the check failed.`;

const exits: Record<Verdict, number> = { pass: 0, fail: 1, inconclusive: 2, invalid: 2 };

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { probe: { type: "string", multiple: true }, draws: { type: "string" }, json: { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const [command, machine, ...rest] = positionals;
  if (command !== "check" || !machine || rest.length > 0) throw new Error(usage);
  const draws = Number(values.draws ?? 5);
  if (!Number.isInteger(draws) || draws < 2 || draws > 100) throw new Error("--draws takes a whole number from 2 to 100");
  const probes = (values.probe ?? []).map((given): Probe => {
    const at = given.indexOf("=");
    if (at < 1 || at === given.length - 1) throw new Error(`--probe takes NAME=COMMAND, not ${given}`);
    return { name: given.slice(0, at), command: given.slice(at + 1) };
  });

  // The first Ctrl-C stops the check and removes the clones.
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort(new Error("Stopped. Removing the clones.")));
  process.once("SIGTERM", () => stop.abort(new Error("Stopped. Removing the clones.")));

  const client = await connect();
  try {
    const report = await check(client, id.machine(machine), { draws, probes, signal: stop.signal, say: (line) => console.error(line) });
    if (values.json) await writeFile(values.json, `${JSON.stringify(report, null, 2)}\n`);
    console.log(print(report));
    return exits[report.verdict];
  } finally {
    await client.close();
  }
}

main().then(
  (code) => (process.exitCode = code),
  (error: Error) => {
    console.error(error.message);
    process.exitCode = 2;
  },
);
