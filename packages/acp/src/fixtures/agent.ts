import { createInterface } from "node:readline";
import type { WireObject } from "../types.ts";

const send = (value: WireObject) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...value }) + "\n");
let promptId: number | undefined;
let awaitingPermission = false;
let ignoreCancel = false;
let triedV2 = false;
const peer = process.argv[2];

const updates = (sessionId: string, update: WireObject) =>
  send({ method: "session/update", params: { sessionId, update } });

for await (const line of createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);

  if (m.method === "initialize") {
    if (m.params.protocolVersion === 2) {
      triedV2 = true;

      if (peer === "v1-invalid-params" || peer === "v1-version-error") {
        send({
          id: m.id,
          error:
            peer === "v1-invalid-params"
              ? { code: -32602, message: "Expected version 1" }
              : { code: -32022, message: "Unsupported version", data: { requested: 2, supported: [1] } },
        });
        continue;
      }

      if (peer === "auth-error" || peer === "incompatible") {
        send({
          id: m.id,
          error:
            peer === "auth-error"
              ? { code: -32000, message: "Login required" }
              : { code: -32022, message: "Unsupported version", data: { requested: 2, supported: [3] } },
        });
        continue;
      }

      if (peer !== "v1-echo" && peer !== "v1-downgrade" && peer !== "steering-ext")
        throw new Error("Unexpected v2 offer on v1-only adapter");
    } else if (peer?.startsWith("v1-") && (!triedV2 || m.params.info || m.params.capabilities))
      throw new Error("Expected a v2 offer before the v1 retry");

    if (m.params.clientInfo?.name !== "canopy") throw new Error("Missing v1 client information");

    // Deliberately fragment a UTF-8 frame across writes.
    const frame = Buffer.from(
      JSON.stringify({
        jsonrpc: "2.0",
        id: m.id,
        result: {
          protocolVersion: peer === "v1-echo" ? 2 : 1,
          agentInfo: { name: "fake-żółć", version: "1" },
          agentCapabilities: process.argv.includes("no-restore")
            ? {}
            : process.argv.includes("resume-only")
              ? { sessionCapabilities: { resume: {} } }
              : { loadSession: true },
          ...(peer === "steering-ext" && { _meta: { steering: { supported: true } } }),
        },
      }) + "\n",
    );

    process.stdout.write(frame.subarray(0, 99));
    process.stdout.write(frame.subarray(99));
  } else if (m.method === "session/new") send({ id: m.id, result: { sessionId: "fake-session" } });
  else if (m.method === "session/load" || m.method === "session/resume") {
    if (process.argv.includes("resume-only") && m.method !== "session/resume")
      send({ id: m.id, error: { code: -32601, message: "Method unavailable" } });
    else
      send({ id: m.id, result: { sessionId: process.argv.includes("wrong-id") ? "different" : m.params.sessionId } });
  } else if (m.method === "session/prompt") {
    const text = m.params.prompt[0].text;

    if (promptId !== undefined) {
      if (awaitingPermission) {
        send({ id: m.id, error: { code: -32603, message: "waiting for a permission or question answer" } });
        continue;
      }

      const previous = promptId;
      promptId = m.id;
      send({ id: previous, result: { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 2 } } });

      if (text === "steer-finish") {
        updates("fake-session", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "steered" } });
        send({ id: m.id, result: { stopReason: "end_turn", usage: { inputTokens: 20, outputTokens: 5 } } });
        promptId = undefined;
      }

      continue;
    }

    promptId = m.id;

    if (text === "ignore-cancel") {
      ignoreCancel = true;
      continue;
    }

    if (text === "crash") {
      process.stderr.write("Bearer sensitive-test-token\n");
      process.exit(7);
    }

    if (text === "hang") continue;

    if (text === "permission") {
      awaitingPermission = true;
      send({
        id: "permission",
        method: "session/request_permission",
        params: {
          sessionId: "fake-session",
          toolCall: { toolCallId: "cmd", title: "pwd", kind: "execute" },
          options: [
            { optionId: "yes", kind: "allow_once", name: "Allow" },
            { optionId: "no", kind: "reject_once", name: "Deny" },
          ],
        },
      });
      continue;
    }

    updates("fake-session", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Zażółć" } });
    send({ id: m.id, result: { stopReason: "end_turn" } });
    promptId = undefined;
  } else if (m.method === "_session/steering") {
    const text = m.params.prompt[0].text;

    if (text === "ext-idle") send({ id: m.id, result: { status: "promptRequired" } });
    else if (text === "ext-fail") send({ id: m.id, result: { status: "failed", reason: "busy" } });
    else if (text === "ext-complete-first") {
      // Turn completion reaches the client before the steering acceptance reply.
      updates("fake-session", { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
      send({ id: promptId, result: { stopReason: "end_turn" } });
      promptId = undefined;
      send({ id: m.id, result: { status: "injected" } });
    } else {
      send({ id: m.id, result: { status: "injected" } });
      updates("fake-session", { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
      send({ id: promptId, result: { stopReason: "end_turn" } });
      promptId = undefined;
    }
  } else if (m.id === "permission") {
    awaitingPermission = false;

    if (m.result.outcome.outcome === "cancelled") continue; // session/cancel, not a late callback, owns the prompt response
    updates("fake-session", {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: m.result.outcome.optionId },
    });
    send({ id: promptId, result: { stopReason: "end_turn" } });
    promptId = undefined;
  } else if (m.method === "session/cancel" && !ignoreCancel) {
    awaitingPermission = false;
    send({ id: promptId, result: { stopReason: "cancelled" } });
    promptId = undefined;
  } else if (m.method === "_fixture/hang") continue;
  else if (m.id) send({ id: m.id, result: {} });
}
