import { parseJson, type JsonValue } from "@canopy/domain/json";
import { PluginInputError, serializeInput } from "./input.ts";
import {
  CALL_WATCHDOG_MS,
  CallRate,
  failureMessage,
  fitsUtf8,
  isBoundedJson,
  isHandler,
  MAX_ACTIVE_RUNTIMES,
  MAX_PENDING_CALLS,
  RESULT_BYTES,
  SOURCE_BYTES,
  START_WATCHDOG_MS,
  type PluginCommand,
  type PluginReply,
} from "./protocol.ts";

type PendingCall = {
  command: Extract<PluginCommand, { kind: "call" }>;
  resolve: (value: JsonValue | undefined) => void;
  reject: (reason: Error) => void;
};

let activeRuntimes = 0;

export class PluginRuntime {
  readonly #worker: Worker;
  readonly #rate = new CallRate();
  readonly #queue: PendingCall[] = [];
  #active: PendingCall | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #nextId = 0;
  #ready = false;
  #failure: Error | undefined;

  constructor(source: string) {
    if (!fitsUtf8(source, SOURCE_BYTES) || source.includes("\0")) {
      throw new Error("Plugin source is invalid or exceeds the size limit.");
    }

    if (activeRuntimes >= MAX_ACTIVE_RUNTIMES) throw new Error("Too many plugin runtimes are open.");

    try {
      this.#worker = new Worker(new URL("./plugin.worker.ts", import.meta.url), {
        type: "module",
        name: "canopy-plugin",
      });
    } catch {
      throw new Error(failureMessage.startup);
    }

    activeRuntimes++;
    this.#worker.onmessage = ({ data }: MessageEvent<PluginReply>) => this.#receive(data);
    this.#worker.onmessageerror = () => this.#stop(new Error(failureMessage.protocol));
    this.#worker.onerror = (event) => {
      event.preventDefault();
      this.#stop(new Error(this.#ready ? failureMessage.execution : failureMessage.startup));
    };

    this.#timer = setTimeout(() => this.#stop(new Error(failureMessage.timeout)), START_WATCHDOG_MS);
    this.#send({ kind: "start", source });
  }

  // oxlint-disable-next-line anti-slop/no-object-parameters, anti-slop/no-unknown-returns -- The runtime boundary validates object input and its caller validates the result against the handler contract.
  async call(handler: string, input: object): Promise<unknown> {
    if (this.#failure) throw this.#failure;

    if (!isHandler(handler)) throw new Error("Plugin handler name is invalid.");

    if (this.#queue.length + Number(!!this.#active) >= MAX_PENDING_CALLS || !this.#rate.take()) {
      throw new Error("Plugin call rate exceeded.");
    }

    let json: string;

    try {
      json = serializeInput(input);
    } catch {
      throw new PluginInputError();
    }

    return await new Promise<JsonValue | undefined>((resolve, reject) => {
      this.#queue.push({ command: { kind: "call", id: ++this.#nextId, handler, json }, resolve, reject });
      this.#dispatch();
    });
  }

  close(): void {
    this.#stop(new Error("Plugin runtime is closed."));
  }

  #dispatch() {
    if (!this.#ready || this.#active || this.#failure) return;
    const pending = this.#queue.shift();

    if (!pending) return;
    this.#active = pending;
    this.#timer = setTimeout(() => this.#stop(new Error(failureMessage.timeout)), CALL_WATCHDOG_MS);
    this.#send(pending.command);
  }

  #send(command: PluginCommand) {
    try {
      this.#worker.postMessage(command);
    } catch {
      this.#stop(new Error(failureMessage.protocol));
    }
  }

  #receive(reply: PluginReply) {
    if (this.#failure) return;

    if (reply.kind === "failed") {
      this.#stop(new Error(failureMessage[reply.reason]));

      return;
    }

    if (reply.kind === "ready" && !this.#ready) {
      clearTimeout(this.#timer);
      this.#ready = true;
      this.#dispatch();

      return;
    }

    const active = this.#active;

    if (!active || reply.kind === "ready" || reply.id !== active.command.id) {
      this.#stop(new Error(failureMessage.protocol));

      return;
    }

    if (reply.kind === "result") {
      const { json } = reply;
      const result = json && fitsUtf8(json, RESULT_BYTES) ? parseJson(json) : undefined;

      if (json && !isBoundedJson(result)) {
        this.#stop(new Error(failureMessage.protocol));

        return;
      }

      active.resolve(result);
    } else {
      active.reject(
        new Error(reply.reason === "missing" ? "Plugin handler is unavailable." : "Plugin call rate exceeded."),
      );
    }

    clearTimeout(this.#timer);
    this.#active = undefined;
    this.#dispatch();
  }

  #stop(reason: Error) {
    if (this.#failure) return;
    this.#failure = reason;
    this.#worker.terminate();
    activeRuntimes--;
    clearTimeout(this.#timer);
    this.#active?.reject(reason);
    this.#active = undefined;

    for (const pending of this.#queue.splice(0)) pending.reject(reason);
  }
}
