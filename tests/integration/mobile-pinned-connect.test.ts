import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { startConnectHttpServer } from "@canopy/transport";
import { mobileClient } from "../../apps/mobile/src/api/client.ts";
import { createPinnedTransport } from "../../apps/mobile/src/api/pinned-fetch.ts";
import { FakePinnedNative, relayToServer } from "./support/pinned-native.ts";

const pin = "c".repeat(64);

/** Large enough that every message spans many native chunks. */
const title = (index: number) => `${index}:`.padEnd(3000, String.fromCharCode(97 + index));

const snapshot = (index: number) =>
  create(ui.ThreadUpdateSchema, {
    change: { case: "snapshot", value: { thread: { id: `thread-${index}`, title: title(index) } } },
  });

describe("Connect over the pinned native bridge", () => {
  let server: Awaited<ReturnType<typeof startConnectHttpServer>>;
  const serverCanceled = Promise.withResolvers<void>();

  beforeAll(async () => {
    server = await startConnectHttpServer({
      routes: (router) =>
        router.service(ui.GatewayService, {
          async *watchThread(request, context) {
            for (let index = 0; index < 3; index++) yield snapshot(index);

            if (request.threadId === "held") {
              await new Promise((resolve) => context.signal.addEventListener("abort", resolve, { once: true }));
              serverCanceled.resolve();

              return;
            }

            throw new ConnectError("Access denied", Code.PermissionDenied);
          },
          async getThread(request) {
            return { thread: { id: request.threadId, title: title(7) } };
          },
        }),
    });
  });
  afterAll(async () => {
    await server.close();
  });

  function connect() {
    const native = new FakePinnedNative();
    relayToServer(native, pin);
    const transport = createPinnedTransport(native);
    // SAFETY: Connect invokes only the Fetch call signature, never Bun's static fetch.preconnect.
    const fetch = ((input, init) => transport.fetch(String(input), init, pin)) as typeof globalThis.fetch;

    return { native, api: mobileClient({ gatewayUrl: server.url, development: true, fetch }).api };
  }

  test("stream frames split across chunk boundaries decode in order and end with the trailer error", async () => {
    const { native, api } = connect();
    const titles: string[] = [];
    let failure: ConnectError | undefined;

    try {
      for await (const update of api.watchThread({ threadId: "saved", sequence: true }))
        if (update.change.case === "snapshot") titles.push(update.change.value.thread!.title);
    } catch (error) {
      failure = ConnectError.from(error);
    }

    expect(titles).toEqual([title(0), title(1), title(2)]);
    expect(failure?.code).toBe(Code.PermissionDenied);
    expect(failure?.rawMessage).toBe("Access denied");
    expect(native.listeners()).toBe(0);
  });

  test("a unary response assembled from chunks matches the server message", async () => {
    const { native, api } = connect();
    const response = await api.getThread({ threadId: "saved" });

    expect(response.thread).toMatchObject({ id: "saved", title: title(7) });
    expect(native.started[0]!.headers["content-type"]).toBe("application/proto");
    expect(native.listeners()).toBe(0);
  });

  test("aborting a live stream cancels the native call and reaches the server", async () => {
    const { native, api } = connect();
    const controller = new AbortController();
    const titles: string[] = [];

    const reading = (async () => {
      for await (const update of api.watchThread({ threadId: "held" }, { signal: controller.signal })) {
        if (update.change.case === "snapshot") titles.push(update.change.value.thread!.title);

        if (titles.length === 3) controller.abort();
      }
    })();

    await expect(reading).rejects.toMatchObject({ code: Code.Canceled });
    // Resolves only when the relay drops the HTTP request after the native cancel.
    await serverCanceled.promise;
    expect(titles).toEqual([title(0), title(1), title(2)]);
    expect(native.canceled).toEqual([native.lastId()]);
    expect(native.listeners()).toBe(0);
  });
});
