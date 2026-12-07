import type { Content, SteerMode, SteerResult } from "./types.ts";
import { V1Prompt, type ExchangeFn } from "./v1-prompt.ts";
import { V2Prompt } from "./v2-prompt.ts";

export interface SteerDispatch {
  readonly mode: SteerMode | undefined;
  readonly stream: V1Prompt | V2Prompt | undefined;
  readonly sessionId: string;
  readonly prompt: Content[];
  readonly steerId: string;
  readonly requestTimeoutMs: number;
  readonly promptTimeoutMs: number | null;
  readonly exchange: ExchangeFn;
  readonly checkV2: () => void;
}

export async function steerActiveStream(input: SteerDispatch): Promise<SteerResult> {
  const { mode, stream, sessionId, prompt, steerId, exchange } = input;

  if (!mode) return { outcome: "rejected", reason: "the ACP agent does not support mid-turn steering" };

  if (!stream || stream.done)
    return { outcome: "not_running", reason: "the turn ended before the message could join it" };

  if (mode === "v2") {
    if (!(stream instanceof V2Prompt))
      return { outcome: "not_running", reason: "the turn ended before the message could join it" };
    input.checkV2();

    return stream.steer(exchange, { sessionId, prompt }, steerId, input.promptTimeoutMs);
  }

  if (!(stream instanceof V1Prompt))
    return { outcome: "not_running", reason: "the turn ended before the message could join it" };

  if (mode === "extension") {
    return stream.steerExtension(
      exchange,
      { sessionId, prompt, _meta: { steering: { idleBehavior: "promptRequired" } } },
      steerId,
      input.requestTimeoutMs,
    );
  }

  return stream.handover(exchange, { sessionId, prompt }, steerId, input.promptTimeoutMs);
}
