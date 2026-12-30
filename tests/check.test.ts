/** The whole check against virtax's own fake cluster. Tunnels lead to real servers on this computer. */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, connect as dial, type AddressInfo, type Server } from "node:net";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer as createHttps } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { connect, type Client, type MachineId } from "virtax";
import { control, type Control } from "virtax/testing";
import { check, type Report } from "../src/check.ts";
import { readListeners } from "../src/inside.ts";

let cluster: Control;
let client: Client;
let machine: MachineId;
const servers: Server[] = [];
/** Port inside the machine, to the servers that stand for it in the rehearsal, the first and the second twin. */
const inside = new Map<number, { program: string; ports: number[] }>();
let kernel = () => randomUUID() as string;
/** What the files that name a machine hash to, in the twin with this turn. */
let identity = (_turn: number) => "";
const twins: string[] = [];
const turn = (id: string) => {
  if (!twins.includes(id)) twins.push(id);
  return twins.indexOf(id) % 3;
};

async function listen(server: Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

/** A generator as a program keeps it in its own memory: the same seed gives the same values. */
function memory(seed: string): () => string {
  let count = 0;
  return () => createHash("sha256").update(`${seed}${(count += 1)}`).digest("hex");
}

type Kind = (next: () => string) => Promise<number>;
/** One server for each copy. What the rehearsal draws must not move the twins on, as their memories are their own. */
const serve = (kind: Kind, first: () => string, second: () => string, rehearsal = memory("rehearsal")) => Promise.all([rehearsal, first, second].map(kind));

const web = (next: () => string) => listen(createHttp((_, answer) => answer.setHeader("X-Request-Id", next().slice(0, 32)).end(`{"token":"${next()}","build":"5f2c8a9d1e7b4c60"}`)));

const redis = (next: () => string) =>
  listen(
    createServer((socket) => {
      socket.on("error", () => {});
      socket.on("data", (said) => {
        const line = said.toString();
        if (line === "PING\r\n") socket.write("+PONG\r\n");
        else if (line === "ACL GENPASS\r\n") socket.write(`$64\r\n${next()}\r\n`);
      });
    }),
  );

const mysql = (next: () => string) =>
  listen(
    createServer((socket) => {
      const salt = Buffer.from(next(), "hex");
      const body = Buffer.concat([Buffer.from("\x0a8.4.0\0", "latin1"), Buffer.alloc(4, 1), salt.subarray(0, 8), Buffer.alloc(19), salt.subarray(8, 20), Buffer.from([0])]);
      socket.on("error", () => {});
      socket.write(Buffer.concat([Buffer.from([body.length, 0, 0, 0]), body]));
    }),
  );

before(async () => {
  cluster = await control({
    exec: ({ machine: id, command }) => {
      const script = command[2] ?? "";
      if (script.includes("/proc/net/tcp")) {
        const lines = [...inside].flatMap(([port, { program }], at) => [`listen 00000000:${port.toString(16).toUpperCase().padStart(4, "0")} ${at + 1}`, `holds socket:[${at + 1}] ${at + 7} ${program}`]);
        return { output: `${lines.join("\n")}\n`, code: 0 };
      }
      if (script.includes("random/uuid")) return { output: `${kernel()}\n`, code: 0 };
      if (script.includes("/etc/machine-id")) return { output: identity(turn(id)), code: 0 };
      return script === "print-token" ? { output: `token=${turn(id)}${randomBytes(20).toString("hex")}\n`, code: 0 } : { errors: "no such command", code: 127 };
    },
    handlers: {
      "Inside.Tunnel": (call) =>
        new Promise<void>((resolve) => {
          call.on("data", (request: any) => {
            if (request.start) {
              const at = inside.get(request.start.port.port)!.ports[turn(request.start.machine)]!;
              const socket = dial(at, "127.0.0.1");
              call.socket = socket;
              socket.on("data", (bytes) => call.write({ bytes }));
              socket.on("close", () => resolve());
              socket.on("error", () => resolve());
            } else if (request.chunk) call.socket.write(request.chunk.bytes);
          });
          call.on("end", () => call.socket?.end());
          call.on("cancelled", () => (call.socket?.destroy(), resolve()));
        }),
    },
  });
  client = await connect({ endpoint: "api.virtax.example", apiKey: "test" });
  const network = await client.network.create({ name: "app" });
  const made = await client.machine.create({ name: "shop", from: await client.image.oci("docker.io/library/busybox:1.37"), devices: [client.machine.device.net({ name: "eth0", network })] });
  await client.machine.until(made, "running");
  machine = made.id;
});

after(async () => {
  await client.close();
  await cluster.close();
  for (const server of servers) server.close();
});

const run = (probes: { name: string; command: string }[] = [], path?: string): Promise<Report> => {
  twins.length = 0;
  return check(client, machine, { draws: 3, probes, ...(path ? { path } : {}), signal: AbortSignal.timeout(50_000), say: () => {} });
};

test("names the programs that repeat, clears the one that does not, and leaves nothing behind", async () => {
  inside.clear();
  inside.set(80, { program: "node", ports: await serve(web, memory("same"), memory("same")) });
  inside.set(6379, { program: "redis-server", ports: await serve(redis, memory("r"), memory("r")) });
  inside.set(3306, { program: "mysqld", ports: await serve(mysql, memory("one"), memory("two")) });
  const report = await run();
  const states = Object.fromEntries(report.subjects.map((one) => [one.program, [one.protocol, Object.fromEntries(one.findings.map((f) => [f.label, f.state]))]]));
  assert.deepEqual(states, {
    node: ["http", { "header X-Request-Id": "repeated", token: "repeated", build: "constant" }],
    "redis-server": ["redis", { "ACL GENPASS": "repeated" }],
    mysqld: ["mysql", { "login salt": "independent" }],
  });
  assert.equal(report.verdict, "fail");
  assert.deepEqual((await client.machine.list()).map((one) => one.id), [machine]);
  assert.deepEqual(await client.point.list(), []);
  assert.deepEqual((await client.network.list()).map((one) => one.name), ["app"]);
  assert.equal((await client.disk.list()).length, 1);
});

/** A certificate for this run only, or none where openssl is missing. */
function certificate(): { key: Buffer; cert: Buffer } | undefined {
  const dir = mkdtempSync(join(tmpdir(), "selfsame-"));
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", "key.pem", "-out", "cert.pem"], { cwd: dir, stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
    return { key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) };
  } catch {
    return undefined;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("looks inside TLS, at the handshake and at the page", async (t) => {
  const pair = certificate();
  if (!pair) return t.skip("no openssl here");
  const secure = (next: () => string) => listen(createHttps(pair, (_, answer) => answer.end(`token=${next()}`)));
  inside.clear();
  inside.set(443, { program: "shop", ports: await serve(secure, memory("s"), memory("s")) });
  const [shop] = (await run()).subjects;
  assert.equal(shop!.protocol, "https");
  assert.deepEqual(Object.fromEntries(shop!.findings.map((f) => [f.label, f.state])), { "TLS server random": "independent", "TLS key share": "independent", token: "repeated" });
});

test("asks HTTP servers for the page it is given", async () => {
  // As many apps do: the front page says nothing, and the sign-in page sets a session cookie.
  const shop = (next: () => string) =>
    listen(createHttp((asked, answer) => (asked.url === "/login" ? answer.setHeader("Set-Cookie", `session=${next()}; HttpOnly`) : answer).end("welcome")));
  inside.clear();
  inside.set(8080, { program: "shop", ports: await serve(shop, memory("same"), memory("same")) });
  assert.equal((await run()).verdict, "inconclusive");
  const [asked] = (await run([], "/login")).subjects;
  assert.deepEqual(Object.fromEntries(asked!.findings.map((f) => [f.label, f.state])), { "header session": "repeated" });
});

test("catches a program that makes its random state on first use", async () => {
  // As nginx does: until something is drawn there is no state to copy, and each clone makes its own.
  let made: string | undefined;
  const rehearsal = () => memory((made ??= randomUUID()))();
  const twin = () => {
    let draw: (() => string) | undefined;
    return () => (draw ??= memory(made ?? randomUUID()))();
  };
  inside.clear();
  inside.set(8080, { program: "nginx", ports: await serve(web, twin(), twin(), rehearsal) });
  const report = await run();
  assert.equal(report.verdict, "fail");
});

test("a connection that breaks is said to have broken", async () => {
  inside.clear();
  const report = await run();
  assert.equal(report.verdict, "inconclusive");
  inside.set(9, { program: "gone", ports: [1, 1, 1] });
  const [gone] = (await run()).subjects;
  assert.match(gone!.note!, /broke|understands/);
});

test("a probe of your own is compared too, and a safe one passes", async () => {
  inside.clear();
  const report = await run([{ name: "tokens", command: "print-token" }]);
  assert.equal(report.verdict, "pass");
});

test("nothing to compare is inconclusive, not a pass", async () => {
  inside.clear();
  const report = await run([{ name: "broken", command: "missing" }]);
  assert.equal(report.verdict, "inconclusive");
  assert.match(report.subjects[0]!.note!, /code 127/);
});

test("a kernel that repeats makes the check invalid", async () => {
  inside.clear();
  const before = kernel;
  kernel = () => "3d4b1b0e-7a51-4c7e-9b0e-52f0a1c2d3e4";
  try {
    assert.equal((await run()).verdict, "invalid");
  } finally {
    kernel = before;
  }
});

test("a server and its workers are one program, named after the oldest", () => {
  const output = "listen 00000000:1F90 55\nlisten 00000000000000000000000000000000:1F90 56\nholds socket:[55] 31 nginx\nholds socket:[55] 7 nginx\n";
  assert.deepEqual(readListeners(output), [{ port: 8080, program: "nginx", pid: 7 }]);
});

test("files that name the machine are compared, and one in both twins is shared by every clone", async () => {
  inside.clear();
  const before = identity;
  identity = (turn) => `/etc/machine-id 9f2c\n/etc/ssh/ssh_host_ed25519_key k${turn}\n`;
  try {
    const report = await run();
    const files = report.subjects.find((one) => one.program === "machine identity");
    assert.deepEqual(Object.fromEntries(files!.findings.map((f) => [f.label, f.state])), { "/etc/machine-id": "repeated", "/etc/ssh/ssh_host_ed25519_key": "independent" });
    assert.equal(report.verdict, "fail");
  } finally {
    identity = before;
  }
});
