import { afterAll, beforeAll, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { startConnectHttpServer } from "@canopy/transport";
import { mobileClient } from "../../apps/mobile/src/api/client.ts";
import { firstHistoryPage } from "../../apps/mobile/src/state/history-page.ts";

let server: Awaited<ReturnType<typeof startConnectHttpServer>>;
const pageWatchClosed = Promise.withResolvers<string>();

beforeAll(async () => {
  server = await startConnectHttpServer({
    routes: (router) =>
      router.service(ui.GatewayService, {
        async *watchThread(request, context) {
          if (request.threadId === "empty") return;
          yield create(ui.ThreadUpdateSchema, {
            change: { case: "snapshot", value: { historyBeforeTurnId: `${request.beforeTurnId}-older` } },
          });
          // A history page watch would otherwise stay open as a live subscription.
          await new Promise((resolve) => context.signal.addEventListener("abort", resolve, { once: true }));
          pageWatchClosed.resolve(request.threadId);
        },
      }),
  });
});

afterAll(() => server.close());

test("an older history page closes its auxiliary watch as soon as the page arrives", async () => {
  const { api } = mobileClient({ gatewayUrl: server.url, development: true, fetch });

  const watch = (threadId: string) => (signal: AbortSignal) =>
    api.watchThread({ threadId, beforeTurnId: "turn-9", sequence: true }, { signal });

  const page = await firstHistoryPage(watch("paged"), new AbortController().signal);
  expect(page.change.case === "snapshot" && page.change.value.historyBeforeTurnId).toBe("turn-9-older");
  await expect(firstHistoryPage(watch("empty"), new AbortController().signal)).rejects.toThrow("History unavailable");

  const caller = new AbortController();
  caller.abort();
  await expect(firstHistoryPage(watch("canceled"), caller.signal)).rejects.toMatchObject({ code: Code.Canceled });

  // Resolves only when the server sees the page watch canceled.
  expect(await pageWatchClosed.promise).toBe("paged");
});
