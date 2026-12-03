import { afterEach, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Code, createClient, type Interceptor } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { ui } from "@canopy/contracts";
import { serviceTokenAuth } from "@canopy/gateway/api";
import { DEFAULT_READ_MAX_BYTES, startGrpcServer, type RunningGrpcServer } from "@canopy/transport";
import { SERVICE_TOKEN } from "./support/gateway.ts";

const servers: RunningGrpcServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

/** A process listener with the real service-token interceptor; `reached` counts calls that got past the read. */
async function processListener(readMaxBytes?: number) {
  const seen = { reached: 0, handled: 0 };

  const count: Interceptor = (next) => (request) => {
    seen.reached++;

    return next(request);
  };

  const server = await startGrpcServer({
    routes: (router) =>
      router.service(ui.GatewayService, {
        uploadAttachment: () => {
          seen.handled++;

          return create(ui.UploadAttachmentResponseSchema);
        },
      }),
    interceptors: [count, serviceTokenAuth(SERVICE_TOKEN, crypto.randomUUID())],
    ...(readMaxBytes !== undefined && { readMaxBytes }),
  });

  servers.push(server);

  const client = (token: string) =>
    createClient(
      ui.GatewayService,
      createGrpcTransport({
        baseUrl: server.url,
        interceptors: [(next) => (request) => (request.header.set("authorization", `Bearer ${token}`), next(request))],
      }),
    );

  return { seen, client };
}

const upload = (bytes: number) => ({ name: "a", data: new Uint8Array(bytes) });

describe("process listener ingress", () => {
  test("an oversized request is refused before authentication runs or buffers it", async () => {
    const { seen, client } = await processListener(64 * 1024);

    await expect(client("not-the-service-token").uploadAttachment(upload(64 * 1024))).rejects.toMatchObject({
      code: Code.ResourceExhausted,
    });
    await expect(client(SERVICE_TOKEN).uploadAttachment(upload(64 * 1024))).rejects.toMatchObject({
      code: Code.ResourceExhausted,
    });
    expect(seen).toEqual({ reached: 0, handled: 0 });

    await expect(client("not-the-service-token").uploadAttachment(upload(1024))).rejects.toMatchObject({
      code: Code.Unauthenticated,
    });
    await client(SERVICE_TOKEN).uploadAttachment(upload(1024));
    expect(seen).toEqual({ reached: 2, handled: 1 });
  });

  test("without an explicit limit the listener reads at most the default per message", async () => {
    const { seen, client } = await processListener();

    await expect(
      client("not-the-service-token").uploadAttachment(upload(DEFAULT_READ_MAX_BYTES)),
    ).rejects.toMatchObject({
      code: Code.ResourceExhausted,
    });
    expect(seen.reached).toBe(0);

    // Just below the default the message is read, and only authentication refuses it. A new connection: the server
    // reset the oversized stream while the client was still sending.
    await expect(
      client("not-the-service-token").uploadAttachment(upload(DEFAULT_READ_MAX_BYTES - 1024)),
    ).rejects.toMatchObject({
      code: Code.Unauthenticated,
    });
    expect(seen).toEqual({ reached: 1, handled: 0 });
  }, 30_000);
});
