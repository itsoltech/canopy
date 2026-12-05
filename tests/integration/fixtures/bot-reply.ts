import { releaseProbe } from "./instance-probe.ts";
import type { JsonObject } from "@canopy/domain";

/** Provider-side wire events, including CLI versions that omit the phase on completed messages. */
export async function codexBotReply(
  text: string,
  threadId: string,
  turnId: string,
  notify: (method: string, params: JsonObject) => void,
  respond: () => Promise<string>,
) {
  const input = text.split("\n\nCurrent input:\n").at(-1) ?? text;
  const legacy = input.includes("PROBE_UNPHASED");
  const phases = input.includes("PROBE_PHASES");

  const item = (id: string, value: string, phase?: string) => ({
    threadId,
    turnId,
    item: { id: `${id}-${turnId}`, type: "agentMessage", text: value, ...(phase && { phase }) },
  });

  if (legacy || phases) {
    notify("item/started", item("progress", "", legacy ? undefined : "commentary"));
    notify("item/agentMessage/delta", { threadId, turnId, itemId: `progress-${turnId}`, delta: "Sending now." });
    notify("item/completed", item("progress", "Sending now.", legacy ? undefined : "commentary"));
  }

  const answer = await respond();

  if (input.includes("PROBE_UNFINISHED")) {
    notify("item/agentMessage/delta", { threadId, turnId, itemId: `answer-${turnId}`, delta: "Unfinished" });
  } else if (!input.includes("FIXTURE_SILENT_AFTER_TOOL"))
    notify(
      "item/completed",
      item("answer", input.includes("PROBE_EMPTY") ? "" : answer, phases ? "final_answer" : undefined),
    );

  if (input.includes("PROBE_REPLAY_PAUSE")) await releaseProbe("HOLD:reply-replay");
}
