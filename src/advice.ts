/** What to do about a failed check: the repair's config for the programs that repeated, and what it cannot renew. */
import type { Report } from "./check.ts";

export interface Advice {
  /** The rules for the guest service, as its config takes them. */
  readonly programs: readonly { readonly program: string; readonly how: "reload" | "restart" }[];
  /** The flags to start the machine with, so that every clone is repaired. Empty when nothing needs the service. */
  readonly flags: string;
  /** What the repair does not renew, in a line each. */
  readonly besides: readonly string[];
}

/** Programs that replace their workers on HUP, which keeps their connections. Every other one is restarted. */
const reloads = new Set(["nginx"]);

export function advise(report: Report): Advice | undefined {
  if (report.verdict !== "fail") return undefined;
  const repeated = report.subjects.filter((subject) => subject.findings.some((one) => one.state === "repeated"));
  const programs: Advice["programs"][number][] = [];
  const besides: string[] = [];
  for (const subject of repeated) {
    if (subject.protocol === "files") {
      const files = subject.findings.filter((one) => one.state === "repeated").map((one) => one.label);
      const keys = files.filter((file) => file.startsWith("/etc/ssh/"));
      if (keys.length > 0) besides.push(`${keys.join(", ")}: the same in every clone. The repair leaves host keys to whoever deploys the image; make them after a start from a point, or give each clone its own.`);
      continue;
    }
    // A probe of your own has no pid: the program it asks is not known here.
    if (subject.pid === undefined) {
      besides.push(`your probe ${subject.program}: name the program it asks in the config below, with "how": "restart".`);
      continue;
    }
    if (!programs.some((one) => one.program === subject.program)) programs.push({ program: subject.program, how: reloads.has(subject.program) ? "reload" : "restart" });
  }
  const identity = repeated.some((subject) => subject.protocol === "files" && subject.findings.some((one) => one.state === "repeated" && !one.label.startsWith("/etc/ssh/")));
  if (programs.length === 0 && !identity) return { programs, flags: "", besides };
  const config = JSON.stringify({ programs });
  const restarts = programs.some((one) => one.how === "restart");
  const flags = programs.length === 0 ? "--service selfsame" : `--service selfsame${restarts ? " --when-it-ends restart" : ""} --config 'selfsame=${config}'`;
  return { programs, flags, besides };
}

export function printAdvice(advice: Advice | undefined): string {
  if (!advice) return "";
  const lines = [""];
  if (advice.flags) {
    lines.push("To repair every clone, start the machine with the Selfsame guest service:", `  vx machine create ... ${advice.flags}`);
    if (advice.programs.some((one) => one.how === "restart")) lines.push("A restart loses what those programs held only in memory. Add \"hold\" to the config and use selfsame capture, so that no clone answers before it is repaired.");
  }
  for (const line of advice.besides) lines.push(`Not repaired: ${line}`);
  return lines.join("\n");
}
