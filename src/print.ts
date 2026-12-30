import type { Report } from "./check.ts";

const words = { pass: "PASS", fail: "FAIL", inconclusive: "INCONCLUSIVE", invalid: "INVALID" } as const;

export function print(report: Report): string {
  const lines = [`${report.name ?? report.machine}`, ""];
  for (const subject of report.subjects) {
    const where = subject.port ? `port ${subject.port}, ${subject.protocol}` : subject.protocol === "files" ? "files made once, at the first start" : "your probe";
    lines.push(`${subject.program}${subject.pid ? ` (pid ${subject.pid})` : ""}, ${where}`);
    for (const { label, state, shared, drawn, example } of subject.findings) {
      if (state === "repeated" && subject.protocol === "files") lines.push(`  SHARED   ${label}: the same in both twins, ${example}`);
      else if (state === "repeated") lines.push(`  REPEATS  ${label}: ${shared} of ${drawn} the same in both twins, such as ${example}`);
      if (state === "independent") lines.push(`  differs  ${label}`);
    }
    if (!subject.findings.some((one) => one.state === "repeated" || one.state === "independent")) lines.push(`  not checked: ${subject.note ?? "no random value in its answers"}`);
    else if (subject.note) lines.push(`  note: ${subject.note}`);
    lines.push("");
  }
  lines.push(`${words[report.verdict]}  ${report.why}`);
  return lines.join("\n");
}
