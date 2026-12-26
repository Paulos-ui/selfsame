/** Reads and writes one connection into a machine, with a time limit on every wait. */
import { Duplex } from "node:stream";
import type { Duplex as Tunnel } from "virtax";

export class Wire {
  readonly #tunnel: Tunnel;
  #held = Buffer.alloc(0);
  #ended = false;
  /** Why the connection broke, when it did not simply end. */
  broke?: string;
  #wake: () => void = () => {};

  constructor(tunnel: Tunnel) {
    this.#tunnel = tunnel;
    void this.#pump();
  }

  async #pump(): Promise<void> {
    try {
      for await (const chunk of this.#tunnel.output) {
        this.#held = Buffer.concat([this.#held, chunk]);
        this.#wake();
      }
    } catch (error) {
      // What arrived before is kept: a program may answer and then reset the connection.
      this.broke = (error as Error).message;
    }
    this.#ended = true;
    this.#wake();
  }

  async write(bytes: Uint8Array | string): Promise<void> {
    await this.#tunnel.write(bytes);
  }

  /** Everything received once `enough` says so, the program hangs up, or the time is over. */
  async read(enough: (held: Buffer) => boolean, milliseconds: number): Promise<Buffer> {
    const until = Date.now() + milliseconds;
    while (!this.#ended && !enough(this.#held)) {
      const left = until - Date.now();
      if (left <= 0) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.#wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    return this.#held;
  }

  async close(): Promise<void> {
    await this.#tunnel.close().catch(() => {});
  }
}

/** The same connection as a Node stream, for node:tls. `seen` is given every byte the program sends. */
export function asStream(tunnel: Tunnel, seen: (bytes: Uint8Array) => void): Duplex {
  const stream = new Duplex({
    read() {},
    write(chunk: Uint8Array, _encoding, done) {
      tunnel.write(chunk).then(() => done(), done);
    },
    final(done) {
      tunnel.end().then(() => done(), done);
    },
    destroy(error, done) {
      tunnel.close().then(() => done(error), () => done(error));
    },
  });
  void (async () => {
    try {
      for await (const chunk of tunnel.output) {
        seen(chunk);
        if (!stream.push(Buffer.from(chunk)) && stream.destroyed) return;
      }
      stream.push(null);
    } catch (error) {
      stream.destroy(error as Error);
    }
  })();
  return stream;
}
