import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { test } from "node:test";
// @ts-expect-error: a plain script, without types
import { judge, measure } from "../experiments/window/report.mjs";

const probe = readFileSync(new URL("../experiments/window/probe.js", import.meta.url), "utf8");
/** Runs the probe. `watching` is done once it has begun, however slow this computer is. */
function start(...args: string[]) {
  const child = spawn(process.execPath, ["-e", probe, ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (bytes) => (out += bytes));
  const watching = new Promise<void>((done) => child.stderr.on("data", (bytes) => String(bytes).includes("watching") && done()));
  const answers = new Promise<any>((done, failed) => child.on("close", (code) => (code ? failed(new Error(`the probe ended with ${code}`)) : done(JSON.parse(out)))));
  return { watching, answers };
}
const memory = (seed: string) => { let n = 0; return () => createHash("sha256").update(`${seed}${n++}`).digest("hex"); };

/** Stands for Redis, with its answers drawn from one memory. */
const redis = (next: () => string) => createServer((socket) => { socket.on("error", () => {}); socket.on("data", () => socket.write(`$64\r\n${next()}\r\n`)); });
const listen = (server: Server, port = 0) => new Promise<number>((done) => server.listen(port, "127.0.0.1", () => done((server.address() as { port: number }).port)));
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("the watcher sees what a machine says before it is repaired", async () => {
  const source = redis(memory("copied"));
  const port = String(await listen(source));
  const expected = await start("ask", "127.0.0.1", port, "redis", "400").answers;
  assert.equal(expected.answers.length, 400);
  source.close();

  // The clone comes up late, answers from the copied memory, restarts, and then answers from its own.
  const probing = start("watch", "127.0.0.1", port, "redis", "4");
  await probing.watching;
  await wait(200);
  const early = redis(memory("copied"));
  await listen(early, Number(port));
  await wait(300);
  await new Promise((done) => early.close(done));
  await wait(200);
  const late = redis(memory("own"));
  await listen(late, Number(port));
  const seen = measure(expected, await probing.answers);
  late.close();

  assert.ok(seen.copied > 0 && seen.answers > seen.copied, JSON.stringify(seen));
  assert.ok(seen.openFor > 50 && seen.openFor < 1500, JSON.stringify(seen));
  assert.ok(seen.silentFor >= 100, JSON.stringify(seen));
  assert.equal(seen.endsRenewed, true);
});

test("a run that shows nothing is not taken as closed", () => {
  const leaky = { copied: 9, endsRenewed: false };
  const clean = { copied: 0, endsRenewed: true };
  const late = { copied: 9, endsRenewed: true };
  assert.equal(judge([leaky], [late], [clean]), "closed");
  assert.equal(judge([leaky], [late], [clean, late]), "open");
  assert.equal(judge([clean], [late], [clean]), "invalid");
  assert.equal(judge([leaky], [late], []), "invalid");
  assert.equal(judge([leaky], [leaky], [clean]), "not repaired");
  assert.equal(judge([leaky], [late], [leaky]), "not repaired");
  assert.equal(measure({ answers: [] }, { answers: [] }).endsRenewed, false);
});
