import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Provider, type ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { eventually, startTestGateway, type TestGateway } from "./support/gateway.ts";

/** One client's overview stream, collecting updates for the test to wait on. */
function subscriber(gw: TestGateway) {
  const abort = new AbortController();
  const updates: ui.OverviewUpdate[] = [];
  const waiters = new Set<() => void>();

  void (async () => {
    try {
      for await (const update of gw.api.watchOverview({}, { signal: abort.signal })) {
        updates.push(update);

        for (const wake of waiters) wake();
      }
    } catch {
      /* closed by the test */
    }
  })();

  async function next<C extends ui.OverviewUpdate["change"]["case"]>(
    kind: C,
    match: (update: ui.OverviewUpdate) => boolean = () => true,
    timeoutMs = 5000,
  ) {
    const deadline = Date.now() + timeoutMs;

    for (;;) {
      const found = updates.findIndex((update) => update.change.case === kind && match(update));

      if (found >= 0) return updates.splice(found, 1)[0]!;

      if (Date.now() > deadline) throw new Error(`No ${kind} within ${timeoutMs} ms`);
      await new Promise<void>((resolve) => {
        const wake = () => {
          waiters.delete(wake);
          resolve();
        };

        waiters.add(wake);
        setTimeout(wake, 100);
      });
    }
  }

  return { updates, next, close: () => abort.abort() };
}

