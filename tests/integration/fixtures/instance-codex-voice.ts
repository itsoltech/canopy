import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";
import { recordInput, recordProbe, releaseProbe } from "./instance-probe.ts";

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

let asking: { threadId: string; turnId: string } | undefined;

export function nextVoiceQuestion(send: (message: JsonObject) => void) {
  if (!asking) return;
  send({
    id: "voice-platform-question",
    method: "item/tool/call",
    params: {
      ...asking,
      callId: "platform-question",
      tool: "ask_user",
      arguments: {
        wait: true,
        questions: [
          {
            id: "size",
            kind: "single_choice",
            header: "Size",
            question: "Which size?",
            options: [{ label: "Small" }, { label: "Large" }],
          },
        ],
      },
    },
  });
  asking = undefined;
}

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

  if (method === "thread/realtime/appendText" || method === "thread/realtime/appendSpeech") {
    const text = Schema.decodeUnknownSync(Schema.String)(params["text"]);
    recordInput("codex", [{ type: "voice_context", text }]);

    if (process.env["PROFILE_PROBE"] === "voice-followups" && text.endsWith("VOICE_REJECT")) {
      send({ id, error: { code: -32000, message: "Rejected context" } });

      return;
    }

    if (process.env["PROFILE_PROBE"] === "voice-followups" && text.endsWith("Review the changelog")) {
      // The speaker delegates just as the first queued message reaches the voice session.
      const turn = { id: crypto.randomUUID(), items: [], error: null };
      notify("turn/started", { threadId, turn: { ...turn, status: "inProgress" } });
      void releaseProbe("HOLD:voice-append").then(() => send({ id, result: {} }));
      void releaseProbe("HOLD:voice-delegation").then(() =>
        notify("turn/completed", { threadId, turn: { ...turn, status: "completed" } }),
      );

      return;
    }

    send({ id, result: {} });

    if (method === "thread/realtime/appendSpeech" && text.includes("Which size?"))
      notify("thread/realtime/transcript/done", { threadId, role: "user", text: "Opcja dwa." });

    if (
      method === "thread/realtime/appendSpeech" &&
      process.env["PROFILE_PROBE"] === "voice-questions" &&
      text.includes("Which format?")
    ) {
      notify("thread/realtime/transcript/done", { threadId, role: "assistant", text: "JPEG" });
      notify("thread/realtime/transcript/done", { threadId, role: "user", text: "What were the options?" });
      notify("thread/realtime/transcript/done", { threadId, role: "user", text: "png." });
    }

    if (
      method === "thread/realtime/appendSpeech" &&
      process.env["PROFILE_PROBE"] === "voice-questions" &&
      text.includes("Which title?")
    )
      notify("thread/realtime/transcript/done", { threadId, role: "user", text: "Odpowiedź: Poranek" });

    return;
  }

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

  const delayedSpeech = process.env["PROFILE_PROBE"] === "voice-0.173";

  if (delayedSpeech) {
    notify("thread/realtime/transcript/done", { threadId, role: "user", text: "Hi" });
    notify("thread/realtime/transcript/done", { threadId, role: "assistant", text: "Hello" });
  } else notify("thread/realtime/transcript/done", { threadId, role: "user", text: "Check my tasks" });

  if (process.env["PROFILE_PROBE"] === "voice-followups") return;

  if (process.env["PROFILE_PROBE"] === "voice-naming") {
    void releaseProbe("HOLD:voice-detail").then(() =>
      notify("thread/realtime/transcript/done", { threadId, role: "user", text: "Add a task list" }),
    );

    return;
  }

  // Codex delegates to the backing thread without a client turn/start RPC.
  const turnId = crypto.randomUUID();
  const turn = { id: turnId, items: [], error: null };
  notify("turn/started", { threadId, turn: { ...turn, status: "inProgress" } });

  if (delayedSpeech) {
    const text = "<realtime_delegation>\n  <input>Check my tasks</input>\n</realtime_delegation>";
    notify("item/completed", {
      threadId,
      turnId,
      item: { id: crypto.randomUUID(), type: "userMessage", content: [{ type: "text", text, text_elements: [] }] },
    });
    notify("thread/realtime/transcript/done", { threadId, role: "user", text: "Check my tasks" });
    notify("thread/realtime/transcript/done", { threadId, role: "assistant", text: "Checking now" });
  }

  if (process.env["PROFILE_PROBE"] === "voice-questions") {
    asking = { threadId, turnId };
    send({
      id: "voice-question",
      method: "item/tool/requestUserInput",
      params: {
        threadId,
        turnId,
        itemId: "format",
        isBlocking: true,
        autoResolutionMs: null,
        questions: [
          {
            id: "format",
            header: "Format",
            question: "Which format?",
            isOther: true,
            isSecret: false,
            options: [
              { label: "PNG", description: "Lossless" },
              { label: "JPEG", description: "Compressed" },
            ],
          },
          { id: "title", header: "Title", question: "Which title?", isOther: true, isSecret: false, options: null },
        ],
      },
    });

    return;
  }

  notify("item/completed", {
    threadId,
    turnId,
    item: { id: crypto.randomUUID(), type: "agentMessage", text: "Delegated task result", phase: "final_answer" },
  });
  notify("turn/completed", { threadId, turn: { ...turn, status: "completed" } });
  notify("thread/realtime/transcript/done", { threadId, role: "assistant", text: "One task left" });

  if (process.env["BOT_TRACE"]) notify("thread/realtime/closed", { threadId, reason: null });
}
