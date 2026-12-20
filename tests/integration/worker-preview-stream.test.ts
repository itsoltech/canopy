import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import type { AddressInfo } from "node:net";
import { createServer, type Http2Session } from "node:http2";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { createWorkerLink } from "@canopy/gateway/worker-link";
import { AgentPreviewEventSchema, AgentTool, WorkerLinkService, type AgentPreviewEvent } from "@canopy/contracts";
import { AGENT_PREVIEW_STREAM_CAPABILITY } from "@canopy/domain/release/protocol";
import { AsyncChannel, createGrpcClientTransport } from "@canopy/transport";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { HostPreviews } from "../../apps/worker/src/runtime/host-previews.ts";
import { previewFixture } from "../../apps/worker/src/agent-preview/fixtures.test-support.ts";
import { CREDENTIALS, connectWorker, startGateway, take } from "./helpers.ts";

const hello = { workerId: "worker-1", capabilities: ["agent_preview_v1", AGENT_PREVIEW_STREAM_CAPABILITY] };

test("a desktop frame crosses a paused WorkerLink and an unacknowledged viewer leaves the link live", async () => {
  const fixture = await previewFixture();
  const host = new HostPreviews(fixture.tools, () => false);
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const heartbeat = Promise.withResolvers<void>();

  const gateway = await startGateway({
    link: {
      async onBlobChunk() {
        entered.resolve();
        await resume.promise;
      },
      onMessage(_connection, message) {
        if (message.payload.case === "heartbeat") heartbeat.resolve();

        return false;
      },
    },
  });

  const link = await connectWorker(gateway.server.url, { hello });
  host.attach(link);

  try {
    const connection = await gateway.nextConnection();
    const frame = Promise.withResolvers<AgentPreviewEvent>();
    const closed = Promise.withResolvers<void>();
    connection.previewWatches.set("viewer", (event) => {
      if (event?.state === "frame") frame.resolve(event);

      if (event?.state === "closed") closed.resolve();
    });
    link.send({ case: "blobChunk", value: { data: new Uint8Array(64) } });
    await entered.promise;
    connection.send({
      case: "agentPreview",
      value: {
        kind: {
          case: "start",
          value: {
            previewId: "viewer",
            threadId: "thread",
            scope: { tool: AgentTool.DESKTOP },
            maxFps: 60,
          },
        },
      },
    });
    const command = (await take(link.messages, 1))[0]?.payload;

    if (command?.case !== "agentPreview") throw new Error("Missing start");
    host.accept(command.value, link);
    expect((await frame.promise).data.byteLength).toBeGreaterThan(0);
    resume.resolve();
    link.send({ case: "heartbeat", value: {} });
    await heartbeat.promise;
    await host.stopThread("thread");
    await closed.promise;
    connection.previewWatches.delete("viewer");
  } finally {
    resume.resolve();
    await host.close();
    link.close();
    await link.closed;
    await gateway.link.shutdown();
    await gateway.server.close(0);
  }
}, 15_000);

