import { parseJson } from "@canopy/domain/json";
import { createInterpreter, PluginTimeout } from "./interpreter.ts";
import {
  CallRate,
  fitsUtf8,
  INPUT_BYTES,
  isBoundedJson,
  RESULT_BYTES,
  isHandler,
  SOURCE_BYTES,
  type PluginCommand,
  type PluginReply,
} from "./protocol.ts";

declare const self: Worker & { close(): void };

const rate = new CallRate();
let started = false;
let interpreter: Awaited<ReturnType<typeof createInterpreter>> | undefined;

function reply(value: PluginReply) {
  self.postMessage(value);
}

function fail(reason: Extract<PluginReply, { kind: "failed" }>["reason"]) {
  reply({ kind: "failed", reason });
  self.close();
}

self.onmessageerror = () => fail("protocol");

self.onmessage = async ({ data: command }: MessageEvent<PluginCommand>) => {
  if (command.kind === "start") {
    if (started || !fitsUtf8(command.source, SOURCE_BYTES) || command.source.includes("\0")) {
      fail("protocol");

      return;
    }

    started = true;

    try {
      interpreter = await createInterpreter(command.source);
      reply({ kind: "ready" });
    } catch (cause) {
      fail(cause instanceof PluginTimeout ? "timeout" : "startup");
    }

    return;
  }

  const { id, handler, json } = command;

  if (!interpreter || !isHandler(handler) || !fitsUtf8(json, INPUT_BYTES) || !(json[0] === "{" || json[0] === "[")) {
    fail("protocol");

    return;
  }

  if (!rate.take()) {
    reply({ kind: "rejected", id, reason: "rate" });

    return;
  }

  if (!isBoundedJson(parseJson(json))) {
    fail("protocol");

    return;
  }

  try {
    const result = interpreter(handler, json);

    if (result === "M") reply({ kind: "rejected", id, reason: "missing" });
    else if (result && (!fitsUtf8(result, RESULT_BYTES) || !isBoundedJson(parseJson(result)))) fail("execution");
    else reply({ kind: "result", id, json: result });
  } catch (cause) {
    fail(cause instanceof PluginTimeout ? "timeout" : "execution");
  }
};
