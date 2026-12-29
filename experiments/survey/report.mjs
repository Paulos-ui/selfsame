// Sums up a survey run: for each image, whether a clone of it repeats random values. Usage: node report.mjs RESULTS
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined);

/** One row per image, in the order of the cases. */
export function rows(cases, dir) {
  return cases.map(({ name, image, kind }) => {
    const status = read(join(dir, `${name}.status.json`));
    const report = status?.stage === "checked" ? read(join(dir, `${name}.json`)) : undefined;
    const row = { name, image, kind, outcome: "no result", asked: [], repeated: [], independent: 0 };
    if (!status) return row;
    if (status.stage === "did not start") return { ...row, outcome: "did not start" };
    if (!report) return { ...row, outcome: "check failed" };
    const findings = report.subjects.flatMap((one) => one.findings.map((finding) => ({ ...finding, program: one.program })));
    return {
      ...row,
      outcome: { fail: "repeats", pass: "no repeat seen", inconclusive: "nothing to compare", invalid: "invalid" }[report.verdict],
      asked: [...new Set(report.subjects.filter((one) => one.findings.length > 0).map((one) => `${one.program} (${one.protocol})`))],
      repeated: findings.filter((finding) => finding.state === "repeated").map((finding) => `${finding.label} (${finding.program})`),
      independent: findings.filter((finding) => finding.state === "independent").length,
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
    "| Image | Kind | Result | What repeats | Values that differed |",
    "|---|---|---|---|---|",
    ...all.map((row) =>
      `| \`${cell(row.image.replace(/^docker\.io\/(library\/)?/, ""))}\` | ${row.kind} | ${row.outcome === "repeats" ? "**repeats**" : row.outcome} | ${cell(row.repeated.join(", ")) || "–"} | ${row.independent || "–"} |`,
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
