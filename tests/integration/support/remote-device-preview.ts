import { expect } from "bun:test";
import { AgentTool, type AgentPreviewEvent, type AgentPreviewTarget } from "@canopy/contracts";
import { eventually, type TestGateway } from "./gateway.ts";
import { simulator, type DeviceWorker } from "./remote-device-worker.ts";

export function devicePreview(gw: TestGateway, threadId: string, target?: AgentPreviewTarget) {
  const abort = new AbortController();

  const events = gw.api.watchAgentPreview(
    {
      threadId,
      scope: { tool: AgentTool.DEVICE, deviceId: target?.deviceId ?? "", platform: target?.platform ?? "" },
      deviceWorkerId: target?.deviceWorkerId ?? "",
      deviceLeaseId: target?.deviceLeaseId ?? "",
      remoteDevice: true,
      clientAck: true,
    },
    { signal: abort.signal, timeoutMs: 12_000 },
  );

  const stream = events[Symbol.asyncIterator]();

  return {
    async read(state: "ready" | "frame", matches?: (event: AgentPreviewEvent) => boolean): Promise<AgentPreviewEvent> {
      for (;;) {
        const { done, value } = await stream.next();

        if (done) throw new Error(`Device Preview ended before ${state}`);

        if (value.state === state && (!matches || matches(value))) return value;

        if (value.state === "error" || value.state === "closed")
          throw new Error(`Device Preview ${value.state}: ${value.detail}`);
      }
    },
    async close() {
      abort.abort();
      await stream.return?.();
    },
  };
}

export function expectBorrowedFrame(event: AgentPreviewEvent, worker: DeviceWorker, targetId: string) {
  expect(event.deviceLeaseId).not.toBe("");
  expect(event).toMatchObject({ deviceWorkerId: worker.workerId, targetId, mimeType: "image/jpeg" });
  expect(event.data.slice(0, 3)).toEqual(Uint8Array.of(0xff, 0xd8, 0xff));
  expect(event.targets).toEqual([
    expect.objectContaining({
      id: targetId,
      deviceId: simulator.id,
      platform: simulator.platform,
      active: true,
      deviceWorkerId: worker.workerId,
      deviceLeaseId: event.deviceLeaseId,
    }),
  ]);
}

/** An unbound, otherwise valid Start received on the same link must never attach to a borrowed device. */
export async function expectLegacyDeviceStartRefused(gw: TestGateway, worker: DeviceWorker, threadId: string) {
  const link = gw.core.link.connections.get(worker.workerId)!;
  const previewId = crypto.randomUUID();
  const replies: AgentPreviewEvent[] = [];
  link.previewWatches.set(previewId, (event) => {
    if (event) replies.push(event);
  });

  try {
    link.send({
      case: "agentPreview",
      value: {
        kind: {
          case: "start",
          value: {
            previewId,
            threadId,
            scope: { tool: AgentTool.DEVICE, session: threadId, platform: simulator.platform, deviceId: simulator.id },
          },
        },
      },
    });
    const response = await eventually(async () => replies[0], Boolean);
    expect(response).toMatchObject({ state: "error", detail: expect.stringMatching(/reservation changed/i) });
  } finally {
    link.previewWatches.delete(previewId);
    link.send({ case: "agentPreview", value: { kind: { case: "stop", value: { previewId } } } });
  }
}
