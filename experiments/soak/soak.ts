/**
 * Starts clone after clone from one point of a machine that has the repair, for as long as it is given, and keeps
 * what each one answers. Every clone must say that its repair is done, and then it is asked over and over from inside
 * itself. Its values go to a file of their own, so that the run can tell afterwards whether any value was given by two
 * clones, or by a clone and its source.
 *
 *   node soak.ts POINT SOURCE OUT [--minutes N] [--parallel N] [--asks N]
 */
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { connect, type Device, type DiskId, type OciMachine, type OciPoint } from "virtax";

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: { minutes: { type: "string", default: "20" }, parallel: { type: "string", default: "6" }, asks: { type: "string", default: "150" } },
});
const [pointId = "", sourceId = "", out = ""] = positionals;
if (!pointId || !sourceId || !out) throw new Error("usage: soak.ts POINT SOURCE OUT [--minutes N] [--parallel N] [--asks N]");
const until = Date.now() + Number(flags.minutes) * 60_000;
const [parallel, asks] = [Number(flags.parallel), Number(flags.asks)];

// Runs inside the clone, so that nothing but the program itself is asked. One value a line.
const asker = `
const http = require("http"), random = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\\b[0-9a-f]{32,}\\b|\\b0\\.\\d{10,}/g;
const once = () => new Promise((done) => http.get({ host: "127.0.0.1", port: 8080, agent: false }, (r) => {
  let text = ""; r.on("data", (b) => (text += b)); r.on("end", () => done(text.match(random) ?? []));
}).on("error", () => done([])));
(async () => { const seen = []; for (let i = 0; i < ${asks}; i++) seen.push(...(await once())); process.stdout.write(seen.join("\\n") + "\\n"); })();`;

const client = await connect();
const point = (await client.point.get(pointId as OciPoint["id"])) as OciPoint;
const source = (await client.machine.get(sourceId as OciMachine["id"])) as OciMachine;
await mkdir(join(out, "values"), { recursive: true });
const text = new TextDecoder();

const counts = { clones: 0, repaired: 0, notRepaired: 0, failed: 0, values: 0, sourceValues: 0, millis: [] as number[] };
const problems: string[] = [];

async function ask(machine: OciMachine): Promise<string[]> {
  const ran = await client.machine.exec(machine, ["node", "-e", asker], { timeout: 120 });
  if (ran.code !== 0) throw new Error(`asking ended with code ${ran.code}: ${text.decode(ran.errors).slice(0, 200)}`);
  return text.decode(ran.output).split("\n").filter(Boolean);
}

// What the source gives from here on is what a clone that was not repaired would give, so it goes in as file 0.
const fromSource = await ask(source);
await writeFile(join(out, "values", "0"), [...new Set(fromSource)].join("\n") + "\n");
counts.sourceValues = fromSource.length;

async function one(slot: number, n: number): Promise<void> {
  const name = `soak-${slot}-${n}`;
  const disks: DiskId[] = [];
  let machine: OciMachine | undefined;
  try {
    const devices: Device[] = [];
    let boot: DiskId | undefined;
    for (const [device, frozen] of Object.entries(point.disks)) {
      const copy = await client.disk.copy(frozen, { name: `${name}-${device}` }, { wait: true });
      disks.push(copy.id);
      if (device === "boot") boot = copy.id;
      else devices.push(client.machine.device.block({ name: device, disk: copy }));
    }
    for (const net of point.shape.devices.filter((device) => device.kind === "net")) devices.push(client.machine.device.net({ name: net.name ?? "eth0", network: networks[slot]!, egress: false }));
    const from = await client.image.point(point, boot ? { disk: boot } : {});
    machine = await client.machine.create({ name, from, devices });
    await client.machine.until(machine, "running", { signal: AbortSignal.timeout(60_000) });
    counts.clones++;
    // The service answers once its hook is over, so this waits for the repair too.
    const answer = await client.machine.service(machine, "selfsame").unary("/selfsame.Repair/Last", new Uint8Array(), { signal: AbortSignal.timeout(30_000) });
    const results = JSON.parse(text.decode(answer)) as { program: string; renewed: boolean; ms: number; why?: string }[];
    const done = results.length > 0 && results.every((result) => result.renewed);
    if (!done) {
      counts.notRepaired++;
      problems.push(`${name}: not repaired: ${JSON.stringify(results)}`);
      return;
    }
    counts.repaired++;
    counts.millis.push(Math.max(...results.map((result) => result.ms)));
    const values = await ask(machine);
    counts.values += values.length;
    await writeFile(join(out, "values", `${slot}-${n}`), [...new Set(values)].join("\n") + "\n");
  } catch (error) {
    counts.failed++;
    problems.push(`${name}: ${(error as Error).message}`);
  } finally {
    if (machine) {
      await client.machine.stop(machine, { force: true, wait: true, signal: AbortSignal.timeout(30_000) }).catch(() => {});
      const gone = await client.machine.remove(machine, { disks: "all" }).then((removed) => removed.disks as DiskId[], () => [] as DiskId[]);
      for (const disk of gone) disks.splice(disks.indexOf(disk), disks.includes(disk) ? 1 : 0);
    }
    // One that was never used by a machine, or that its removal kept.
    for (const disk of disks) await client.disk.remove(disk).catch(() => {});
  }
}

const networks = await Promise.all(Array.from({ length: parallel }, (_, slot) => client.network.create({ name: `soak-${slot}` }).then((made) => made.id)));
const began = Date.now();
let last = began;
await Promise.all(
  Array.from({ length: parallel }, async (_, slot) => {
    for (let n = 0; Date.now() < until; n++) {
      await one(slot, n);
      if (Date.now() - last > 60_000) {
        last = Date.now();
        console.log(`${Math.round((last - began) / 60_000)} min: ${counts.repaired} repaired, ${counts.notRepaired} not repaired, ${counts.failed} failed, ${counts.values} values`);
      }
    }
  }),
);
for (const network of networks) await client.network.remove(network).catch(() => {});

const sorted = [...counts.millis].sort((a, b) => a - b);
const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? null;
const summary = {
  minutes: Math.round((Date.now() - began) / 6000) / 10,
  clones: counts.clones,
  repaired: counts.repaired,
  notRepaired: counts.notRepaired,
  failed: counts.failed,
  values: counts.values,
  sourceValues: counts.sourceValues,
  repairMs: { p50: at(0.5), p99: at(0.99), max: sorted.at(-1) ?? null },
};
await writeFile(join(out, "summary.json"), JSON.stringify(summary, null, 1) + "\n");
await appendFile(join(out, "problems.txt"), problems.join("\n") + (problems.length ? "\n" : ""));
console.log(JSON.stringify(summary));
process.exit(0);
