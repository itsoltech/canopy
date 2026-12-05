import { expect, test } from "bun:test";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Provider } from "@canopy/contracts";
import { fakeConnector } from "./support/connector.ts";
import { eventually } from "./support/gateway.ts";
import { harnessBotsFor } from "./support/harness-bots.ts";

test("a routine reports failed, unconfirmed and accepted connector writes separately", async () => {
  let clock = new Date("2030-01-07T08:01:00Z");
  const f = await harnessBotsFor("sqlite", { botClock: () => clock });
  let calls = 0;
  let mode: "refused" | "lost" | "queued" | "ambiguous" = "refused";

  const connector = fakeConnector({
    response(method, id) {
      if (method !== "tools/call") return;
      calls++;

      if (mode === "lost") return new Response(null, { status: 502 });

      const results = {
        refused: { isError: true, content: [{ type: "text", text: "Write refused." }] },
        queued: { structuredContent: { status: "accepted" }, content: [] },
        ambiguous: { content: [{ type: "text", text: "OK" }] },
      };

      return Response.json({ jsonrpc: "2.0", id, result: results[mode] });
    },
  });

  try {
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");

    const account = (
      await f.gw.api.saveConnectorAccount({
        connectorType: "custom",
        name: "Reports",
        url: connector.url,
        token: connector.secret,
      })
    ).account!;

    await f.gw.api.setConnectorAccess({ accountId: account.id, expectedRevision: account.revision, botIds: [bot.id] });

    const write = (await f.gw.api.testConnector({ accountId: account.id })).tools.find(
      (t) => t.remoteName === "write_marker",
    )!;

    await f.tool(bot.id, "create_routine", {
      title: "Record release",
      instructions: `TOOL:${write.name}\nARGS:{"marker":"release"}`,
      cron: "*/15 * * * *",
      timezone: "UTC",
    });
    let routine = (await f.settled(bot.id)).routines[0]!;

    const runs = [
      ["refused", "Tool call failed"],
      ["lost", "Outcome unconfirmed"],
      ["queued", "Request accepted"],
      ["ambiguous", "Outcome unconfirmed"],
    ] as const;

    for (const [index, [response, expected]] of runs.entries()) {
      mode = response;
      clock = timestampDate(routine.nextRunAt!);
      await f.gw.core.bots.tick();
      routine = await eventually(
        async () => (await f.read(bot.id)).routines[0]!,
        (r) => r.runCount === index + 1 && r.lastOutcome !== "Running",
      );
      expect(routine.lastOutcome).toBe(expected);
      expect(calls).toBe(index + 1);
    }
  } finally {
    await f.close();
    await connector.close();
  }
}, 30_000);
