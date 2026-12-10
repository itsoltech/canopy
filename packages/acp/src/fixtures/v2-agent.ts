import { createInterface } from "node:readline";
import { isAbsolute } from "node:path";
import { deepStrictEqual, strictEqual } from "node:assert";
import type { WireObject } from "../types.ts";

// Separate peer with the v2 wire vocabulary. Unrecognized methods fail (in particular session/load and set_model).
const frame = (message: WireObject) => JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n";
const send = (message: WireObject) => process.stdout.write(frame(message));

const update = (sessionId: string, data: WireObject) =>
  send({ method: "session/update", params: { sessionId, update: data } });

const text = (value: string) => ({ type: "text", text: value });

const state = (sessionId: string, value: string, extra?: WireObject) =>
  update(sessionId, { sessionUpdate: "state_update", state: value, ...extra });

const options = [
  { kind: "allow_once", optionId: "yes:once", name: "Allow for this operation" },
  { kind: "reject_once", optionId: "reject:once", name: "Decline for this operation" },
];

const session = "created";
const uid = "submitted-message";
let model = "small";
let modelConfigId = "agent-model-id";
let initialized = false;
let held: number | undefined;
let cancelPermission = false;
let permissionReplies = 0;

const config = () => ({
  configOptions: [
    {
      type: "select",
      configId: modelConfigId,
      category: "model",
      name: "Model",
      currentValue: model,
      options: [
        {
          groupId: "configured",
          name: "Configured",
          options: [
            { value: "small", name: "Small" },
            { value: "large", name: "Large" },
          ],
        },
      ],
    },
  ],
});

