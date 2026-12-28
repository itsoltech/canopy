import type { ChildProcess } from "node:child_process";
import { Duplex, Readable, Writable } from "node:stream";
import type { JsonValue } from "@canopy/domain";
import { Option, Schema } from "effect";

const decodeReply = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.Int,
      result: Schema.optionalKey(Schema.Json),
      error: Schema.optionalKey(Schema.Struct({ message: Schema.String })),
    }),
  ),
);

const target = Schema.Struct({ targetId: Schema.String });
const attached = Schema.Struct({ sessionId: Schema.String });

const evaluated = Schema.Struct({
  result: Schema.Struct({ value: Schema.optionalKey(Schema.Json) }),
  exceptionDetails: Schema.optionalKey(Schema.Struct({ text: Schema.String })),
});

interface Pending {
  resolve(value: JsonValue | undefined): void;
  reject(cause: Error): void;
}

/** DevTools over inherited pipes. A debugging port would let other local processes read the page. */
export class BrowserPipe {
  readonly #input: Writable;
  readonly #pending = new Map<number, Pending>();
  #sequence = 0;
  #parts: Buffer[] = [];
  #session: string | undefined;
  #closed: Error | undefined;

  constructor(child: ChildProcess) {
    const [, , , input, output] = child.stdio;

    if (!(input instanceof Writable || input instanceof Duplex) || !(output instanceof Readable))
      throw new Error("The browser did not open its control pipes.");
    this.#input = input;
    output.on("data", (chunk: Buffer) => this.#read(chunk));
    const close = () => this.#close();
    output.once("close", close);
    output.once("error", close);
    input.on("error", close);
    child.once("exit", close);
    child.once("error", close);
  }

  /** Opens the page after installing a script that runs before any page code. */
  async open(url: string, script: string): Promise<void> {
    const { targetId } = Schema.decodeUnknownSync(target)(
      await this.#send("Target.createTarget", { url: "about:blank" }),
    );

    const { sessionId } = Schema.decodeUnknownSync(attached)(
      await this.#send("Target.attachToTarget", { targetId, flatten: true }),
    );

    this.#session = sessionId;
    await this.#send("Page.enable", {});
    await this.#send("Page.addScriptToEvaluateOnNewDocument", { source: script });
    await this.#send("Page.navigate", { url });
  }

  async evaluate<S extends Schema.Top & { readonly DecodingServices: never }>(
    schema: S,
    expression: string,
  ): Promise<S["Type"]> {
    const reply = Schema.decodeUnknownSync(evaluated)(
      await this.#send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
    );

    if (reply.exceptionDetails) throw new Error("The composition could not be read in the browser.");

    return Schema.decodeUnknownSync(schema)(reply.result.value);
  }

  #send(method: string, params: Readonly<Record<string, string | boolean>>): Promise<JsonValue | undefined> {
    if (this.#closed) return Promise.reject(this.#closed);
    const id = ++this.#sequence;

    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#input.write(
        `${JSON.stringify({ id, method, params, ...(this.#session && { sessionId: this.#session }) })}\0`,
      );
    });
  }

  #read(chunk: Buffer) {
    let start = 0;
    let end = chunk.indexOf(0);

    while (end >= 0) {
      this.#parts.push(chunk.subarray(start, end));
      const reply = Option.getOrUndefined(decodeReply(Buffer.concat(this.#parts).toString()));
      this.#parts = [];
      start = end + 1;
      end = chunk.indexOf(0, start);

      if (reply) this.#settle(reply.id, reply.result, reply.error?.message);
    }

    if (start < chunk.length) this.#parts.push(chunk.subarray(start));
  }

  #settle(id: number, result: JsonValue | undefined, error: string | undefined) {
    const pending = this.#pending.get(id);
    this.#pending.delete(id);

    if (error === undefined) pending?.resolve(result);
    else pending?.reject(new Error(error));
  }

  #close() {
    this.#closed ??= new Error("The browser closed before the layers were read.");

    for (const { reject } of this.#pending.values()) reject(this.#closed);
    this.#pending.clear();
  }
}
