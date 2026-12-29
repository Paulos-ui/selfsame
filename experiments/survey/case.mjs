// Prints one field of a survey case, the items of a list separated by NUL, so that a shell can read them whole.
// Usage: node case.mjs NAME FIELD
import { readFileSync } from "node:fs";

const [name, field] = process.argv.slice(2);
const one = JSON.parse(readFileSync(new URL("cases.json", import.meta.url), "utf8")).find((it) => it.name === name);
if (!one) {
  console.error(`no such case: ${name}`);
  process.exit(2);
}
const value = field === "probes" ? (one.probes ?? []).map((probe) => `${probe.name}=${probe.command}`) : one[field];
if (Array.isArray(value)) process.stdout.write(value.map((item) => `${item}\0`).join(""));
else if (value !== undefined) process.stdout.write(String(value));