test("only the original authenticated worker session can attach once, with no cross-watch or inline fallback", async () => {
  const delivered = Promise.withResolvers<void>();

  const gateway = await startGateway({
    link: {
      onMessage(_connection, message) {
        if (message.payload.case === "heartbeat") delivered.resolve();

        return false;
      },
    },
  });

  const baseUrl = gateway.server.url;
  const old = await connectWorker(baseUrl, { hello });
  await gateway.nextConnection();
  const link = await connectWorker(baseUrl, { hello });
  const client = createClient(WorkerLinkService, createGrpcClientTransport({ baseUrl }));
  const controller = new AbortController();
  const events = new AsyncChannel<AgentPreviewEvent>();
  const lost = Promise.withResolvers<void>();
  const observed: string[] = [];

  try {
    await old.closed;
    const connection = await gateway.nextConnection();
    const streamId = link.welcome.previewStreamId;
    connection.previewWatches.set("viewer", (event) => {
      if (event) observed.push(event.state);
      else lost.resolve();
    });

    async function rejected(credential: string, nonce: string) {
      const stream = client.preview(
        (async function* () {
          yield create(AgentPreviewEventSchema, { previewId: "viewer" });
        })(),
        {
          headers: {
            authorization: `Bearer ${credential}`,
            "canopy-preview-stream": nonce,
            "canopy-preview-id": "viewer",
          },
          timeoutMs: 2000,
        },
      );

      return take(stream, 1).then(
        () => Code.Unknown,
        (err) => ConnectError.from(err).code,
      );
    }

    expect(await rejected("invalid", streamId)).toBe(Code.Unauthenticated);
    expect(await rejected("secret-worker-1", old.welcome.previewStreamId)).toBe(Code.FailedPrecondition);

    if (!link.previewStream) throw new Error("Missing preview stream");
    const stream = link.previewStream("viewer", events, controller.signal);
    const iterator = stream[Symbol.asyncIterator]();
    expect((await iterator.next()).value?.kind.case).toBe("ack");
    expect(await rejected("secret-worker-1", streamId)).toBe(Code.FailedPrecondition);
    link.send({ case: "agentPreview", value: { previewId: "viewer", state: "inline" } });
    link.send({ case: "heartbeat", value: {} });
    await delivered.promise;
    connection.send({
      case: "agentPreview",
      value: { kind: { case: "ack", value: { previewId: "viewer", frameId: 7n } } },
    });
    expect((await iterator.next()).value?.kind.value?.frameId).toBe(7n);
    events.push(create(AgentPreviewEventSchema, { previewId: "viewer", state: "ready" }));
    events.push(create(AgentPreviewEventSchema, { previewId: "other", state: "frame" }));
    await lost.promise;
    connection.send({ case: "interactionResponse", value: { requestId: "live" } });
    expect((await take(link.messages, 1))[0]?.payload.case).toBe("interactionResponse");
    expect(observed).toEqual(["ready"]);
  } finally {
    events.discard();
    controller.abort();
    link.close();
    await link.closed;
    await gateway.link.shutdown();
    await gateway.server.close(0);
  }
});

test("losing the dedicated HTTP/2 session closes its viewers and leaves synchronization connected", async () => {
  const gateway = createWorkerLink({
    authenticate: async (token) => CREDENTIALS.get(token),
    welcome: async () => ({}),
  });

  const sessions: Http2Session[] = [];
  const server = createServer(connectNodeAdapter({ routes: gateway.routes }));
  server.on("session", (session) => sessions.push(session));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // SAFETY: listen completed on an explicit IPv4 address and TCP port.
  const address = server.address() as AddressInfo;
  const link = await connectWorker(`http://127.0.0.1:${address.port}`, { hello });
  const first = new AsyncChannel<AgentPreviewEvent>();
  const second = new AsyncChannel<AgentPreviewEvent>();
  const stop = new AbortController();

  try {
    expect(sessions).toHaveLength(1);
    const connection = gateway.connections.get(hello.workerId);

    if (!link.previewStream || !connection) throw new Error("Missing preview stream");

    const ended = [first, second].map((_, i) => {
      const lost = Promise.withResolvers<void>();
      connection.previewWatches.set(String(i), (event) => {
        if (!event) lost.resolve();
      });

      return lost.promise;
    });

    for (const [index, channel] of [first, second].entries()) {
      const stream = link.previewStream(String(index), channel, stop.signal);
      expect((await take(stream, 1))[0]?.kind.case).toBe("ack");
    }

    expect(sessions).toHaveLength(2);
    sessions[1]?.destroy();
    await Promise.all(ended);
    expect(connection.previewWatches.size).toBe(0);
    connection.send({ case: "interactionResponse", value: { requestId: "after-loss" } });
    expect((await take(link.messages, 1))[0]?.payload).toMatchObject({
      case: "interactionResponse",
      value: { requestId: "after-loss" },
    });
  } finally {
    first.discard();
    second.discard();
    stop.abort();
    link.close();
    await link.closed;
    await gateway.shutdown();

    for (const session of sessions) session.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