for await (const line of createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  const p = m.params;

  if (m.method === "initialize") {
    strictEqual(initialized, false);
    strictEqual(p.protocolVersion, 2);
    strictEqual(p.info.name, "canopy");
    deepStrictEqual(p.capabilities, {});
    initialized = true;
    send({
      id: m.id,
      result: {
        protocolVersion: 2,
        info: { name: "test-preview", version: "2" },
        capabilities: { session: { prompt: { image: {}, embeddedContext: null }, mcp: { http: {}, stdio: {} } } },
        authMethods: [{ type: "agent", methodId: "device", name: "From the agent" }],
      },
    });
    continue;
  }

  strictEqual(initialized, true);

  switch (m.method) {
    case "auth/login":
      deepStrictEqual(p, { methodId: "device" });
      send({ id: m.id, result: {} });
      break;
    case "session/new":
      strictEqual(isAbsolute(p.cwd), true);

      for (const server of p.mcpServers ?? []) {
        if (server.type === "stdio") strictEqual(isAbsolute(server.command), true);
        else strictEqual(server.type, "http");
      }

      {
        const result = frame({ id: m.id, result: { sessionId: session, ...config() } });

        if (!process.argv.includes("static-config")) modelConfigId = "updated-model-id";

        const updated = frame({
          method: "session/update",
          params: { sessionId: session, update: { sessionUpdate: "config_option_update", ...config() } },
        });

        process.stdout.write(result + updated);
      }

      break;
    case "_fixture/sync":
      send({ id: m.id, result: {} });
      break;
    case "session/set_config_option":
      deepStrictEqual(p, { sessionId: session, configId: modelConfigId, type: "id", value: "large" });
      model = p.value;
      send({ id: m.id, result: config() });
      break;
    case "session/resume":
      strictEqual(isAbsolute(p.cwd), true);

      if (p.sessionId === "with-replay") {
        deepStrictEqual(p.replayFrom, { type: "start" });
        update(p.sessionId, { sessionUpdate: "agent_message", messageId: "old", content: [text("Earlier answer")] });
        update(p.sessionId, { sessionUpdate: "replay_complete" });
      } else {
        strictEqual(p.sessionId, "without-replay");
        strictEqual(p.replayFrom, undefined);
      }

      state(p.sessionId, "idle", { stopReason: "end_turn" });
      send({ id: m.id, result: config() });
      break;
    case "session/prompt": {
      strictEqual(p.sessionId, session);
      const promptText = p.prompt[0].text;

      if (promptText === "before-accept") {
        held = m.id;
        break;
      }

      if (promptText === "steer-mid") {
        send({ id: m.id, result: { messageId: "steer-msg-1" } });
        update(session, { sessionUpdate: "agent_message_chunk", messageId: "s1", content: text("Steered v2") });
        state(session, "idle", { stopReason: "end_turn" });
        break;
      }

      if (promptText === "steer-after-idle") {
        state(session, "idle", { stopReason: "end_turn" });
        send({ id: m.id, result: { messageId: "held-msg" } });
        state(session, "running");
        update(session, { sessionUpdate: "agent_message_chunk", messageId: "s2", content: text("After idle steer") });
        state(session, "idle", { stopReason: "end_turn" });
        break;
      }

      if (promptText === "steer-cancel") {
        send({ id: m.id, error: { code: -32800, message: "Cancelled before insertion" } });
        state(session, "idle", { stopReason: "end_turn" });
        break;
      }

      if (promptText === "missing-ack") {
        state(session, "running");
        update(session, { sessionUpdate: "agent_message_chunk", messageId: "unacked", content: text("Done") });
        state(session, "idle", { stopReason: "end_turn" });
        break;
      }

      if (promptText !== "late-ack" && promptText !== "early-preview") send({ id: m.id, result: { messageId: uid } });
      // An initial or repeated snapshot can race a new foreground turn. It cannot complete this submission.
      state(session, "idle", { stopReason: "cancelled" });
      state(session, "running");

      if (promptText === "hang-after-ack" || promptText.endsWith("\n\nhang-after-ack")) {
        update(session, { sessionUpdate: "agent_message_chunk", messageId: "acknowledged", content: text("Accepted") });
        break;
      }

      if (promptText === "error") {
        state(session, "idle", {
          stopReason: "error",
          error: { code: -32000, message: "Login failed: Bearer test-secret" },
        });
        break;
      }

      if (promptText === "ambiguous-choice") {
        send({
          id: "ambiguous",
          method: "session/request_permission",
          params: {
            sessionId: session,
            title: "Read notes?",
            options: [
              { optionId: "same", kind: "allow_once", name: "Allow" },
              { optionId: "same", kind: "reject_once", name: "Deny" },
            ],
          },
        });
        break;
      }

      if (promptText === "permission" || promptText === "cancel-permission") {
        cancelPermission = promptText === "cancel-permission";
        update(session, {
          sessionUpdate: "tool_call_update",
          toolCallId: "call",
          kind: "edit",
          title: "Edit notes",
          rawInput: { file: "notes" },
        });
        send({
          id: "tool-permission",
          method: "session/request_permission",
          params: {
            sessionId: session,
            title: "Write notes?",
            options,
            subject: { type: "tool_call", toolCall: { toolCallId: "call" } },
          },
        });
        state(session, "requires_action");
        break;
      }

      if (promptText === "selective-cancel") {
        for (const id of [10, 11])
          send({
            id,
            method: "session/request_permission",
            params: {
              sessionId: session,
              title: `Run command ${id}?`,
              subject: { type: "command", command: "pwd", cwd: p.prompt[1].text, toolCallId: `c${id}` },
              options,
            },
          });
        send({ method: "$/cancel_request", params: { requestId: 10 } });
        break;
      }

      if (promptText === "v1-callback") {
        send({ id: "read", method: "fs/read_text_file", params: { sessionId: session, path: "ignored" } });
        break;
      }

      if (promptText === "early-preview") {
        send({ id: m.id, result: {} });
        state(session, "idle", { stopReason: "end_turn" });
        break;
      }

      update(session, { sessionUpdate: "agent_message", messageId: "a", content: [text("First draft")] });
      update(session, { sessionUpdate: "agent_message", messageId: "a", content: null });
      update(session, { sessionUpdate: "agent_message_chunk", messageId: "a", content: text("Final answer") });
      update(session, { sessionUpdate: "tool_call_update", toolCallId: "file", title: "Report", kind: "edit" });
      update(session, {
        sessionUpdate: "tool_call_content_chunk",
        toolCallId: "file",
        content: {
          type: "diff",
          changes: [{ operation: "modify", path: "/work/report" }],
        },
      });
      update(session, { sessionUpdate: "tool_call_update", toolCallId: "file", status: "completed" });
      const stopReason = promptText === "late-ack" ? "max_tokens" : "end_turn";
      state("other-session", "idle", { stopReason: "error", error: { code: -32603, message: "Unrelated" } });
      state(session, "idle", { stopReason, usage: { outputTokens: 7 } });

      if (promptText === "late-ack") {
        update(session, {
          sessionUpdate: "agent_message_chunk",
          messageId: "background-message",
          content: text("After idle"),
        });
        send({ id: m.id, result: { messageId: uid } });
      }

      break;
    }

    case "session/cancel":
      strictEqual(m.id, undefined);
      strictEqual(p.sessionId, session);

      if (held !== undefined) {
        send({ id: held, error: { code: -32800, message: "Request cancelled" } });
        held = undefined;
      } else send({ method: "$/cancel_request", params: { requestId: "tool-permission" } });
      break;
    case undefined:
      if (m.id === "ambiguous") {
        strictEqual(m.error.code, -32602);
      } else if (m.id === "read") {
        strictEqual(m.error.code, -32601);
      } else if (m.id === 10) {
        deepStrictEqual(m.result, { outcome: { outcome: "cancelled" } });

        if (++permissionReplies < 2) break;
      } else if (m.id === 11) {
        deepStrictEqual(m.result, { outcome: { outcome: "selected", optionId: "reject:once" } });

        if (++permissionReplies < 2) break;
      } else {
        strictEqual(m.id, "tool-permission");

        if (cancelPermission) deepStrictEqual(m.result, { outcome: { outcome: "cancelled" } });
        else deepStrictEqual(m.result, { outcome: { outcome: "selected", optionId: "reject:once" } });
      }

      state(session, "idle", { stopReason: cancelPermission ? "cancelled" : "end_turn" });
      break;
    default:
      send({ id: m.id, error: { code: -32601, message: "Unknown v2 method" } });
  }
}
