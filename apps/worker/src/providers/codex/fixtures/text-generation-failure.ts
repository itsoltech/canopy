import { renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import type { JsonObject } from "@canopy/domain";
import { decodeJsonObject, jsonObject, jsonString } from "../../json.ts";

const send = (message: JsonObject) => process.stdout.write(`${JSON.stringify(message)}\n`);
const mode = process.argv[2];
const threadId = "fixture-thread";
const turnId = "fixture-turn";
let scratch = "";

for await (const line of createInterface({ input: process.stdin })) {
  const request = decodeJsonObject(JSON.parse(line));
  const id = request["id"];

  if (request["method"] === "initialize") {
    if (mode === "initialize") send({ id, error: { code: -32603, message: "fixture-private-rpc-error" } });
    else send({ id, result: { userAgent: "fixture" } });
  } else if (request["method"] === "thread/start") {
    scratch = jsonString(jsonObject(request["params"])?.["cwd"])!;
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

    // Replace the parent with a file so recursive removal fails even when the test user is root.
    const parent = dirname(scratch);
    renameSync(parent, `${parent}-moved`);
    writeFileSync(parent, "fixture-private-file-content");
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
