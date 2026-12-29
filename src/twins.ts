/**
 * Makes two machines from one moment of a running one, cut off from the network, and removes them again.
 *
 * Between the machine and the twins stands a rehearsal: a copy whose programs are used before it is cloned. Some
 * programs make their random state on first use. Twins of an idle one each make their own and look safe, though a
 * clone of the same program at work would repeat.
 */
import type { Client, Device, DiskId, Machine, NetworkId, OciMachine, OciPoint } from "virtax";
import { randomBytes } from "node:crypto";
import { captureHeld } from "./capture.ts";
import { Refused } from "./refused.ts";

export interface Twins {
  readonly first: OciMachine;
  readonly second: OciMachine;
}

export async function withTwins<T>(client: Client, source: Machine, signal: AbortSignal, rehearse: (copy: OciMachine) => Promise<unknown>, use: (twins: Twins) => Promise<T>): Promise<T> {
  if (source.kind !== "oci") throw new Refused("Selfsame reads machines made from container images. This one is a full virtual machine.");
  if (source.phase !== "running") throw new Refused(`The machine is ${source.phase}. It has to run to be checked.`);

  const run = `selfsame-${randomBytes(4).toString("hex")}`;
  const labels = { selfsame: run };
  const machines: OciMachine[] = [];
  const spare = new Set<DiskId>();
  const networks: NetworkId[] = [];
  const points: OciPoint[] = [];

  const twin = async (at: OciPoint, name: string): Promise<OciMachine> => {
    const devices: Device[] = [];
    let boot: DiskId | undefined;
    for (const [device, frozen] of Object.entries(at.disks)) {
      const copy = await client.disk.copy(frozen, { name: `${run}-${name}-${device}`, labels }, { wait: true, signal });
      spare.add(copy.id);
      if (device === "boot") boot = copy.id;
      else devices.push(client.machine.device.block({ name: device, disk: copy }));
    }
    const nets = at.shape.devices.filter((device) => device.kind === "net");
    if (nets.length > 0) {
      // A network of its own and no way out: a twin must not reach what its source reaches.
      const network = await client.network.create({ name: `${run}-${name}`, labels });
      networks.push(network.id);
      for (const net of nets) devices.push(client.machine.device.net({ name: net.name ?? "eth0", network, egress: false }));
    }
    const from = await client.image.point(at, boot ? { disk: boot, signal } : { signal });
    const made = await client.machine.create({ name: `${run}-${name}`, labels, from, devices });
    machines.push(made);
    return made;
  };

  const capture = async (machine: OciMachine, name: string): Promise<OciPoint> => {
    // A machine that stands still for a capture has to be let go again.
    const { point } = await captureHeld(client, machine, { name, labels }, { signal });
    points.unshift(point);
    return point;
  };

  try {
    const rehearsal = await twin(await capture(source, run), "rehearsal");
    await client.machine.until(rehearsal, "running", { signal });
    await rehearse(rehearsal);
    const point = await capture(rehearsal, `${run}-used`);
    const first = await twin(point, "first");
    const second = await twin(point, "second");
    await Promise.all([first, second].map((one) => client.machine.until(one, "running", { signal })));
    return await use({ first, second });
  } finally {
    const left: string[] = [];
    const tidy = async (what: string, undo: () => Promise<unknown>) => {
      await undo().catch((error: Error) => left.push(`${what} (${error.message})`));
    };
    await Promise.all(
      machines.map((machine) =>
        tidy(machine.id, async () => {
          await client.machine.stop(machine, { force: true, wait: true, signal: AbortSignal.timeout(30_000) });
          for (const disk of (await client.machine.remove(machine, { disks: "all" })).disks) spare.delete(disk);
        }),
      ),
    );
    for (const disk of spare) await tidy(disk, () => client.disk.remove(disk));
    for (const point of points) await tidy(point.id, () => client.point.remove(point));
    for (const network of networks) await tidy(network, () => client.network.remove(network));
    if (left.length > 0) console.error(`Left behind, with the label selfsame=${run}: ${left.join(", ")}`);
  }
}
