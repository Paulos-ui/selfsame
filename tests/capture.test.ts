/** Capturing against virtax's own fake cluster, which knows one guest service, called metrics. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { after, before, beforeEach, test } from "node:test";
import { connect, type Client, type Json, type OciMachine } from "virtax";
import { control, type Control } from "virtax/testing";
import { capture, captureHeld } from "../src/capture.ts";

let cluster: Control;
let client: Client;
/** What the service in the machine answers to a release, or an error. */
let answer: () => string;
/** Whether each point was ready at the time of each release. */
let releases: { method: string; ready: boolean[] }[];
const service = "metrics";

before(async () => {
  cluster = await control({
    handlers: {
      "Inside.Call": (call) =>
        new Promise<void>((resolve, reject) => {
          let method = "";
          call.on("data", (request: any) => (method = request.start?.method ?? method));
          call.on("end", async () => {
            try {
              releases.push({ method, ready: (await client.point.list()).map((point) => point.ready) });
              call.write({ bytes: Buffer.from(answer()) });
              resolve();
            } catch (error) {
              reject(error);
            }
          });
        }),
    },
  });
  client = await connect({ endpoint: "api.virtax.example", apiKey: "test" });
});

beforeEach(async () => {
  releases = [];
  answer = () => '{"held":true,"ms":420}\n';
  for (const point of await client.point.list()) await client.point.remove(point);
});

after(async () => {
  await client.close();
  await cluster.close();
});

async function machine(config?: Json): Promise<OciMachine> {
  const made = await client.machine.create({ name: "shop", from: await client.image.oci("docker.io/library/busybox:1.37") });
  await client.machine.until(made, "running");
  return config === undefined ? (made as OciMachine) : client.machine.addService(made.id, { service, config });
}

test("the machine goes on only once the capture is over", async () => {
  const { id } = await machine({ hold: 5000 });
  const { point, stood } = await capture(client, id, { name: "shop", service });
  assert.equal(stood, 420);
  assert.equal(point.ready, true);
  assert.deepEqual(releases, [{ method: "/selfsame.Repair/Release", ready: [true] }]);
});

test("a machine whose clones would repeat is not captured", async () => {
  await assert.rejects(capture(client, (await machine()).id, { name: "shop", service }), /no guest service called metrics/);
  await assert.rejects(capture(client, (await machine({ programs: [] })).id, { name: "shop", service }), /sets no hold/);
  assert.deepEqual(await client.point.list(), []);
});

test("programs that went on too early are not passed over", async () => {
  answer = () => '{"held":false,"ms":0}\n';
  const { stood } = await capture(client, (await machine({ hold: 5000 })).id, { name: "shop", service });
  assert.equal(stood, undefined);
});

test("a stopped capture lets the machine go on and leaves no point", async () => {
  const stop = new AbortController();
  const work = capture(client, (await machine({ hold: 5000 })).id, { name: "shop", service, signal: stop.signal });
  while ((await client.point.list()).length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  stop.abort(new Error("Stopped."));
  await assert.rejects(work, /Stopped/);
  assert.equal(releases.length, 1);
  assert.deepEqual(await client.point.list(), []);
});

test("a release that fails is tried again, and reported if it never works", async () => {
  const { id } = await machine({ hold: 5000 });
  answer = () => (releases.length < 3 ? "" : '{"held":true,"ms":9}');
  assert.equal((await capture(client, id, { name: "shop", service })).stood, 9);
  releases = [];
  answer = () => "";
  await assert.rejects(capture(client, id, { name: "again", service }), /limit of 5000 ms/);
  assert.equal(releases.length, 3);
});

test("a check of a machine without a hold calls nothing in it", async () => {
  await captureHeld(client, await machine({ programs: [] }), { name: "shop" }, { service });
  assert.deepEqual(releases, []);
});

test("the command refuses what only a check takes", async () => {
  const { id } = await machine({ hold: 5000 });
  const run = (...args: string[]) =>
    new Promise<{ code: unknown; out: string; said: string }>((resolve) =>
      execFile(process.execPath, ["src/cli.ts", ...args], { env: process.env }, (error, out, said) => resolve({ code: error ? error.code : 0, out, said })),
    );
  const wrong = await run("capture", id, "--draws", "3");
  assert.equal(wrong.code, 2);
  assert.match(wrong.said, /capture takes no --draws/);
});
