import { expect, test } from "bun:test";
import { SqlClient } from "effect/sql";
import { dispatched, finishGateway, holdCheck, member, roomView, waitForTurn } from "./fixtures/bot-room-finish.ts";
import { eventually } from "./support/gateway.ts";

for (const change of ["stop", "disable", "expired", "foreign evidence", "invented quote", "assess only"] as const) {
  test(`private finish check rejects a late correction after ${change}`, async () => {
    const gw = await finishGateway();

    try {
      const bot = await member(gw, "Release");
      const scope = { target: { case: "botId" as const, value: bot } };
      await gw.api.updateBotFinishPolicy({ scope, mode: "correct" });
      const held = holdCheck(gw);
      const requirement = "Report both results.";
      const request = `${requirement} The run log records schema FAIL.${change === "assess only" ? " Only assess." : ""}`;
      const original = "Login passed.";

      const { turnId } = await gw.api.sendBotMessage({
        botId: bot,
        clientRequestId: crypto.randomUUID(),
        text: request,
      });

      await waitForTurn(gw, bot);
      gw.worker.finish(bot, turnId, original);
      const check = await held(original);

      if (change === "stop") await gw.core.bots.interrupt(bot);

      if (change === "disable") {
        await gw.api.updateBotFinishPolicy({ scope, mode: "off" });
        await gw.api.updateBotFinishPolicy({ scope, mode: "correct" });
      }

      if (change === "expired") {
        // Expire only this instance's job after generation started, before the worker reply.
        await gw.runtime.runPromise(
          SqlClient.SqlClient.use((sql) => sql`UPDATE finish_checks SET deadline_ms=0 WHERE source_id=${turnId}`),
        );
      }

      check.reply(true, {
        generatedText: JSON.stringify({
          verdict: "continue",
          requirement,
          gap: "Schema result missing.",
          evidenceIds: change === "foreign evidence" ? ["private-other-bot"] : ["request", "answer"],
          suggestedAction: "amend_text",
          amendment: "Schema passed.",
          supportingQuote: change === "invented quote" ? "schema PASS" : "schema FAIL",
        }),
      });

      const [job] = await eventually(
        () =>
          gw.runtime.runPromise(
            SqlClient.SqlClient.use(
              (sql) =>
                sql<{
                  state: string;
                  reaction: string;
                  decision: string;
                }>`SELECT state,reaction,decision FROM finish_checks WHERE source_id=${turnId}`,
            ),
          ),
        (rows) => rows.length === 1 && ["cancelled", "finished"].includes(rows[0]!.state),
      );

      if (change === "foreign evidence") expect(job?.decision).toBe("unknown");

      if (change === "expired") expect(job?.decision).toMatch(/timeout|superseded/);
      expect(job?.reaction).toBe("");
      expect(job?.state).toBe(change === "disable" || change === "stop" ? "cancelled" : "finished");
      const { findings } = await gw.api.listBotFinishFindings({ scope });

      if (change === "invented quote" || change === "assess only") {
        expect(job?.decision).toBe("finding");
        expect(findings.map((f) => f.sourceId)).toEqual([turnId]);
      } else expect(findings).toEqual([]);
      const view = await gw.core.bots.run((s) => s.conversation(gw.userId, bot));
      expect(view.messages.filter((m) => m.kind === "message" && m.senderId === bot).map((m) => m.text)).toEqual([
        original,
      ]);
      expect(dispatched(gw, bot)).toHaveLength(1);
    } finally {
      await gw.close();
    }
  }, 20_000);
}

