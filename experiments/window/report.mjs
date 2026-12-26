// Finds the answers a clone gave before it was repaired. Usage: report.mjs DIR CASE
// `expected` holds what the source said after the capture, which is what a clone says while its state is still copied.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function measure(expected, watched) {
  const known = new Set(expected.answers.flatMap((one) => one.values));
  const answers = [...watched.answers].sort((a, b) => a.got - b.got);
  const copied = answers.filter((one) => one.values.some((value) => known.has(value)));
  const own = answers.filter((one) => !copied.includes(one));
  return {
    answers: answers.length,
    copied: copied.length,
    // From the first answer of any kind to the last copied one: how long a caller could be told a copied value.
    openFor: copied.length ? copied.at(-1).got - answers[0].got : 0,
    // With no answer at all in between, a caller waits this long.
    silentFor: copied.length && own.length ? Math.max(0, own[0].got - copied.at(-1).got) : 0,
    endsRenewed: answers.length > 0 && !copied.includes(answers.at(-1)),
  };
}

export function judge(plain, repaired) {
  // Without the repair the copied values must show, or the watching itself does not work.
  if (!plain.length || !repaired.length || plain.some((one) => !one.copied)) return "invalid";
  if (repaired.some((one) => !one.endsRenewed)) return "not repaired";
  return repaired.some((one) => one.copied) ? "open" : "closed";
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [dir, name] = process.argv.slice(2);
  const load = (file) => JSON.parse(readFileSync(join(dir, file), "utf8"));
  const read = (mode) => {
    const expected = load(`${name}-${mode}-expected.json`);
    const clones = readdirSync(dir).filter((file) => file.startsWith(`${name}-${mode}-clone`) && file.endsWith(".json")).sort();
    return clones.map((file) => measure(expected, load(file)));
  };
  const plain = read("plain");
  const repaired = read("repaired");
  console.log(`| ${name} | Answers | Copied from the source | Copied values for | Then silent for | Ends with its own |\n|---|---|---|---|---|---|`);
  for (const [mode, clones] of [["without repair", plain], ["with repair", repaired]])
    clones.forEach((one, i) => console.log(`| ${mode}, clone ${i + 1} | ${one.answers} | ${one.copied} | ${one.openFor} ms | ${one.silentFor} ms | ${one.endsRenewed ? "yes" : "no"} |`));
  const verdict = judge(plain, repaired);
  console.log({
    invalid: "\nINVALID  A clone without the repair gave no copied value, so this run shows nothing.",
    "not repaired": "\nNOT REPAIRED  A clone still gave copied values at the end.",
    open: "\nOPEN  A repaired clone gave copied values before its repair was done.",
    closed: "\nCLOSED  No repaired clone was seen to give a copied value.",
  }[verdict]);
  process.exitCode = verdict === "invalid" ? 2 : verdict === "not repaired" ? 1 : 0;
}
