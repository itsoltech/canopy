import { readServerEvents } from "#lib/shared/server-events.ts";
import { create, fromJsonString } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { confirmDevicePreview } from "@canopy/domain/agent-tool-settings";
import {
  ui,
  AgentPreviewEventSchema,
  RunAgentToolSchema,
  type AgentPreviewEvent,
  type AgentPreviewTarget,
  type RunAgentTool,
  type AgentTool,
  type AgentPreviewInput,
} from "@canopy/contracts";
import { HttpError, requestJson } from "#lib/shared/http.ts";
import { encode } from "#lib/shared/wire.ts";

/** 2 MiB of image data in protobuf JSON, plus its bounded metadata and SSE framing. */
const MAX_EVENT_BYTES = 3 * 1024 * 1024;

export type PreviewEventHandler = (event: AgentPreviewEvent) => void;

/**
 * The preview stream is a POST because the target scope is protobuf JSON rather than URL state. Decode each event here
 * so the panel only deals with decoded events and can abort the stream when it leaves the viewport.
 */
export async function watchAgentPreview(
  request: ui.WatchAgentPreviewRequest,
  onmessage: PreviewEventHandler,
  signal: AbortSignal,
): Promise<void> {
  const path = request.botId
    ? `bots/${encodeURIComponent(request.botId)}`
    : `threads/${encodeURIComponent(request.threadId)}`;

  const response = await fetch(`/api/${path}/preview/events`, {
    method: "POST",
    headers: { accept: "text/event-stream", "content-type": "application/json" },
    body: JSON.stringify(encode(ui.WatchAgentPreviewRequestSchema, request)),
    signal,
  });

  if (!response.ok) throw new HttpError(response.status, `Preview request failed (${response.status}).`);

  if (!response.body) throw new Error("The preview stream did not return a body.");

  const confirmed = confirmDevicePreview(request);
  let controlledPreview = "";
  let directPreview = "";
  let directFrame = 0n;
  await readServerEvents(response.body, signal, {
    maxEventBytes: MAX_EVENT_BYTES,
    interrupted: "The preview connection was interrupted.",
    onmessage(data) {
      const event = fromJsonString(AgentPreviewEventSchema, data, { ignoreUnknownFields: true });

      if (request.botId && event.state === "frame") {
        if (
          !event.previewId ||
          (directPreview && directPreview !== event.previewId) ||
          event.frameId <= directFrame ||
          event.mode !== "screenshots" ||
          event.targetId ||
          event.followingAgent ||
          event.agentObservation ||
          event.mimeType !== "image/png" ||
          !event.data.length ||
          !event.width ||
          !event.height
        )
          throw new ConnectError("Could not confirm the bot’s preview.", Code.FailedPrecondition);

        directPreview = event.previewId;
        directFrame = event.frameId;
      }

      // A legacy gateway can ignore an additive watch option. Never display or acknowledge
      // its frames as controlled, or deliver controlled frames to an ordinary reportable preview.
      const id = request.browserHandoffId;

      if (
        event.browserHandoffId !== id &&
        (event.browserHandoffId || event.state === "ready" || event.state === "frame" || event.browserReturned)
      )
        throw new ConnectError("Could not confirm browser control.", Code.Unimplemented);

      if (event.browserReturned && (!id || event.state !== "closed"))
        throw new ConnectError("Unexpected browser return.", Code.FailedPrecondition);

      if (event.state === "return-blocked" && (!id || event.browserHandoffId !== id || event.data.length))
        throw new ConnectError("Unexpected browser return status.", Code.FailedPrecondition);

      if (id && event.state !== "connecting") {
        if (!event.previewId || (controlledPreview && event.previewId !== controlledPreview) || event.agentObservation)
          throw new ConnectError("The controlled browser changed.", Code.FailedPrecondition);

        controlledPreview = event.previewId;
      }

      if (!confirmed(event))
        throw new ConnectError("The preview did not confirm the selected device.", Code.Unimplemented);

      // Older gateways can ignore followAgent and stream the owner's foreground window.
      if (
        request.followAgent &&
        event.state === "frame" &&
        (event.followingAgent === event.agentObservation || (event.followingAgent && !event.targetId))
      )
        throw new ConnectError("The preview did not confirm the agent’s source.", Code.Unimplemented);

      onmessage(event);
    },
  });
}

export async function sendAgentPreviewInput(
  threadId: string,
  previewId: string,
  inputs: readonly AgentPreviewInput[],
  signal?: AbortSignal,
): Promise<void> {
  if (!inputs.length || !previewId) return;

  const body = encode(
    ui.SendAgentPreviewInputRequestSchema,
    create(ui.SendAgentPreviewInputRequestSchema, { threadId, previewId, inputs: [...inputs] }),
  );

  await requestJson("POST", `/api/threads/${encodeURIComponent(threadId)}/preview/input`, body, 15_000, signal);
}

export async function acknowledgePreviewFrame(
  threadId: string,
  previewId: string,
  frameId: bigint,
  signal: AbortSignal,
): Promise<void> {
  const body = encode(
    ui.AckAgentPreviewRequestSchema,
    create(ui.AckAgentPreviewRequestSchema, { threadId, previewId, frameId }),
  );

  await requestJson("POST", `/api/threads/${encodeURIComponent(threadId)}/preview/ack`, body, 10_000, signal);
}

export function previewScope(tool: AgentTool, target?: AgentPreviewTarget): RunAgentTool {
  return create(RunAgentToolSchema, {
    tool,
    platform: target?.platform ?? "",
    app: target?.app ?? "",
    windowId: target?.windowId ?? "",
    deviceId: target?.deviceId ?? "",
  });
}

/** Compare the requested scope by value: refreshed labels and protobuf objects do not restart a live watch. */
export function previewScopeKey(
  threadId: string,
  workerId: string,
  tool: AgentTool,
  target?: AgentPreviewTarget,
  followAgent = false,
): string {
  return JSON.stringify([
    threadId,
    workerId,
    tool,
    followAgent,
    target?.platform ?? "",
    target?.app ?? "",
    target?.windowId ?? "",
    target?.deviceId ?? "",
    target?.deviceWorkerId ?? "",
    target?.deviceLeaseId ?? "",
  ]);
}