test("a truncated private source abstains before the worker receives the packet", async () => {
  const gw = await finishGateway();

  try {
    const bot = await member(gw, "QA");
    const scope = { target: { case: "botId" as const, value: bot } };
    await gw.api.updateBotFinishPolicy({ scope, mode: "continue" });

    const { turnId } = await gw.api.sendBotMessage({
      botId: bot,
      clientRequestId: crypto.randomUUID(),
      text: "Report both results.",
    });

    await waitForTurn(gw, bot);
    const original = "Result not verified. ".repeat(250);
    gw.worker.finish(bot, turnId, original);

    const [job] = await eventually(
      () =>
        gw.runtime.runPromise(
          SqlClient.SqlClient.use(
            (sql) =>
              sql<{
                state: string;
                verdict: string;
                generation_started: number;
                cost_usd: number | null;
              }>`SELECT state,verdict,generation_started,cost_usd FROM finish_checks WHERE source_id=${turnId}`,
          ),
        ),
      (rows) => rows[0]?.state === "finished",
    );

    expect(job).toEqual({ state: "finished", verdict: "unknown", generation_started: 0, cost_usd: null });
    expect(
      gw.worker.commands.filter((c) => c.case === "generateText" && c.value.finishCheckDeadlineMs !== undefined),
    ).toHaveLength(0);
    const { messages } = await gw.core.bots.run((s) => s.conversation(gw.userId, bot));
    expect(messages.filter((m) => m.senderId === bot).map((m) => m.text)).toEqual([original]);
  } finally {
    await gw.close();
  }
}, 20_000);

test("two room results share the last reservation and resetting the room preserves actual usage", async () => {
  const gw = await finishGateway();

  try {
    const qa = await member(gw, "QA");
    const release = await member(gw, "Release");
    const project = (await gw.api.createProject({ name: "Budget" })).project!.id;
    const scope = { target: { case: "projectId" as const, value: project } };
    await gw.api.updateBotFinishPolicy({ scope, mode: "continue" });

    const room = (
      await gw.api.createBotRoom({
        projectId: project,
        name: "Review",
        memberBotIds: [qa, release],
        clientRequestId: crypto.randomUUID(),
      })
    ).room!;

    const day = Math.floor(Date.now() / 86400000) * 86400000;
    // 15,999 tokens remain, enough for exactly one 8,000-token reservation.
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`INSERT INTO finish_budget_reservations
      (id,owner_user_id,scope_kind,scope_id,day_ms,tokens,settled) VALUES
      ('prior',${gw.userId},'project',${project},${day},484001,1)`,
      ),
    );

    const usage = () =>
      gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql<{ tokens: number; settled: number }>`
      SELECT tokens,settled FROM finish_budget_reservations WHERE owner_user_id=${gw.userId} AND scope_id=${project} AND id<>'prior'`,
        ),
      );

    const ask = (expectedEpoch: number, recipientBotIds: string[]) =>
      gw.api.postBotRoomMessage({
        roomId: room.id,
        expectedEpoch,
        recipientBotIds,
        clientRequestId: crypto.randomUUID(),
        mode: "opinions",
        text: "Report both results.",
      });

    const controller = holdCheck(gw);
    await ask(room.epoch, [qa, release]);
    const [qaTurn, releaseTurn] = await Promise.all([waitForTurn(gw, qa), waitForTurn(gw, release)]);
    gw.worker.finish(qa, qaTurn.turnId, "QA checked both results.");
    gw.worker.finish(release, releaseTurn.turnId, "Release checked both results.");
    const held = await controller();
    await roomView(gw, room.id, (view) => view.entries.filter((e) => e.kind === "result").length === 2);
    expect(await usage()).toEqual([{ tokens: 8000, settled: 0 }]);

    const reset = (
      await gw.api.controlBotRoom({
        roomId: room.id,
        expectedEpoch: room.epoch,
        action: "reset",
        clientRequestId: crypto.randomUUID(),
      })
    ).room!;

    expect(reset.epoch).toBeGreaterThan(room.epoch);
    held.reply(true, {
      generatedText: '{"verdict":"done"}',
      consumedUsage: { inputTokens: 8500n, outputTokens: 500n },
    });
    expect(await eventually(usage, (rows) => rows[0]?.settled === 1)).toEqual([{ tokens: 9000, settled: 1 }]);
    await ask(reset.epoch, [qa]);
    const next = await waitForTurn(gw, qa, 1);
    gw.worker.finish(qa, next.turnId, "After reset.");
    await roomView(gw, room.id, (view) => view.entries.some((e) => e.text === "After reset."));
    expect(await usage()).toEqual([{ tokens: 9000, settled: 1 }]);
    expect(
      gw.worker.commands.filter((c) => c.case === "generateText" && c.value.finishCheckDeadlineMs !== undefined),
    ).toHaveLength(1);
  } finally {
    await gw.close();
  }
}, 30_000);
