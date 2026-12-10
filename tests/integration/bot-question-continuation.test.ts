import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Provider, type RunBotTurn } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { SqlClient } from "effect/sql";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

async function workerTurn(gw: ScriptedTestGateway, botId: string, previous?: string) {
  return eventually(
    async () =>
      gw.worker.commands
        .flatMap((command) =>
          command.case === "runBotTurn" && command.value.botId === botId && command.value.turnId !== previous
            ? [command.value]
            : [],
        )
        .at(0),
    (turn): turn is RunBotTurn => turn !== undefined,
  );
}

test("a private bot question outlives its tool deadline and continues once after a gateway restart", async () => {
  const file = join(tempDir("canopy-bot-question-"), "gateway.sqlite");
  const key = randomBytes(32);

  const options = {
    worker: { hello: { capabilities: ["bot_harness_v1", "bot_web_v1", "bot_workspace_v1", "bot_steer_v1"] } },
  };

  let gw = await openScriptedSqliteTestGateway(file, key, options);

  const read = (botId: string) => gw.core.bots.run((s) => s.conversation(gw.userId, botId));

  const query = <Row extends object>(statement: string, params: string[]) =>
    gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<Row>(statement, params)));

  try {
    const { bot } = await gw.api.createBot({
      clientRequestId: crypto.randomUUID(),
      configuration: {
        name: "Release bot",
        shape: "round",
        color: "#22aaff",
        provider: Provider.CODEX,
        providerInstance: "native",
        model: "gpt-6.1-sol",
        workerId: gw.workerId,
      },
    });

    const botId = bot!.id;
    const original = "Prepare the release notes.";
    gw.core.bots.start();
    await gw.api.sendBotMessage({ botId, clientRequestId: crypto.randomUUID(), text: original });
    const asking = await workerTurn(gw, botId);

    expect(asking).toBeDefined();
    const turnId = asking!.turnId;
    gw.worker.emit(botId, turnId, { case: "turnStarted", value: {} });

    const result = await gw.worker.callTool({
      botId,
      threadId: botId,
      turnId,
      tool: "ask_user",
      args: { question: "Which release?" },
      expiresAt: new Date(Date.now() + 10_000),
    });

    expect(result).toMatchObject({ isError: false, resultJson: expect.stringContaining('"status":"parked"') });
    gw.worker.finish(botId, turnId, "Waiting for your answer.");

    const asked = await eventually(
      () => read(botId),
      (state) => !state.working,
    );

    expect(asked.approvals).toHaveLength(1);
    const [card] = asked.approvals;
    expect(card).toMatchObject({ parked: true, kind: "question", status: "pending" });
    expect(card!.expiresAt).toBeUndefined();

    // Exercise questions that an older gateway persisted with a deadline.
    await query("UPDATE bot_approvals SET expires_at=$1 WHERE id=$2", ["2000-01-01T00:00:00.000000Z", card!.id]);
    await gw.close();
    gw = await openScriptedSqliteTestGateway(file, key, options, gw);
    gw.core.bots.start();
    await gw.core.bots.tick();
    expect((await read(botId)).approvals.find((a) => a.id === card!.id)).toMatchObject({ status: "pending" });

    const answer = { approvalId: card!.id, approve: true, answer: "The stable release" };
    await gw.api.answerBotApproval(answer);
    await gw.api.answerBotApproval(answer);
    const continued = await workerTurn(gw, botId, turnId);

    expect(continued?.input).toContain("The owner answered: The stable release");
    expect(continued?.input).toContain("Original request from that turn:\n" + original);
    gw.worker.finish(botId, continued!.turnId, "Continuing the release notes.");
    await eventually(
      () => read(botId),
      (state) => !state.working,
    );
    expect(
      await query("SELECT status FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE 'parked:%'", [botId]),
    ).toEqual([{ status: "completed" }]);
  } finally {
    await gw.close();
  }
}, 25_000);
