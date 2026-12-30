#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { connect, id } from "virtax";
import { advise, printAdvice } from "./advice.ts";
import { capture } from "./capture.ts";
import { check, type Probe, type Verdict } from "./check.ts";
import { print } from "./print.ts";

const usage = `selfsame check MACHINE [--probe NAME=COMMAND]... [--path PATH] [--draws N] [--json FILE]
selfsame capture MACHINE [--name NAME] [--service NAME]

check

Clones a running virtax machine twice and looks for random values that both clones give.
The machine itself is paused for a moment and asked nothing. The clones have no way out
to the network and are removed afterwards.

  --probe NAME=COMMAND  a shell command, run in both clones, that prints values to compare
  --path PATH           what HTTP servers are asked for, / unless given, such as /login
  --draws N             how often each value is asked for, 5 unless given, 2 to 100
  --json FILE           also write the whole report to FILE

When a value repeats, it also prints how to start the machine so that the guest service
repairs every clone.

Exit code: 0 pass, 1 a value repeats, 2 nothing could be concluded or the check failed.

capture

Captures a machine that has the Selfsame guest service, and prints the point's id. The
machine's programs stand still until the capture is over, so that a clone made from the
point never answers before it is repaired. The machine then goes on.

  --name NAME           a name for the point, selfsame unless given
  --service NAME        what the cluster calls the guest service, selfsame unless given

Exit code: 0 captured, 1 captured, but the programs did not stand still to the end,
2 nothing was captured.

VIRTAX_API and VIRTAX_API_KEY say which cluster, as for vx.`;

const exits: Record<Verdict, number> = { pass: 0, fail: 1, inconclusive: 2, invalid: 2 };

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { probe: { type: "string", multiple: true }, draws: { type: "string" }, path: { type: "string" }, json: { type: "string" }, name: { type: "string" }, service: { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const [command, machine, ...rest] = positionals;
  if ((command !== "check" && command !== "capture") || !machine || rest.length > 0) throw new Error(usage);
  const foreign = command === "check" ? (["name", "service"] as const) : (["probe", "path", "draws", "json"] as const);
  for (const option of foreign) if (values[option] !== undefined) throw new Error(`${command} takes no --${option}\n\n${usage}`);
  const draws = Number(values.draws ?? 5);
  if (!Number.isInteger(draws) || draws < 2 || draws > 100) throw new Error("--draws takes a whole number from 2 to 100");
  const probes = (values.probe ?? []).map((given): Probe => {
    const at = given.indexOf("=");
    if (at < 1 || at === given.length - 1) throw new Error(`--probe takes NAME=COMMAND, not ${given}`);
    return { name: given.slice(0, at), command: given.slice(at + 1) };
  });

  // The first Ctrl-C stops the work and tidies up: clones are removed, and a machine that stands still goes on.
  const stop = new AbortController();
  const stopped = () => stop.abort(new Error("Stopped."));
  process.once("SIGINT", stopped);
  process.once("SIGTERM", stopped);

  const client = await connect();
  try {
    if (command === "capture") {
      const { point, stood } = await capture(client, id.machine(machine), { name: values.name ?? "selfsame", service: values.service, signal: stop.signal });
      console.log(point.id);
      if (stood === undefined) {
        console.error("Captured, but the programs did not stand still to the end. A clone of this point may answer before its repair.\nEither none of the programs in the config ran, or the capture took longer than the hold.");
        return 1;
      }
      console.error(`Captured. The programs stood still for ${stood} ms and go on.`);
      return 0;
    }
    const report = await check(client, id.machine(machine), { draws, probes, ...(values.path ? { path: values.path } : {}), signal: stop.signal, say: (line) => console.error(line) });
    const advice = advise(report);
    if (values.json) await writeFile(values.json, `${JSON.stringify({ ...report, ...(advice ? { advice } : {}) }, null, 2)}\n`);
    console.log(print(report) + printAdvice(advice));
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
