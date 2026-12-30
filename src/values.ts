/** Finds random-looking values in what a program answered, and compares what two twins gave. */

export interface Value {
  readonly label: string;
  readonly value: string;
  /** Which request gave it, when there were several. */
  readonly draw?: number;
}

export type State = "repeated" | "independent" | "constant" | "sequence";

export interface Finding {
  readonly label: string;
  readonly state: State;
  /** Different values the first twin gave. */
  readonly drawn: number;
  /** How many of them the second twin gave too. */
  readonly shared: number;
  readonly example?: string;
}

const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const shapes = new RegExp(`(?<![\\w-])(${uuid.source}|\\d?\\.\\d{12,}|[A-Za-z0-9+/_-]{16,}={0,2})(?![\\w-])`, "gi");

/** Fewer bits than this can match by chance or by being small numbers, so they are left out. */
const enoughBits = 40;

function looksRandom(token: string): boolean {
  if (new RegExp(`^${uuid.source}$`, "i").test(token)) return true;
  if (/^\d?\.\d+$/.test(token)) return true;
  if (/^[0-9a-f]+$/i.test(token)) return /\d/.test(token) && token.length * 4 >= enoughBits;
  return /\d/.test(token) && /[a-z]/.test(token) && /[A-Z]/.test(token);
}

/** The name written just before a value: `name: value`, `name=value`, `"name": "value"` or `name<tab>value`. */
function nameBefore(text: string): string | undefined {
  return /([\w$][\w.$ -]*)["']?[ ]*[:=\t][ ]*["']?$/.exec(text)?.[1]?.trim();
}

export function extract(text: string, prefix = ""): Value[] {
  const values: Value[] = [];
  let unnamed = 0;
  for (const line of text.split(/\r?\n/)) {
    for (const match of line.matchAll(shapes)) {
      const token = match[1]!;
      if (!looksRandom(token)) continue;
      const name = nameBefore(line.slice(0, match.index)) ?? `value ${(unnamed += 1)}`;
      values.push({ label: prefix + name, value: withoutTime(token) });
    }
  }
  return values;
}

/** A version 7 UUID opens with the time. Only the rest of it is random, so only the rest is compared. */
function withoutTime(token: string): string {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-7/i.test(token) ? token.slice(14) : token;
}

function asNumber(value: string): bigint | undefined {
  const plain = value.replaceAll("-", "").replace(/^\d?\./, "");
  if (/^\d+$/.test(plain)) return BigInt(plain);
  return /^[0-9a-f]+$/i.test(plain) ? BigInt(`0x${plain}`) : undefined;
}

/** Counters and clocks step by little compared to their size. Two twins may count alike without sharing anything secret. */
function isSequence(values: readonly string[]): boolean {
  const numbers = values.map(asNumber);
  return numbers.every((now, at) => {
    const before = at === 0 ? now : numbers[at - 1];
    if (now === undefined || before === undefined) return false;
    const step = now > before ? now - before : before - now;
    return step < 1n << 32n && step * 1000n <= now;
  });
}

/**
 * The values of one label that were new to one request. A value that came back in two requests of the same twin is a
 * setting, such as a hash of a file in a link, even when a page holds several of them under one name.
 */
function fresh(values: readonly Value[]): string[] {
  const draws = new Map<string, Set<number | undefined>>();
  for (const { value, draw } of values) draws.set(value, (draws.get(value) ?? new Set()).add(draw));
  return [...draws].filter(([, seen]) => seen.size === 1 || seen.has(undefined)).map(([value]) => value);
}

export function compare(first: readonly Value[], second: readonly Value[]): Finding[] {
  const labels = new Set([...first, ...second].map((one) => one.label));
  return [...labels].map((label) => {
    const of = (values: readonly Value[]) => values.filter((one) => one.label === label);
    const distinct = (values: readonly Value[]) => [...new Set(values.map((one) => one.value))];
    const [a, b] = [distinct(of(first)), distinct(of(second))];
    const changing = fresh(of(first));
    const both = a.filter((value) => b.includes(value));
    const found = { label, drawn: a.length, shared: both.length };
    if (new Set([...a, ...b]).size === 1) return { ...found, state: "constant" };
    if (changing.length > 1 && isSequence(changing)) return { ...found, state: "sequence" };
    // Something that never changed inside a twin is a setting, unless the twins disagree on it.
    const repeated = changing.filter((value) => b.includes(value));
    if (repeated.length > 0 && changing.length > 1) return { ...found, shared: repeated.length, state: "repeated", example: repeated[0]! };
    return { ...found, state: both.length > 0 ? "constant" : "independent" };
  });
}
