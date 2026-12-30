import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
// @ts-expect-error: a plain script, without types
import { markdown, rows } from "../experiments/survey/report.mjs";

test("the survey report tells each outcome apart and counts them", () => {
  const dir = mkdtempSync(join(tmpdir(), "selfsame-survey-"));
  try {
    const put = (file: string, value: unknown) => writeFileSync(join(dir, file), JSON.stringify(value));
    const subject = (program: string, protocol: string, ...states: string[]) => ({ program, protocol, findings: states.map((state, i) => ({ label: `v${i}`, state, drawn: 5, shared: state === "repeated" ? 5 : 0 })) });
    put("redis.status.json", { stage: "checked", codes: [1, 1, 0] });
    put("redis.1.json", { verdict: "fail", subjects: [subject("redis-server", "redis", "repeated")] });
    put("redis.2.json", { verdict: "fail", subjects: [subject("redis-server", "redis", "repeated")] });
    put("redis.3.json", { verdict: "pass", subjects: [subject("redis-server", "redis", "independent")] });
    put("caddy.status.json", { stage: "checked", codes: [0] });
    put("caddy.1.json", { verdict: "pass", subjects: [subject("caddy", "https", "independent", "independent"), subject("caddy", "http")] });
    put("kong.status.json", { stage: "checked", codes: [2] });
    put("kong.1.json", { verdict: "inconclusive", subjects: [subject("nginx", "http", "constant")] });
    put("jenkins.status.json", { stage: "did not start", codes: [2] });
    put("vault.status.json", { stage: "checked", codes: [2] });
    const cases = ["redis", "caddy", "kong", "jenkins", "vault", "keycloak"].map((name) => ({ name, image: `docker.io/library/${name}:1`, kind: "k" }));
    const all = rows(cases, dir);
    assert.deepEqual(
      all.map((row: { name: string; outcome: string }) => [row.name, row.outcome]),
      [["redis", "repeats"], ["caddy", "no repeat seen"], ["kong", "nothing to compare"], ["jenkins", "did not start"], ["vault", "check failed"], ["keycloak", "no result"]],
    );
    assert.deepEqual(all[0].repeated, ["v0 (redis-server)"]);
    assert.deepEqual([all[0].repeatedIn, all[0].rounds], [2, 3]);
    assert.equal(all[1].independent, 2);
    const text = markdown(all);
    assert.match(text, /^Of 3 images that ran and were asked, 1 repeat random values in a clone, 1 did not, and 1 gave nothing random to compare\. 1 did not start with this setup, 2 gave no usable result\./);
    assert.match(text, /\| `redis:1` \| k \| \*\*repeats\*\*, in 2 of 3 \| v0 \(redis-server\) \| 1 \|/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every survey case names an image and a port, and only once", async () => {
  const { readFileSync } = await import("node:fs");
  const cases = JSON.parse(readFileSync(new URL("../experiments/survey/cases.json", import.meta.url), "utf8")) as { name: string; image: string; port: number; app?: string }[];
  assert.ok(cases.length >= 30);
  assert.equal(new Set(cases.map((one) => one.name)).size, cases.length);
  for (const one of cases) {
    assert.match(one.image, /^[a-z0-9.-]+\/[\w./-]+:[\w.-]+$/, one.name);
    assert.ok(Number.isInteger(one.port), one.name);
    if (one.app) readFileSync(new URL(`../experiments/survey/${one.app}`, import.meta.url));
  }
});
