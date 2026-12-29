/**
 * Captures a machine whose programs stand still meanwhile, and lets them go on afterwards.
 *
 * Inside, the machine cannot tell itself from its clones, so the word that the capture is over has to come from here.
 */
import type { Client, OciMachine, OciPoint } from "virtax";
import { setTimeout as sleep } from "node:timers/promises";
import { Refused } from "./refused.ts";

export interface Captured {
  readonly point: OciPoint;
  /** How long the programs stood still, or nothing if they were not still when the capture was over. */
  readonly stood?: number;
}

/** The longest its programs may stand still, in milliseconds, or 0 if the machine does not ask for it. */
export function holdOf(machine: OciMachine, service: string): number {
  const config = machine.services.find((one) => one.service === service)?.config;
  const hold = config && typeof config === "object" && "hold" in config ? config.hold : 0;
  return typeof hold === "number" ? hold : 0;
}

export async function captureHeld(
  client: Client,
  machine: OciMachine,
  about: { name: string; labels?: Record<string, string> },
  { service = "selfsame", signal }: { service?: string; signal?: AbortSignal } = {},
): Promise<Captured> {
  const held = holdOf(machine, service) > 0;
  let taken: OciPoint | undefined;
  let stood: number | undefined;
  signal?.throwIfAborted();
  try {
    try {
      taken = await client.machine.capture(machine, about);
      const { id } = taken;
      while (!taken.ready) {
        if (taken.failed !== undefined) throw new Error(`The point could not be kept: ${taken.failed}`);
        await sleep(50, undefined, { signal });
        taken = (await client.point.get(id)) as OciPoint;
      }
    } finally {
      // Also after a failure or a Ctrl-C, as the machine must not stay still.
      if (held) stood = await release(client, machine, service);
    }
    return stood === undefined ? { point: taken } : { point: taken, stood };
  } catch (error) {
    // Nobody can say whether its programs stood still, so it must not be cloned.
    const id = taken?.id;
    if (id) await client.point.remove(id).catch(() => console.error(`Left behind: the point ${id}. Do not start machines from it.`));
    throw signal?.aborted ? signal.reason : error;
  }
}

async function release(client: Client, machine: OciMachine, service: string): Promise<number | undefined> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const answer = await client.machine.service(machine, service).unary("/selfsame.Repair/Release", new Uint8Array(), { signal: AbortSignal.timeout(3000) });
      const { held, ms } = JSON.parse(new TextDecoder().decode(answer)) as { held: boolean; ms: number };
      return held ? ms : undefined;
    } catch (error) {
      if (attempt === 3) {
        throw new Error(`The machine could not be told to go on, so its programs stand still until their limit of ${holdOf(machine, service)} ms: ${(error as Error).message}`);
      }
      await sleep(100);
    }
  }
}

/** For the command line: refuses a machine whose clones would repeat its values. */
export async function capture(client: Client, id: OciMachine["id"], options: { name: string; service?: string; signal?: AbortSignal }): Promise<Captured> {
  const { service = "selfsame" } = options;
  const machine = await client.machine.get(id);
  if (machine.kind !== "oci") throw new Refused("Selfsame repairs machines made from container images. This one is a full virtual machine.");
  if (machine.phase !== "running") throw new Refused(`The machine is ${machine.phase}. It has to run to be captured.`);
  if (!machine.services.some((one) => one.service === service)) throw new Refused(`The machine has no guest service called ${service}, so its clones would not be repaired. Nothing was captured.`);
  if (holdOf(machine, service) === 0) throw new Refused(`The config of ${service} sets no hold, so a clone could answer before its repair. Nothing was captured.`);
  return captureHeld(client, machine, { name: options.name }, options);
}
