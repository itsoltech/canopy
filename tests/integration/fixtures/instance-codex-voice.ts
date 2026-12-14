import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";
import { recordInput, recordProbe } from "./instance-probe.ts";

const target = Schema.decodeUnknownSync(Schema.Struct({ threadId: Schema.String }));

const offer = Schema.decodeUnknownSync(
  Schema.Struct({
    transport: Schema.Struct({
      type: Schema.Literal("webrtc"),
      sdp: Schema.Literal("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=ice-ufrag:voice-offer\r\n"),
    }),
    outputModality: Schema.Literal("audio"),
    voice: Schema.optionalKey(Schema.String),
    includeStartupContext: Schema.Literal(false),
    flushTranscriptTailOnSessionEnd: Schema.Literal(true),
  }),
);

let timeoutPending = process.env["PROFILE_PROBE"] === "voice-timeout";

export function instanceCodexVoice(
  id: number,
  method: string,
  params: JsonObject,
  send: (message: JsonObject) => void,
  notify: (method: string, params: JsonObject) => void,
) {
  const { threadId } = target(params);
  recordProbe("codex", method, threadId);

  if (method === "thread/realtime/stop") {
    send({ id, result: {} });
    notify("thread/realtime/transcript/done", { threadId, role: "user", text: "Thank you" });
    notify("thread/realtime/closed", { threadId, reason: null });

    return;
  }

  if (params["flushTranscriptTailOnSessionEnd"] === false) {
    const prompt = Schema.decodeUnknownSync(Schema.String)(params["prompt"]);
    recordInput("codex", [{ type: "voice", text: prompt }]);
    // Keep negotiation open until Discord membership changes.
    send({ id, result: {} });

    return;
  }

  const { voice } = offer(params);

  if (voice) recordProbe("codex", `voice/${voice}`, threadId);
  send({ id, result: {} });
  notify("thread/realtime/sdp", { threadId: crypto.randomUUID(), sdp: "other session" });
  notify("thread/realtime/sdp", {
    threadId,
    sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=ice-ufrag:voice-answer\r\n",
  });

  if (timeoutPending) {
    timeoutPending = false;
    notify("thread/realtime/error", {
      threadId,
      message: "unexpected status 504 Gateway Timeout: realtime websocket handshake failed (private details)",
    });
    notify("thread/realtime/closed", { threadId, reason: "error" });

    return;
  }

  notify("thread/realtime/transcript/done", { threadId, role: "user", text: "Check my tasks" });

  // Codex delegates to the backing thread without a client turn/start RPC.
  const turnId = crypto.randomUUID();
  const turn = { id: turnId, items: [], error: null };
  notify("turn/started", { threadId, turn: { ...turn, status: "inProgress" } });
  notify("item/completed", {
    threadId,
    turnId,
    item: { id: crypto.randomUUID(), type: "agentMessage", text: "Delegated task result", phase: "final_answer" },
  });
  notify("turn/completed", { threadId, turn: { ...turn, status: "completed" } });
  notify("thread/realtime/transcript/done", { threadId, role: "assistant", text: "One task left" });

  if (process.env["BOT_TRACE"]) notify("thread/realtime/closed", { threadId, reason: null });
}
