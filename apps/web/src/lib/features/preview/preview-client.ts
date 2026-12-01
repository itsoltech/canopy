import { requireMigrationReview } from "#lib/shared/server-sqlite-migration.ts";
import { create, fromJsonString } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { readThreadWatchFailure } from "@canopy/domain/thread-watch-recovery";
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
 * The preview stream is a POST because the target scope is protobuf JSON rather than URL state. Keep the parser here
 * so the panel only deals with decoded events and can abort the stream when it leaves the viewport.
 */
export async function watchAgentPreview(
  request: ui.WatchAgentPreviewRequest,
  onmessage: PreviewEventHandler,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch(`/api/threads/${encodeURIComponent(request.threadId)}/preview/events`, {
    method: "POST",
    headers: { accept: "text/event-stream", "content-type": "application/json" },
    body: JSON.stringify(encode(ui.WatchAgentPreviewRequestSchema, request)),
    signal,
  });

  if (!response.ok) throw new HttpError(response.status, `Preview request failed (${response.status}).`);

  if (!response.body) throw new Error("The preview stream did not return a body.");

  const confirmed = confirmDevicePreview(request);
  await readEvents(
    response.body,
    (event) => {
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
    signal,
  );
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
  event: AgentPreviewEvent,
  signal: AbortSignal,
): Promise<void> {
  const body = encode(
    ui.AckAgentPreviewRequestSchema,
    create(ui.AckAgentPreviewRequestSchema, { threadId, previewId: event.previewId, frameId: event.frameId }),
  );

  await requestJson("POST", `/api/threads/${encodeURIComponent(threadId)}/preview/ack`, body, 10_000, signal);
}

async function readEvents(
  body: ReadableStream<Uint8Array>,
  onmessage: PreviewEventHandler,
  signal: AbortSignal,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const lines: string[] = [];
  const fragments: string[] = [];
  let size = 0;

  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();

      // EOF without an empty line is an interrupted event, even if its JSON happens to be complete.
      if (done) return;

      // Inspect each byte just once. Re-scanning accumulated base64 text per network packet
      // stalls large frames, and limiting a whole read rejects valid events delivered together.
      for (let offset = 0; offset < value.length;) {
        const newline = value.indexOf(10, offset);
        const end = newline < 0 ? value.length : newline;
        size += end - offset + Number(newline >= 0);

        if (size > MAX_EVENT_BYTES) throw new Error("The preview frame exceeded the stream limit.");

        fragments.push(decoder.decode(value.subarray(offset, end), { stream: newline < 0 }));

        if (newline < 0) break;
        offset = newline + 1;
        const line = fragments.join("").replace(/\r$/, "");
        fragments.length = 0;

        if (line) lines.push(line);
        else {
          handleBlock(lines, onmessage);
          lines.length = 0;
          size = 0;
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function handleBlock(lines: readonly string[], onmessage: PreviewEventHandler): void {
  const kind = lines
    .find((line) => line.startsWith("event:"))
    ?.slice(6)
    .trim();

  if (kind === "server-sqlite-migration") {
    requireMigrationReview();
    throw new ConnectError("Review the server database migration, then retry.", Code.FailedPrecondition);
  }

  if (kind === "away") throw new ConnectError("The preview connection was interrupted.", Code.Unavailable);

  if (kind === "heartbeat" || kind === "ready") return;

  const data = lines.flatMap((line) => (line.startsWith("data:") ? [line.slice(5).trimStart()] : [])).join("\n");

  if (kind === "failure")
    throw new ConnectError("The preview connection was interrupted.", readThreadWatchFailure(data).code);

  if (!data || data === "{}") return;

  onmessage(fromJsonString(AgentPreviewEventSchema, data, { ignoreUnknownFields: true }));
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
