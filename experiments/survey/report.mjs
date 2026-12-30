// Sums up a survey run: for each image, whether a clone of it repeats random values. Usage: node report.mjs RESULTS
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined);

/** One row per image, in the order of the cases. Each image was checked in rounds, each from a capture of its own. */
export function rows(cases, dir) {
  return cases.map(({ name, image, kind }) => {
    const status = read(join(dir, `${name}.status.json`));
    const row = { name, image, kind, outcome: "no result", rounds: 0, repeatedIn: 0, asked: [], repeated: [], independent: 0 };
    if (!status) return row;
    if (status.stage === "did not start") return { ...row, outcome: "did not start" };
    const reports = (status.codes ?? []).map((_, i) => read(join(dir, `${name}.${i + 1}.json`))).filter(Boolean);
    if (reports.length === 0) return { ...row, outcome: "check failed" };
    const verdicts = reports.map((report) => report.verdict);
    const subjects = reports.flatMap((report) => report.subjects);
    const findings = subjects.flatMap((one) => one.findings.map((finding) => ({ ...finding, program: one.program })));
    const label = (finding) => `${finding.label} (${finding.program})`;
    // A kernel that repeats makes a round worthless, so it outweighs what the others found.
    const outcome = verdicts.includes("invalid") ? "invalid" : verdicts.includes("fail") ? "repeats" : verdicts.includes("pass") ? "no repeat seen" : "nothing to compare";
    return {
      ...row,
      outcome,
      rounds: reports.length,
      repeatedIn: verdicts.filter((verdict) => verdict === "fail").length,
      asked: [...new Set(subjects.filter((one) => one.findings.length > 0).map((one) => `${one.program} (${one.protocol})`))],
      repeated: [...new Set(findings.filter((finding) => finding.state === "repeated").map(label))],
      independent: new Set(findings.filter((finding) => finding.state === "independent").map(label)).size,
    };
  });
}

const cell = (text) => text.replaceAll("|", "\\|");

export function markdown(all) {
  const count = (outcome) => all.filter((row) => row.outcome === outcome).length;
  const ran = count("repeats") + count("no repeat seen") + count("nothing to compare");
  const lines = [
    `Of ${ran} images that ran and were asked, ${count("repeats")} repeat random values in a clone, ${count("no repeat seen")} did not, and ${count("nothing to compare")} gave nothing random to compare.` +
      ` ${count("did not start")} did not start with this setup, ${count("check failed") + count("invalid") + count("no result")} gave no usable result.`,
    "",
    "| Image | Kind | Result, in rounds | What repeats | Values that differed |",
    "|---|---|---|---|---|",
    ...all.map((row) =>
      `| \`${cell(row.image.replace(/^docker\.io\/(library\/)?/, ""))}\` | ${row.kind} | ${row.outcome === "repeats" ? `**repeats**, in ${row.repeatedIn} of ${row.rounds}` : row.outcome} | ${cell(row.repeated.join(", ")) || "–"} | ${row.independent || "–"} |`,
    ),
  ];
  return `${lines.join("\n")}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [dir] = process.argv.slice(2);
  const cases = JSON.parse(readFileSync(new URL("cases.json", import.meta.url), "utf8"));
  const all = rows(cases, dir);
  writeFileSync(join(dir, "survey.json"), `${JSON.stringify(all, null, 1)}\n`);
  process.stdout.write(markdown(all));
}
