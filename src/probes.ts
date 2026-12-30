/** Asks a listening program, in its own protocol, for values that should be random. */
import { connect as tls } from "node:tls";
import type { Duplex as Tunnel } from "virtax";
import { extract, type Value } from "./values.ts";
import { asStream, Wire } from "./wire.ts";

export type Dial = () => Promise<Tunnel>;
export type Protocol = "http" | "https" | "tls" | "redis" | "mysql" | "ssh" | "unknown";

export interface Answers {
  readonly protocol: Protocol;
  readonly values: readonly Value[];
  readonly note?: string;
}

const greetingWait = 400;
const answerWait = 2000;

/** What an HTTP server is asked. Many apps hand out their tokens and cookies only on a page such as /login. */
export function request(path = "/"): string {
  if (!/^\/[\x21-\x7e]*$/.test(path)) throw new Error(`A path starts with / and has no spaces, not ${JSON.stringify(path)}`);
  return `GET ${path} HTTP/1.1\r\nHost: localhost\r\nUser-Agent: selfsame\r\nAccept: */*\r\nConnection: close\r\n\r\n`;
}

async function ask<T>(dial: Dial, talk: (wire: Wire) => Promise<T>): Promise<T> {
  const wire = new Wire(await dial());
  try {
    return await talk(wire);
  } finally {
    await wire.close();
  }
}

/** The Date header is a clock, and lengths are no secrets. */
export function fromHttp(answer: string): Value[] {
  const split = answer.indexOf("\r\n\r\n");
  const head = split < 0 ? answer : answer.slice(0, split);
  const body = split < 0 ? "" : answer.slice(split + 4);
  const headers = head.split("\r\n").slice(1).filter((line) => !/^(date|content-length|last-modified|expires|age):/i.test(line));
  return [...extract(headers.join("\r\n"), "header "), ...extract(body)];
}

/** MySQL and MariaDB open with a salt for the password exchange, in two parts of 8 and 12 bytes. */
export function fromMysql(greeting: Buffer): Value[] {
  if (greeting[4] !== 10) return [];
  const version = greeting.indexOf(0, 5);
  const salt = version + 5;
  if (version < 0 || greeting.length < salt + 39) return [];
  const whole = Buffer.concat([greeting.subarray(salt, salt + 8), greeting.subarray(salt + 27, salt + 39)]);
  return [{ label: "login salt", value: whole.toString("hex") }];
}

/** The cookie of an SSH key exchange: 16 bytes after the packet's length, padding and kind. */
export function fromSsh(answer: Buffer): Value[] {
  const packet = answer.indexOf("\n") + 1;
  if (packet === 0 || answer.length < packet + 22 || answer[packet + 5] !== 20) return [];
  return [{ label: "key exchange cookie", value: answer.subarray(packet + 6, packet + 22).toString("hex") }];
}

/** The random of a ServerHello and, in TLS 1.3, the server's half of the key exchange. */
export function fromServerHello(bytes: Buffer): Value[] {
  if (bytes[0] !== 22 || bytes[5] !== 2 || bytes.length < 44) return [];
  const values: Value[] = [{ label: "TLS server random", value: bytes.subarray(11, 43).toString("hex") }];
  let at = 44 + bytes[43]! + 3;
  if (bytes.length < at + 2) return values;
  const end = Math.min(at + 2 + bytes.readUInt16BE(at), bytes.length);
  at += 2;
  while (at + 4 <= end) {
    const [kind, length] = [bytes.readUInt16BE(at), bytes.readUInt16BE(at + 2)];
    if (kind === 51 && length > 4 && at + 4 + length <= end) values.push({ label: "TLS key share", value: bytes.subarray(at + 8, at + 4 + length).toString("hex") });
    at += 4 + length;
  }
  return values;
}

/** Whether an HTTP answer is whole, for servers that keep the connection open after it. */
export function isWhole(answer: string): boolean {
  const split = answer.indexOf("\r\n\r\n");
  if (split < 0) return false;
  const length = /^content-length:\s*(\d+)/im.exec(answer.slice(0, split))?.[1];
  if (length !== undefined) return answer.length - split - 4 >= Number(length);
  return /^transfer-encoding:.*chunked/im.test(answer.slice(0, split)) && answer.endsWith("0\r\n\r\n");
}

