import { fromJsonString } from "@bufbuild/protobuf";
import { type CodexVoiceEvent, CodexVoiceEventSchema, ui } from "@canopy/contracts";
import { readServerEvents } from "#lib/shared/server-events.ts";
import { encode } from "#lib/shared/wire.ts";

/** One POST owns the call. Reconnecting would start a second call without consent. */
export async function watchCodexVoice(
  request: ui.WatchCodexVoiceRequest,
  signal: AbortSignal,
  onmessage: (event: CodexVoiceEvent) => void,
) {
  const interrupted = "Voice mode disconnected. Check your connection and try again.";

  const response = await fetch("/api/voice", {
    method: "POST",
    headers: { accept: "text/event-stream", "content-type": "application/json" },
    body: JSON.stringify(encode(ui.WatchCodexVoiceRequestSchema, request)),
    signal,
  });

  if (!response.ok || !response.body) throw new Error(interrupted);

  await readServerEvents(response.body, signal, {
    maxEventBytes: 256 * 1024,
    interrupted,
    onmessage: (data) => onmessage(fromJsonString(CodexVoiceEventSchema, data, { ignoreUnknownFields: true })),
  });
}
