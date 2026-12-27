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
    first: answers[0]?.got ?? null,
    copied: copied.length,
    // From the first answer of any kind to the last copied one: how long a caller could be told a copied value.
    openFor: copied.length ? copied.at(-1).got - answers[0].got : 0,
    // With no answer at all in between, a caller waits this long.
    silentFor: copied.length && own.length ? Math.max(0, own[0].got - copied.at(-1).got) : 0,
    endsRenewed: answers.length > 0 && !copied.includes(answers.at(-1)),
  };
}

export function judge(plain, repaired, held) {
  // Without the repair the copied values must show, or the watching itself does not work.
  if (![plain, repaired, held].every((clones) => clones.length) || plain.some((one) => !one.copied)) return "invalid";
  if ([...repaired, ...held].some((one) => !one.endsRenewed)) return "not repaired";
  // The repair alone is expected to be late. Holding the programs is what has to close the gap.
  return held.some((one) => one.copied) ? "open" : "closed";
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [dir, name] = process.argv.slice(2);
  const load = (file) => JSON.parse(readFileSync(join(dir, file), "utf8"));
  const modes = Object.entries({ plain: "without repair", repaired: "with repair", held: "held, with repair" }).map(([mode, label]) => {
    const expected = load(`${name}-${mode}-expected.json`);
    const clones = readdirSync(dir).filter((file) => file.startsWith(`${name}-${mode}-clone`) && file.endsWith(".json")).sort();
    return [label, clones.map((file) => measure(expected, load(file)))];
  });
  console.log(`| ${name} | Answers | Copied from the source | Copied values for | Then silent for | First answer at | Ends with its own |\n|---|---|---|---|---|---|---|`);
  for (const [label, clones] of modes)
    clones.forEach((one, i) => console.log(`| ${label}, clone ${i + 1} | ${one.answers} | ${one.copied} | ${one.openFor} ms | ${one.silentFor} ms | ${one.first} ms | ${one.endsRenewed ? "yes" : "no"} |`));
  console.log("\nThe first answer counts from the start of the watching, which is before the clone is asked for.");
  const verdict = judge(...modes.map(([, clones]) => clones));
  console.log({
    invalid: "\nINVALID  A clone without the repair gave no copied value, so this run shows nothing.",
    "not repaired": "\nNOT REPAIRED  A clone with the repair still gave copied values at the end, or no answer.",
    open: "\nOPEN  A held clone gave copied values.",
    closed: "\nCLOSED  No held clone was seen to give a copied value.",
  }[verdict]);
  process.exitCode = { closed: 0, invalid: 2 }[verdict] ?? 1;
}
