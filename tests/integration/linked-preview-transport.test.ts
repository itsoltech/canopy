import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { computerLink as link } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { AsyncChannel } from "@canopy/transport";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { linkClient } from "../../apps/gateway/src/computers/transport.ts";
import { configComputer, pairConfig, type ConfigComputer } from "./support/config-sync.ts";

test.skipIf(!dockerAvailable)(
  "a preview requires its own pinned session and the exact live primary connection",
  async () => {
    const viewer = await configComputer("Viewer");
    let home: ConfigComputer | undefined;
    let heartbeat: Timer | undefined;
    const clients = new Set<ReturnType<typeof linkClient>>();
    const channels = new Set<AsyncChannel<link.LinkFrame>>();

    function channel() {
      const queue = new AsyncChannel<link.LinkFrame>();
      channels.add(queue);

      return queue;
    }

    try {
      home = await configComputer("Home");
      await pairConfig(viewer, home);
      const { addresses, identity } = home.links;

      const client = (caller = viewer.links.identity) => {
        const connection = linkClient(addresses[0]!, identity.certificate, caller);
        clients.add(connection);

        return connection;
      };

      const primary = client();
      const frames = channel();
      frames.push(
        create(link.LinkFrameSchema, {
          body: {
            case: "hello",
            value: { ...viewer.links.hello(), capabilities: ["remote_threads", "preview_link_v1"] },
          },
        }),
      );
      heartbeat = setInterval(
        () => frames.push(create(link.LinkFrameSchema, { body: { case: "heartbeat", value: {} } })),
        100,
      );
      const control = primary.connect(frames, { timeoutMs: 10_000 })[Symbol.asyncIterator]();
      const welcome = (await control.next()).value?.body;

      if (welcome?.case !== "welcome") throw new Error("Missing primary handshake");
      const id = welcome.value.previewLinkId;
      expect(id.length).toBeGreaterThan(0);

      const attach = (transport: ReturnType<typeof linkClient>, binding = id) => {
        const output = channel();
        output.push(create(link.LinkFrameSchema, { body: { case: "previewOpen", value: {} } }));

        return transport
          .connectPreview(output, {
            headers: { "canopy-preview-link": binding },
            timeoutMs: 5000,
          })
          [Symbol.asyncIterator]();
      };

      await expect(attach(primary).next()).rejects.toMatchObject({ code: Code.FailedPrecondition });
      await expect(attach(client(await generateIdentity())).next()).rejects.toMatchObject({
        code: Code.Unauthenticated,
      });
      await expect(attach(client(), crypto.randomUUID()).next()).rejects.toMatchObject({
        code: Code.FailedPrecondition,
      });

      frames.push(
        create(link.LinkFrameSchema, {
          body: { case: "remoteRequest", value: { callId: 1n, method: "WatchAgentPreview" } },
        }),
      );

      let response: link.RemoteResponse | undefined;

      while (!response) {
        const frame = await control.next();

        if (frame.done) throw new Error("Primary link closed");

        if (frame.value.body.case === "remoteResponse") response = frame.value.body.value;
      }

      expect(response).toMatchObject({
        callId: 1n,
        end: true,
        code: Code.FailedPrecondition,
        message: "Preview requires its own connection",
      });
      const preview = attach(client());
      expect(await preview.next()).toMatchObject({ value: { body: { case: "previewOpen" } } });
      await expect(attach(client()).next()).rejects.toMatchObject({ code: Code.FailedPrecondition });

      primary.close();
      expect((await preview.next()).done).toBe(true);
      await expect(attach(client()).next()).rejects.toMatchObject({ code: Code.FailedPrecondition });
    } finally {
      clearInterval(heartbeat);

      for (const queue of channels) queue.discard();

      for (const connection of clients) connection.close();
      await Promise.all([viewer.close(), home?.close()]);
    }
  },
  30_000,
);
