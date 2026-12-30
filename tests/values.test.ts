import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { compare, extract } from "../src/values.ts";

const named = (label: string, values: readonly string[]) => values.map((value) => ({ label, value }));
const state = (a: readonly string[], b: readonly string[]) => compare(named("v", a), named("v", b))[0]!.state;
const hex = (count: number) => Array.from({ length: count }, () => randomBytes(16).toString("hex"));

test("finds values and the names in front of them", () => {
  const id = randomUUID();
  assert.deepEqual(extract(`{"id": "${id}", "n": 0.123456789012345}`), [{ label: "id", value: id }, { label: "n", value: "0.123456789012345" }]);
  assert.deepEqual(extract("Set-Cookie: sid=9fA3kQ0zPx81LmNb7TtY; Path=/", "header ")[0], { label: "header sid", value: "9fA3kQ0zPx81LmNb7TtY" });
});

test("leaves words, versions and short numbers alone", () => {
  assert.deepEqual(extract("Content-Type: application/octet-stream\nServer: nginx/1.29.4\nport 8080 internationalization 3.14159"), []);
});

test("the time in a version 7 UUID does not hide a repeated rest", () => {
  const [a, b] = ["019b5a00-0001-7abc-8def-0123456789ab", "019b5a00-ffff-7abc-8def-0123456789ab"].map((id) => extract(id)[0]!.value);
  assert.equal(a, b);
});

test("the same changing values in both twins repeat, whatever their order", () => {
  const values = hex(5);
  assert.equal(state(values, [...values].reverse()), "repeated");
  assert.equal(state(values, [...hex(4), values[2]!]), "repeated");
});

test("different values are independent", () => assert.equal(state(hex(5), hex(5)), "independent"));

test("a value that never changes is a setting, not a repeat", () => {
  const [one] = hex(1);
  assert.equal(state([one!, one!], [one!, one!]), "constant");
});

test("a value fixed inside each twin but different between them is independent", () => {
  const [a, b] = hex(2);
  assert.equal(state([a!, a!], [b!, b!]), "independent");
});

test("counters are not random", () => {
  const count = ["00000a1b2c3d4e01", "00000a1b2c3d4e02", "00000a1b2c3d4e03"];
  assert.equal(state(count, count), "sequence");
});

test("fixed values that share a name, such as hashes of files in links, are not taken for fresh ones", () => {
  const page = (draw: number) => ["a1b2c3d4e5f60718293a4b5c6d7e8f90", "0f1e2d3c4b5a69788796a5b4c3d2e1f0", "99aa88bb77cc66dd55ee44ff33001122"].map((value) => ({ label: "v", value, draw }));
  const twin = [0, 1, 2].flatMap(page);
  assert.deepEqual(compare(twin, twin).map(({ label, state }) => [label, state]), [["v", "constant"]]);
  const withToken = (token: string, draw: number) => [...page(draw), { label: "v", value: token, draw }];
  const tokens = ["5f3c9a1e7b2d48c6a0e4f1b39d7c2e58", "c81d4fe25a9b3e6f0d7c1a48b2e95f63", "3a7e1c9f5b2d84e60c1f7a3d9b5e2c48"];
  const a = tokens.flatMap((token, draw) => withToken(token, draw));
  const found = compare(a, a);
  assert.deepEqual(found.map(({ state, shared }) => [state, shared]), [["repeated", 3]]);
  assert.ok(tokens.includes(found[0]!.example!));
});