describe.skipIf(!dockerAvailable)("pushed bot, connector and proxy changes", () => {
  let gw: TestGateway;

  beforeAll(async () => {
    gw = await startTestGateway({ feedCheckMs: 100 });
  }, 60_000);
  afterAll(async () => {
    await gw?.close();
  });

  test("a stream announces what it pushes, and bot changes from another client arrive without ListBots", async () => {
    const baseline = gw.core.feeds.checks;
    const watcher = subscriber(gw);
    using _closing = { [Symbol.dispose]: () => watcher.close() };
    const feeds = await watcher.next("feeds");

    if (feeds.change.case === "feeds")
      expect(feeds.change.value.pushed).toEqual(["bots", "connectors", "proxies", "updates"]);
    // Wait for the feed to take its baseline.
    await eventually(async () => gw.core.feeds.checks > baseline, Boolean);

    const bot = (
      await gw.api.createBot({
        clientRequestId: crypto.randomUUID(),
        configuration: {
          name: "Pushed bot",
          shape: "round",
          color: "#22aaff",
          provider: Provider.CODEX,
          providerInstance: "native",
          model: "gpt-6.1-sol",
          workerId: gw.workerId,
        },
      })
    ).bot!;

    const created = await watcher.next("bot", (u) => u.change.case === "bot" && u.change.value.id === bot.id, 2000);
    expect(created.change.case === "bot" && created.change.value.configuration?.name).toBe("Pushed bot");

    await gw.api.archiveBot({ botId: bot.id });
    const archived = await watcher.next("bot", (u) => u.change.case === "bot" && u.change.value.id === bot.id, 2000);
    expect(archived.change.case === "bot" && archived.change.value.archived).toBe(true);

    const other = (
      await gw.api.createBot({
        clientRequestId: crypto.randomUUID(),
        configuration: { ...bot.configuration!, name: "Other bot" },
      })
    ).bot!;

    const otherSummary = (u: ui.OverviewUpdate) => u.change.case === "bot" && u.change.value.id === other.id;
    await watcher.next("bot", otherSummary);

    // The same committed journal batch names two bots, but only one public summary changes.
    await gw.runtime.runPromise(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`UPDATE bots SET archived_at = NULL WHERE id IN (${bot.id}::uuid, ${other.id}::uuid)`,
      ),
    );
    const restored = await watcher.next("bot", (u) => u.change.case === "bot" && u.change.value.id === bot.id, 5000);
    expect(restored.change.case === "bot" && restored.change.value.archived).toBe(false);

    await gw.api.deleteBot({ botId: bot.id });
    await watcher.next("botRemoved", (u) => u.change.case === "botRemoved" && u.change.value === bot.id, 2000);
    // Removal was requested after the restore arrived, so every frame of the earlier batch has arrived.
    expect(watcher.updates.some(otherSummary)).toBe(false);
    await gw.api.deleteBot({ botId: other.id });
    await watcher.next("botRemoved", (u) => u.change.case === "botRemoved" && u.change.value === other.id);
    expect(watcher.updates.some((u) => u.change.case === "botRemoved" && u.change.value === bot.id)).toBe(false);
    watcher.close();
  }, 20_000);

  test("connector and proxy writes invalidate both lists for every subscriber", async () => {
    const baseline = gw.core.feeds.checks;
    const watchers = [subscriber(gw), subscriber(gw)];
    using _closing = { [Symbol.dispose]: () => watchers.forEach((w) => w.close()) };
    await Promise.all(watchers.map((w) => w.next("feeds")));
    await eventually(async () => gw.core.feeds.checks > baseline, Boolean);

    using nudge = spyOn(gw.core.feeds, "nudge");
    await gw.api.listProxies({});
    expect(nudge).not.toHaveBeenCalled();

    await gw.api.saveConnectorAccount({
      connectorType: "custom",
      name: "Pushed connector",
      url: "https://example.com/mcp",
      authKind: "headers",
      transport: "http",
    });
    expect(nudge).toHaveBeenLastCalledWith(true);
    await Promise.all(watchers.map((w) => w.next("connectorsChanged", () => true, 2000)));

    await gw.api.saveProxy({
      name: "Pushed proxy",
      kind: "cliproxyapi",
      baseUrl: "https://proxy.example/v1/",
      secret: "test-only-proxy-key",
    });
    expect(nudge).toHaveBeenLastCalledWith(false);
    await Promise.all(watchers.map((w) => w.next("proxiesChanged", () => true, 2000)));
  }, 20_000);

  test("an idle stream sends no bot, connector or proxy updates", async () => {
    const baseline = gw.core.feeds.checks;
    const watcher = subscriber(gw);
    using _closing = { [Symbol.dispose]: () => watcher.close() };
    await watcher.next("feeds");
    await eventually(async () => gw.core.feeds.checks >= baseline + 3, Boolean);
    expect(
      watcher.updates.filter((u) =>
        ["bot", "botRemoved", "connectorsChanged", "proxiesChanged", "linkedReadCompleted"].includes(
          u.change.case ?? "",
        ),
      ),
    ).toEqual([]);
  }, 15_000);

  test("configuration revisions and resolved notices invalidate shared computer reads", async () => {
    const baseline = gw.core.feeds.checks;
    const watcher = subscriber(gw);
    using _closing = { [Symbol.dispose]: () => watcher.close() };
    await watcher.next("feeds");
    await eventually(async () => gw.core.feeds.checks > baseline, Boolean);

    const query = (text: string, params: string[] = [], owner = gw.userId) =>
      gw.runtime.runPromise(Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe(text, [owner, ...params])));

    const invalidated = () => watcher.next("linkedReadCompleted", (u) => u.change.value === "GetComputers");

    const other = crypto.randomUUID();
    await query(`INSERT INTO users(id,email,display_name,role) VALUES($1::uuid,$1::text,'Other','user')`, [], other);
    await query("INSERT INTO config_clock(owner_user_id) VALUES($1::uuid)", [], other);
    const afterOther = gw.core.feeds.checks;
    await eventually(async () => gw.core.feeds.checks >= afterOther + 2, Boolean);
    expect(watcher.updates.filter((u) => u.change.case === "linkedReadCompleted")).toEqual([]);

    await query(
      "INSERT INTO config_clock(owner_user_id) VALUES($1::uuid) ON CONFLICT(owner_user_id) DO UPDATE SET revision=config_clock.revision+1",
    );
    await invalidated();
    const id = crypto.randomUUID();
    await query(
      `INSERT INTO config_history(id,owner_user_id,kind,global_id,field,value,hlc,node_id,notice_node_id)
      VALUES($2::uuid,$1::uuid,'settings','account','timezone','"UTC"','1.0.test','test','test')`,
      [id],
    );
    await invalidated();
    await query("UPDATE config_history SET state='dismissed' WHERE owner_user_id=$1::uuid AND id=$2::uuid", [id]);
    await invalidated();
    expect(watcher.updates.filter((u) => u.change.case === "linkedReadCompleted")).toEqual([]);
  }, 20_000);
});