async function overTls(dial: Dial, path: string): Promise<{ values: Value[]; http: boolean } | undefined> {
  const tunnel = await dial();
  let first = Buffer.alloc(0);
  const stream = asStream(tunnel, (chunk) => {
    if (first.length < 16384) first = Buffer.concat([first, chunk]);
  });
  return new Promise((resolve) => {
    let answer = "";
    const socket = tls({ socket: stream, rejectUnauthorized: false });
    const finish = () => {
      clearTimeout(timer);
      socket.destroy();
      stream.destroy();
      const hello = fromServerHello(first);
      const http = answer.startsWith("HTTP/");
      resolve(hello.length === 0 ? undefined : { values: [...hello, ...(http ? fromHttp(answer) : [])], http });
    };
    const timer = setTimeout(finish, answerWait);
    socket.on("secureConnect", () => socket.write(request(path)));
    socket.on("data", (chunk: Buffer) => {
      answer += chunk.toString("latin1");
      if (isWhole(answer)) finish();
    });
    socket.on("error", finish);
    socket.on("end", finish);
    socket.on("close", finish);
  });
}

const redis = (dial: Dial, command: string) =>
  ask(dial, async (wire) => {
    await wire.write(`${command}\r\n`);
    const answer = await wire.read((held) => held.includes("\r\n") && !(held[0] === 36 && held.toString().split("\r\n").length < 3), answerWait);
    return answer.toString("latin1");
  });

const http = (dial: Dial, path: string) =>
  ask(dial, async (wire) => {
    await wire.write(request(path));
    return (await wire.read((held) => isWhole(held.toString("latin1")), answerWait)).toString("latin1");
  });

/** Finds out what a port speaks, then draws from it. Both twins are asked the same things in the same order. */
export async function interrogate(dial: Dial, draws: number, path = "/"): Promise<Answers> {
  request(path);
  const again = async (draw: () => Promise<readonly Value[]>) => {
    const values: Value[] = [];
    for (let i = 0; i < draws; i += 1) values.push(...(await draw()).map((value) => ({ ...value, draw: i })));
    return values;
  };

  let broke: string | undefined;
  const greeting = await ask(dial, async (wire) => {
    const held = await wire.read((held) => held.length > 0, greetingWait);
    broke = wire.broke;
    return held;
  });
  if (greeting.length === 0 && broke) return { protocol: "unknown", values: [], note: `the connection broke: ${broke}` };
  if (greeting.toString("latin1", 0, 4) === "SSH-") {
    const cookie = () =>
      ask(dial, async (wire) => {
        await wire.write("SSH-2.0-selfsame\r\n");
        return fromSsh(await wire.read((held) => held.length >= held.indexOf("\n") + 23 && held.includes("\n"), answerWait));
      });
    return { protocol: "ssh", values: await again(cookie) };
  }
  if (greeting[4] === 10 && greeting[3] === 0) {
    return { protocol: "mysql", values: await again(() => ask(dial, async (wire) => fromMysql(await wire.read((held) => held.length > 4 && held.length >= held.readUIntLE(0, 3) + 4, answerWait)))) };
  }
  if (greeting.length > 0) return { protocol: "unknown", values: [], note: "it greets in a protocol Selfsame does not speak" };

  const pong = await redis(dial, "PING");
  if (/^-(NOAUTH|DENIED)/.test(pong)) return { protocol: "redis", values: [], note: "it wants a password; give a --probe that signs in" };
  if (pong.startsWith("+PONG")) {
    return {
      protocol: "redis",
      values: await again(async () => extract((await redis(dial, "ACL GENPASS")).split("\r\n")[1] ?? "").map(({ value }) => ({ label: "ACL GENPASS", value }))),
    };
  }

  const secure = await overTls(dial, path);
  if (secure) return { protocol: secure.http ? "https" : "tls", values: await again(async () => (await overTls(dial, path))?.values ?? []) };

  if ((await http(dial, path)).startsWith("HTTP/")) return { protocol: "http", values: await again(async () => fromHttp(await http(dial, path))) };
  return { protocol: "unknown", values: [], note: "it answered nothing Selfsame understands" };
}
