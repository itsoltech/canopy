import { expect, spyOn, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema, Provider } from "@canopy/contracts";
import type { WorkerConnection } from "@canopy/gateway/worker-link";
import { fakeConnector } from "./support/connector.ts";
import { eventually } from "./support/gateway.ts";
import { botTestDatabases, harnessBotsFor } from "./support/harness-bots.ts";

/** This marker stops the real gateway stream. The worker and independent grant mutations keep running. */
function pauseStream(send: WorkerConnection["sendAuthorizedResult"]) {
  const started = Promise.withResolvers<void>();
  const cancel = new AbortController();
  const id = crypto.randomUUID();

  const block = send(id, AbortSignal.any([cancel.signal, AbortSignal.timeout(10_000)]), {
    authorize: () => {
      started.resolve();

      return new Promise<void>(() => {});
    },
    read: () => create(AgentToolResultSchema, { callId: id }),
  }).catch(started.reject);

  return {
    started: started.promise,
    release: async () => {
      cancel.abort();
      await block;
    },
  };
}

test.each(botTestDatabases)(
  "[%s] a receipt revoked in the WorkerLink queue leaves neither the rebuilt command nor the tool reply",
  async (database) => {
    const f = await harnessBotsFor(database);

    const remote = fakeConnector({
      toolResult: { structuredContent: { status: "accepted" }, content: [{ type: "text", text: "Report accepted" }] },
    });

    const link = f.gw.core.link.connections.get(f.workerId)!;
    const send = link.sendAuthorizedResult.bind(link);
    let hold: ReturnType<typeof pauseStream> | undefined;
    const commands = spyOn(link, "sendBotCommand");
    const results = spyOn(link, "sendAuthorizedResult");

    try {
      const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");

      const account = (
        await f.gw.api.saveConnectorAccount({
          connectorType: "custom",
          name: "Receipt delivery",
          url: remote.url,
          token: remote.secret,
        })
      ).account!;

      const grant = async (enabled: boolean) => {
        const current = (await f.gw.api.listConnectors({})).accounts.find((a) => a.id === account.id)!;
        await f.gw.api.setConnectorAccess({
          accountId: account.id,
          expectedRevision: current.revision,
          botIds: enabled ? [bot.id] : [],
        });
      };

      await grant(true);

      const write = (await f.gw.api.testConnector({ accountId: account.id })).tools.find(
        (t) => t.remoteName === "write_marker",
      )!;

      const writeReceipt = async (marker: string) => {
        const { turnId } = await f.tool(bot.id, write.name, { marker });
        await f.settled(bot.id);

        const [operation] = await f.query<{ id: string }>(
          "SELECT id FROM bot_tool_calls WHERE turn_id=$1 AND tool->>'name'=$2",
          [turnId, write.name],
        );

        if (!operation) throw new Error("Missing durable write operation");

        return operation.id;
      };

      const receipt = await writeReceipt("first");

      // Wait until the exact durable context containing this receipt has entered sendBotCommand.
      hold = pauseStream(send);
      await hold.started;
      const second = await f.send(bot.id, "Check the latest receipt");
      expect(
        await eventually(
          async () =>
            commands.mock.calls.some(
              ([kind]) => kind.value.turnId === second.turnId && kind.value.historyJson?.includes(receipt),
            ),
          Boolean,
        ),
      ).toBe(true);
      await grant(false);
      await hold.release();
      expect((await f.settled(bot.id)).messages.at(-1)?.text).toBe("FIXTURE_OK");
      const inputs = f.inputs().filter((r) => r.parts.some((p) => p.text?.includes("Check the latest receipt")));
      expect(inputs).toHaveLength(1);
      expect(inputs[0]!.parts.map((p) => p.text).join(" ")).not.toContain(receipt);

      // Regrant, then queue a real successful lookup and revoke while its result waits behind a marker.
      await grant(true);
      const next = await writeReceipt("second");
      let queued = false;
      results.mockImplementation((id, signal, result) => {
        hold = pauseStream(send);
        const waiting = send(id, signal, result);
        queued = true;

        return waiting;
      });
      const read = await f.tool(bot.id, "read_bot_operation", { operation_id: next });
      expect(await eventually(async () => queued, Boolean)).toBe(true);
      await hold.started;

      const [saved] = await f.query<{ result: string }>(
        "SELECT CAST(result AS TEXT) AS result FROM bot_tool_calls WHERE turn_id=$1 AND tool->>'name'='read_bot_operation'",
        [read.turnId],
      );

      expect(saved?.result).toContain(next);
      await grant(false);
      await hold.release();
      const response = (await f.settled(bot.id)).messages.at(-1)?.text;
      expect(response).toContain('"isError":true');
      expect(response).toContain("unavailable in the current conversation");
      expect(response).not.toContain(next);
      expect(remote.calls.filter((c) => c.name === "write_marker").map((c) => c.args)).toEqual([
        { marker: "first" },
        { marker: "second" },
      ]);
    } finally {
      results.mockRestore();
      commands.mockRestore();
      await hold?.release();
      await f.close();
      await remote.close();
    }
  },
  30_000,
);
