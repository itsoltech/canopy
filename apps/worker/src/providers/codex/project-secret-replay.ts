import { parseJson, type JsonObject, type JsonValue } from "@canopy/domain/json";
import { Effect, Schema } from "effect";
import type { Journal } from "../../journal/index.ts";
import { jsonObject, isString } from "../json.ts";
import { redactCodexJson } from "./project-secret-transport.ts";

// Only a digest of the *safe* output and the positions to omit. Neither the raw
// result nor a digest of a secret is a suitable persistent redaction pattern.
const Receipt = Schema.Struct({
  digest: Schema.String,
  cuts: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
});

type Receipt = typeof Receipt.Type;

const receipts = {
  provider: "codex",
  key: "projectSecretOutputs",
  scope: ["threadId", "sessionId"] as const,
  codec: Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Receipt]))),
};

const digest = (text: string) => Bun.CryptoHasher.hash("sha256", text, "hex");
const hidden = "[REDACTED]";

function receipt(raw: string, safe: string, patterns: readonly string[]): Receipt | undefined {
  const cuts: [number, number][] = [];

  if (raw !== safe) {
    // Match JSON-escaped values in the serialized output. Unusual encodings or
    // overlapping patterns are accepted only if they reproduce the exact safe result.
    let text = raw;

    for (const pattern of patterns) {
      const encoded = JSON.stringify(pattern).slice(1, -1);
      let offset = 0;
      let start: number;

      while ((start = text.indexOf(encoded, offset)) >= 0) {
        if (cuts.length >= 128) return undefined;
        cuts.push([start, encoded.length]);
        text = text.slice(0, start) + hidden + text.slice(start + encoded.length);
        offset = start + hidden.length;
      }
    }

    if (text !== safe) return undefined;
  }

  return { digest: digest(safe), cuts };
}

function replay(output: JsonValue, proof: Receipt | undefined): JsonValue {
  if (!proof) return hidden;
  let text = JSON.stringify(output);

  for (const [start, length] of proof.cuts) text = text.slice(0, start) + hidden + text.slice(start + length);

  if (digest(text) !== proof.digest) return hidden;

  return proof.cuts.length ? (parseJson(text) ?? hidden) : output;
}

const capacity = 1024;

/** Only trust fresh tool IDs observed on the current upstream stream. A retry or
 * compaction can include historical outputs absent from the first request. */
function observeCalls(issued: Set<string>) {
  const decoder = new TextDecoder();
  let pending = "";
  let oversized = false;

  function inspect(line: string) {
    if (!line.startsWith("data:") || !line.includes("response.output_item.")) return;
    const event = jsonObject(parseJson(line.slice(5)));

    if (event?.["type"] !== "response.output_item.added" && event?.["type"] !== "response.output_item.done") return;
    const item = jsonObject(event["item"]);

    if (item?.["type"] !== "function_call" && item?.["type"] !== "custom_tool_call") return;
    const id = item["call_id"];

    if (!isString(id) || !id) return;
    issued.add(digest(id));

    if (issued.size > capacity) issued.delete(issued.values().next().value!);
  }

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const lines = decoder.decode(chunk, { stream: true }).split("\n");

      for (let i = 0; i < lines.length; i++) {
        const part = lines[i]!;

        if (part.length + pending.length > 1024 * 1024) oversized = true;

        if (!oversized) pending += part;

        if (i === lines.length - 1) break;

        if (!oversized) inspect(pending);
        pending = "";
        oversized = false;
      }

      controller.enqueue(chunk);
    },
  });
}

export function projectSecretReplay(journal: Journal["Service"], threadId: string, nativeId: string, cold: boolean) {
  const scope = [threadId, nativeId] as const;
  const issued = new Set<string>();
  const stored = Effect.runSync(journal.providerState.get(receipts, scope).pipe(Effect.orElseSucceed(() => undefined)));
  const known = new Map<string, Receipt>(stored);
  let dirty = false;

  function check(item: JsonValue, patterns: readonly string[], redact: (text: string) => string) {
    const call = jsonObject(item);

    if (call?.["type"] !== "function_call_output" && call?.["type"] !== "custom_tool_call_output") return item;

    const id = call["call_id"];
    const output = call["output"];

    if (!isString(id) || !id || output === undefined) return cold ? { ...call, output: hidden } : item;
    const key = digest(id);
    const previous = known.get(key);

    if (cold && !issued.has(key)) return { ...call, output: replay(output, previous) };

    const safe = JSON.stringify(redactCodexJson(output, redact));

    if (previous?.digest === digest(safe)) return item;
    const proof = receipt(JSON.stringify(output), safe, patterns);

    if (proof) known.set(key, proof);
    else known.delete(key);

    if (known.size > capacity) known.delete(known.keys().next().value!);
    dirty = true;

    return item;
  }

  return {
    observe: cold ? () => observeCalls(issued) : undefined,
    filter(body: JsonObject, patterns: readonly string[], redact: (text: string) => string) {
      const input = body["input"];

      if (!Array.isArray(input)) return body;
      const checked = input.map((item: JsonValue) => check(item, patterns, redact));

      if (dirty) {
        Effect.runSync(journal.providerState.set(receipts, scope, [...known]).pipe(Effect.ignore));
        dirty = false;
      }

      return { ...body, input: checked };
    },
  };
}
