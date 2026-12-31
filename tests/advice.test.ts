import assert from "node:assert/strict";
import { test } from "node:test";
import { advise, printAdvice } from "../src/advice.ts";
import type { Report, Subject } from "../src/check.ts";

const finding = (label: string, state: "repeated" | "independent") => ({ label, state, drawn: 5, shared: state === "repeated" ? 5 : 0 });
const report = (verdict: Report["verdict"], subjects: Subject[]): Report => ({ machine: "m", checkedAt: "", draws: 5, verdict, why: "", subjects });

test("a failed check names each repeating program with the way the repair renews it", () => {
  const advice = advise(report("fail", [
    { program: "nginx", pid: 1, port: 8443, protocol: "https", findings: [finding("TLS server random", "repeated")] },
    { program: "redis-server", pid: 7, port: 6379, protocol: "redis", findings: [finding("ACL GENPASS", "repeated")] },
    { program: "redis-server", pid: 7, port: 6380, protocol: "redis", findings: [finding("ACL GENPASS", "repeated")] },
    { program: "caddy", pid: 9, port: 443, protocol: "https", findings: [finding("TLS server random", "independent")] },
  ]))!;
  assert.deepEqual(advice.programs, [{ program: "nginx", how: "reload" }, { program: "redis-server", how: "restart" }]);
  assert.equal(advice.flags, `--service selfsame --when-it-ends restart --config 'selfsame={"programs":[{"program":"nginx","how":"reload"},{"program":"redis-server","how":"restart"}]}'`);
  assert.match(printAdvice(advice), /vx machine create \.\.\. --service selfsame/);
});

test("a shared machine id or host key needs only the service, and a probe is named as not repaired", () => {
  const advice = advise(report("fail", [
    { program: "machine identity", protocol: "files", findings: [finding("/etc/machine-id", "repeated"), finding("/etc/ssh/ssh_host_ed25519_key", "repeated")] },
    { program: "ids", protocol: "probe", findings: [finding("value 1", "repeated")] },
  ]))!;
  assert.deepEqual(advice.programs, []);
  assert.equal(advice.flags, "--service selfsame");
  assert.equal(advice.besides.length, 1);
  assert.match(advice.besides[0]!, /probe ids/);
  const keys = advise(report("fail", [{ program: "machine identity", protocol: "files", findings: [finding("/etc/ssh/ssh_host_rsa_key", "repeated")] }]))!;
  assert.equal(keys.flags, "--service selfsame");
  assert.deepEqual(keys.besides, []);
});

test("a check that did not fail gives no advice", () => {
  assert.equal(advise(report("pass", [])), undefined);
  assert.equal(printAdvice(undefined), "");
});
