/** The whole check: a rehearsal, two twins, the same questions to both, and a verdict. */
import type { Client, MachineId, OciMachine } from "virtax";
import { identityScript, listenersScript, readIdentity, readListeners, type Listener } from "./inside.ts";
import { interrogate } from "./probes.ts";
import { withTwins } from "./twins.ts";
import { compare, extract, type Finding, type Value } from "./values.ts";

export interface Probe {
  readonly name: string;
  readonly command: string;
}

export interface Options {
  readonly draws: number;
  readonly probes: readonly Probe[];
  /** What HTTP servers are asked for, / unless given. */
  readonly path?: string;
  readonly signal: AbortSignal;
  readonly say: (line: string) => void;
}

export interface Subject {
  /** The program asked, such as `redis-server`, or the name of a probe of your own. */
  readonly program: string;
  readonly pid?: number;
  readonly port?: number;
  readonly protocol: string;
  readonly findings: readonly Finding[];
  readonly note?: string;
}

/** `pass` needs at least one random value that differed. With nothing to compare the answer is `inconclusive`, never `pass`. */
export type Verdict = "pass" | "fail" | "inconclusive" | "invalid";

export interface Report {
  readonly machine: string;
  readonly name?: string;
  readonly checkedAt: string;
  readonly draws: number;
  readonly verdict: Verdict;
  readonly why: string;
  readonly subjects: readonly Subject[];
}

interface Asked extends Omit<Subject, "findings"> {
  readonly values: readonly Value[];
}

export function judge(subjects: readonly Subject[], kernelRepeats: boolean): { verdict: Verdict; why: string } {
  if (kernelRepeats) return { verdict: "invalid", why: "Both twins got the same values from the kernel, which virtax renews in every clone. Something is wrong with this check or this host." };
  const states = subjects.flatMap((subject) => subject.findings.map((finding) => finding.state));
  const [repeated, independent] = [states.filter((s) => s === "repeated").length, states.filter((s) => s === "independent").length];
  if (repeated > 0) return { verdict: "fail", why: `${repeated} of ${repeated + independent} values that should differ are the same in a clone.` };
  if (independent > 0) return { verdict: "pass", why: `None of the ${independent} random values seen repeat in a clone. Programs that were not asked are not covered.` };
  return { verdict: "inconclusive", why: "No random value was found to compare. Give a --probe command that prints one." };
}

export async function check(client: Client, machine: MachineId, { draws, probes, path, signal, say }: Options): Promise<Report> {
  const source = await client.machine.get(machine);
  const text = new TextDecoder();
  const run = async (twin: OciMachine, script: string) => {
    const ran = await client.machine.exec(twin, ["sh", "-c", script], { timeout: 30, signal });
    return { code: ran.code, output: text.decode(ran.output), errors: text.decode(ran.errors) };
  };

  const listeners = async (twin: OciMachine): Promise<Listener[]> => {
    const { code, output, errors } = await run(twin, listenersScript);
    if (code !== 0) throw new Error(`Could not list the programs inside the machine: ${errors.trim() || `exit code ${code}`}`);
    return readListeners(output);
  };

  const question = async (twin: OciMachine): Promise<{ asked: Asked[]; kernel: string[]; identity: Map<string, string> }> => {
    const asked: Asked[] = [];
    for (const { port, program, pid } of await listeners(twin)) {
      const answers = await interrogate(() => client.machine.tunnel(twin, port, { signal }), draws, path);
      asked.push({ program, pid, port, ...answers });
    }
    for (const probe of probes) {
      const values: Value[] = [];
      let note: string | undefined;
      for (let i = 0; i < draws; i += 1) {
        const { code, output, errors } = await run(twin, probe.command);
        if (code !== 0) note = `it ended with code ${code}: ${errors.trim().slice(0, 200)}`;
        values.push(...extract(output).map((value) => ({ ...value, draw: i })));
      }
      asked.push({ program: probe.name, protocol: "command", values, ...(note ? { note } : {}) });
    }
    const kernel: string[] = [];
    for (let i = 0; i < draws; i += 1) kernel.push((await run(twin, "cat /proc/sys/kernel/random/uuid")).output.trim());
    return { asked, kernel, identity: readIdentity((await run(twin, identityScript)).output) };
  };

  say(`Capturing ${source.name ?? source.id} and rehearsing in a copy of it`);
  return withTwins(client, source, signal, question, async ({ first, second }) => {
    say(`Asking both twins for ${draws} values of each kind`);
    // One after the other, so that a clock never reads the same in both.
    const a = await question(first);
    const b = await question(second);
    if (a.kernel.some((value) => value === "")) throw new Error("The kernel gave no value to compare with, so the check cannot vouch for itself.");

    const subjects = a.asked.map(({ values, ...subject }): Subject => {
      const other = b.asked.find((one) => one.program === subject.program && one.port === subject.port);
      if (!other) return { ...subject, findings: [], note: "it ran in only one of the twins" };
      return { ...subject, findings: compare(values, other.values) };
    });
    const identity = sameIdentity(a.identity, b.identity);
    if (identity) subjects.push(identity);
    return {
      machine: source.id,
      ...(source.name ? { name: source.name } : {}),
      checkedAt: new Date().toISOString(),
      draws,
      ...judge(subjects, a.kernel.some((value) => b.kernel.includes(value))),
      subjects,
    };
  });
}

/** The files that name the machine, compared between the twins. A file in both with the same contents is shared by every clone. */
export function sameIdentity(first: ReadonlyMap<string, string>, second: ReadonlyMap<string, string>): Subject | undefined {
  const findings: Finding[] = [];
  for (const [file, hash] of first) {
    const other = second.get(file);
    if (other === undefined) continue;
    findings.push(other === hash ? { label: file, state: "repeated", drawn: 1, shared: 1, example: `sha256 ${hash.slice(0, 16)}…` } : { label: file, state: "independent", drawn: 1, shared: 0 });
  }
  return findings.length > 0 ? { program: "machine identity", protocol: "files", findings } : undefined;
}
