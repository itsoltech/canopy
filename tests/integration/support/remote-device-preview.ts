import { expect } from "bun:test";
import { AgentTool, type AgentPreviewEvent, type AgentPreviewTarget } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { SqlClient } from "effect/sql";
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

/** A rotation on another gateway can invalidate B's database registration while this authenticated socket stays open. */
export async function expectRotatedDeviceTargetRefused(gw: TestGateway, threadId: string, frame: AgentPreviewEvent) {
  const link = gw.core.link.connections.get(frame.deviceWorkerId);
  const epoch = link?.registrationEpoch;

  if (!link || epoch === undefined) throw new Error("The Preview target has no live registration");

  const update = (before: bigint, after: bigint) =>
    gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE worker_connections SET epoch=${after}::bigint
        WHERE worker_id=${link.workerId}::uuid AND epoch=${before}::bigint RETURNING worker_id`,
      ),
    );

  expect(await update(epoch, epoch + 1n)).toHaveLength(1);

  try {
    const error = await gw.api
      .sendAgentPreviewInput({ threadId, previewId: frame.previewId, inputs: [{ kind: "release" }] })
      .then(() => undefined, ConnectError.from);

    if (!error) throw new Error("The expired target registration still accepted Preview input");

    // A heartbeat can also encounter the new epoch and close the watch before this input arrives.
    expect([Code.FailedPrecondition, Code.NotFound]).toContain(error.code);
    expect(gw.core.link.connections.get(link.workerId)).toBe(link);
    expect(link.isOpen).toBe(true);
  } finally {
    await update(epoch + 1n, epoch);
  }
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
