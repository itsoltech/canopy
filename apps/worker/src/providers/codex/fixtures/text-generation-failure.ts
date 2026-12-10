import { createInterface } from "node:readline";
import type { JsonObject } from "@canopy/domain";
import { decodeJsonObject } from "../../json.ts";

const send = (message: JsonObject) => process.stdout.write(`${JSON.stringify(message)}\n`);
const mode = process.argv[2];
const threadId = "fixture-thread";
const turnId = "fixture-turn";

for await (const line of createInterface({ input: process.stdin })) {
  const request = decodeJsonObject(JSON.parse(line));
  const id = request["id"];

  if (id === undefined) continue;

  if (request["method"] === "initialize") {
    if (mode === "initialize") send({ id, error: { code: -32603, message: "fixture-private-rpc-error" } });
    else send({ id, result: { userAgent: "fixture" } });
  } else if (request["method"] === "thread/start") {
    send({ id, result: { thread: { id: threadId } } });
  } else if (request["method"] === "turn/start") {
    send({ id, result: { turn: { id: turnId } } });
    send({
      method: "item/agentMessage/delta",
      params: { threadId, turnId, itemId: "fixture-item", delta: "fixture-private-partial-reply" },
    });

    if (mode === "cancelled") {
      send({
        method: "rawResponse/completed",
        params: {
          threadId,
          turnId,
          responseId: "fixture-response",
          usage: {
            inputTokens: 1,
            outputTokens: 1,
            cachedInputTokens: 0,
            cacheWriteInputTokens: 0,
            reasoningOutputTokens: 0,
            totalTokens: 2,
          },
          usageMetadata: null,
        },
      });

      continue;
    }

    if (mode === "notification") {
      send({ method: "item/completed", params: { threadId, turnId, item: null } });

      continue;
    }

    if (mode === "cleanup")
      send({
        method: "item/completed",
        params: { threadId, turnId, item: { type: "agentMessage", id: "fixture-item", text: "Fixture reply" } },
      });

    process.stderr.write("fixture-private-stderr\n");
    send({
      method: "turn/completed",
      params: {
        threadId,
        turn: {
          id: turnId,
          status: mode === "turn" ? "failed" : "completed",
          error: mode === "turn" ? { message: "fixture-private-turn-error" } : null,
        },
      },
    });
  }
}
