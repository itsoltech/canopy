import type { CodexVoice } from "@canopy/domain/codex-voices";
import { isString, objectOf, parseObject, str } from "#lib/shared/json.ts";

/** Codex 0.174+ sets its own V1 voice on the sideband. Request only the output voice on this call. */
export function selectRealtimeVoice(
  channel: RTCDataChannel,
  voice: CodexVoice,
  signal: AbortSignal,
  ready: () => void,
  fail: () => void,
) {
  const eventId = crypto.randomUUID();
  let confirmed = false;
  const deadline = setTimeout(fail, 15_000);
  signal.addEventListener("abort", () => clearTimeout(deadline), { once: true });

  channel.addEventListener(
    "open",
    () => {
      try {
        channel.send(
          JSON.stringify({
            event_id: eventId,
            type: "session.update",
            session: { type: "quicksilver", audio: { output: { voice } } },
          }),
        );
      } catch {
        fail();
      }
    },
    { signal, once: true },
  );

  channel.addEventListener(
    "message",
    ({ data }: MessageEvent<string | ArrayBuffer | Blob>) => {
      if (!isString(data)) return;
      const event = parseObject(data);

      if (!confirmed && event["type"] === "error" && objectOf(event["error"])["event_id"] === eventId) return fail();

      if (event["type"] !== "session.updated") return;
      // Initial sideband updates can precede our own acknowledgement.
      const audio = objectOf(objectOf(event["session"])["audio"]);
      const current = str(objectOf(audio["output"])["voice"]);

      if (confirmed) {
        if (current && current !== voice) fail();
      } else if (current === voice) {
        confirmed = true;
        clearTimeout(deadline);
        ready();
      }
    },
    { signal },
  );
}
