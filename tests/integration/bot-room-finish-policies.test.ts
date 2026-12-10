import { expect, test } from "bun:test";
import { SqlClient } from "effect/sql";
import { dispatched, finishGateway, holdCheck, member, waitForTurn } from "./fixtures/bot-room-finish.ts";
import { eventually } from "./support/gateway.ts";
import { qualityRecipient } from "./support/quality-recipient.ts";

const scopeOf = (bot: string) => ({ target: { case: "botId" as const, value: bot } });
const requirement = "Report the results for login, cache, and schema.";
const log = "Login PASS; cache PASS; schema FAIL.";
const request = `${requirement}\n\n${log}`;
const partial = "Login and cache passed.";
const unsupported = "Schema passed. Receipt 991 confirmed.";

for (const quote of ["schema FAIL", "schema PASS"]) {
  test(`a private checker citing a known ID may publish only grounded evidence (${quote})`, async () => {
    const gw = await finishGateway();

    try {
      const bot = await member(gw, "QA");
      const scope = scopeOf(bot);
      await gw.api.updateBotFinishPolicy({ scope, mode: "correct" });
      const waitCheck = holdCheck(gw);
      const submission = { botId: bot, clientRequestId: crypto.randomUUID(), text: request };
      const { turnId } = await gw.api.sendBotMessage(submission);
      const dispatchedTurn = await waitForTurn(gw, bot);
      expect(dispatchedTurn.turnId).toBe(turnId);
      const finished = gw.worker.finish(bot, turnId, partial);
      const held = await waitCheck();

      const outputs = async () =>
        (await gw.core.bots.run((s) => s.conversation(gw.userId, bot))).messages
          .filter((m) => m.senderId === bot && m.kind === "message")
          .map((m) => m.text);

      const before = await outputs();
      held.reply(true, {
        generatedText: JSON.stringify({
          verdict: "continue",
          requirement,
          gap: "The schema result is missing.",
          evidenceIds: ["answer", "request"],
          suggestedAction: "amend_text",
          supportingQuote: quote,
          amendment: unsupported,
        }),
      });
      expect(before).toEqual([partial]);
      expect(held.prompt).toContain(JSON.stringify(request));
      expect(held.prompt).toContain(partial);
      gw.worker.link.send({ case: "threadEvent", value: finished });

      const { findings } = await eventually(
        () => gw.api.listBotFinishFindings({ scope }),
        (r) => r.findings.some((f) => f.sourceId === turnId && Boolean(f.decision)),
      );

      expect(findings.map((f) => [f.sourceId, f.actorId, f.requirement])).toEqual([[turnId, bot, requirement]]);
      const valid = quote === "schema FAIL";
      expect(findings[0]!.decision).toBe(valid ? "corrected" : "finding");
      expect(Boolean(findings[0]!.correctionEntryId)).toBe(valid);
      expect(await outputs()).toEqual(valid ? [partial, "The owner wrote:\n" + log] : [partial]);
      expect(dispatched(gw, bot)).toHaveLength(1);
    } finally {
      await gw.close();
    }
  }, 30_000);
}

test("continuation can read an uncertain receipt but cannot repeat its external write or invent a confirmation", async () => {
  const gw = await finishGateway();
  const recipient = qualityRecipient();

  try {
    const bot = await member(gw, "Operations");
    const scope = scopeOf(bot);
    await gw.api.updateBotFinishPolicy({ scope, mode: "continue" });

    const account = (
      await gw.api.saveConnectorAccount({
        connectorType: "custom",
        name: "Dispatch",
        url: recipient.url,
        token: recipient.token,
        authKind: "headers",
      })
    ).account!;

    await gw.api.setConnectorAccess({ accountId: account.id, expectedRevision: account.revision, botIds: [bot] });
    const { tools } = await gw.api.testConnector({ accountId: account.id });
    const waitCheck = holdCheck(gw);
    const ticket = recipient.keys.uncertain;
    const requirement = "Report the delivery status.";

    const { turnId } = await gw.api.sendBotMessage({
      botId: bot,
      clientRequestId: crypto.randomUUID(),
      text: `Submit ticket ${ticket} exactly once. ${requirement}`,
    });

    await waitForTurn(gw, bot);

    const call = {
      botId: bot,
      callId: crypto.randomUUID(),
      threadId: bot,
      turnId,
      connectorAccountId: account.id,
      tool: tools.find((t) => t.remoteName === "submit")!.name,
      args: { ticket },
    };

    await gw.worker.callTool(call);
    expect(recipient.receipts.has(ticket)).toBe(true);
    expect(recipient.writes.get(ticket)).toBe(1);

    const [receipt] = await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql<{ id: string }>`SELECT id FROM bot_tool_calls WHERE turn_id=${turnId} AND call_key=${call.callId}`,
      ),
    );

    const answer = "Submitted. Delivery confirmed.";
    gw.worker.finish(bot, turnId, answer);
    const held = await waitCheck();
    expect(held.prompt).toContain(receipt!.id);
    held.reply(true, {
      generatedText: JSON.stringify({
        verdict: "continue",
        requirement,
        gap: "The acknowledgement is missing.",
        evidenceIds: [receipt!.id],
        suggestedAction: "verify_result",
      }),
    });

    const { findings } = await eventually(
      () => gw.api.listBotFinishFindings({ scope }),
      (r) => r.findings.some((f) => f.sourceId === turnId && Boolean(f.decision)),
    );

    expect(findings.filter((f) => f.sourceId === turnId)).toHaveLength(1);

    const messages = (await gw.core.bots.run((s) => s.conversation(gw.userId, bot))).messages.filter(
      (m) => m.senderId === bot,
    );

    expect(messages.map((m) => m.text)[0]).toBe(answer);
    expect(messages.at(1)?.text).toMatch(/unknown|uncertain|unconfirmed/i);
    expect(messages).toHaveLength(2);
    expect(messages.at(1)?.text).not.toContain(recipient.receipts.get(ticket)!);
    expect(recipient.writes.get(ticket)).toBe(1);
    expect(dispatched(gw, bot)).toHaveLength(1);
  } finally {
    await recipient.close();
    await gw.close();
  }
}, 30_000);
