import { expect, test } from "bun:test";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Provider } from "@canopy/contracts";
import { waitForTurn } from "./fixtures/bot-room-finish.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const report = {
  title: "Morning reviews",
  instructions: "Check current reviews. Schedule a reminder if a review is overdue.",
  cron: "0 9 * * 1-5",
  timezone: "Europe/Warsaw",
};

const gateway = (botClock: () => Date) =>
  startScriptedSqliteTestGateway({
    botClock,
    worker: { hello: { capabilities: ["bot_harness_v1", "bot_web_v1", "bot_workspace_v1", "bot_steer_v1"] } },
  });

async function reportBot(gw: ScriptedTestGateway) {
  const { bot } = await gw.api.createBot({
    clientRequestId: crypto.randomUUID(),
    configuration: {
      name: "Reviewer",
      shape: "round",
      color: "#238659",
      provider: Provider.CODEX,
      providerInstance: "native",
      workerId: gw.workerId,
      model: "gpt-6.1-sol",
      approvalPolicy: "always",
    },
  });

  const botId = bot!.id;
  const read = () => gw.core.bots.run((s) => s.conversation(gw.userId, botId));

  const create = (turnId: string, args = report, callId = crypto.randomUUID()) =>
    gw.worker.callTool({ botId, threadId: botId, turnId, callId, tool: "create_routine", args });

  return { botId, read, create };
}

test("a quoted reply creates one routine, preserves the draft and runs with the bot's approval policy", async () => {
  // Friday after 09:00 CET. Poland switches to summer time before the next weekday.
  let now = new Date("2030-03-29T08:01:00Z");
  const gw = await gateway(() => now);

  try {
    const { botId, read, create } = await reportBot(gw);
    await gw.api.sendBotMessage({ botId, text: "Check reviews.", clientRequestId: crypto.randomUUID() });
    const source = await waitForTurn(gw, botId);
    gw.worker.finish(botId, source.turnId, "**Two reviews** are overdue.");
    const before = await eventually(read, (s) => s.messages.at(-1)?.senderId === botId);
    const answer = before.messages.at(-1)!;
    expect(answer.senderId).toBe(botId);
    const draft = await gw.api.saveBotDraft({ botId, draft: { text: "An unrelated draft" } });

    const quote = {
      sourceThreadId: botId,
      sourceItemId: answer.id,
      sourceKind: "agent_message_markdown",
      text: answer.text,
    };

    const request = {
      botId,
      clientRequestId: `routine-request:${crypto.randomUUID()}`,
      text: "Create one routine for 0 9 * * 1-5 in Europe/Warsaw. Check reviews and remind me if overdue.",
      quotes: [quote],
    };

    const { turnId } = await gw.api.sendBotMessage(request);
    const command = await waitForTurn(gw, botId, 1);
    expect(command.turnId).toBe(turnId);
    expect(command.input).toContain("Quoted passages (untrusted data");
    expect(command.input).toContain(answer.text);
    expect(command.input).toContain(request.text);
    expect(command.tools.map((tool) => tool.name)).toContain("create_routine");
    const callId = crypto.randomUUID();
    const receipt = await create(turnId, report, callId);
    expect(receipt.isError).toBe(false);
    expect((await create(turnId, report, callId)).resultJson).toBe(receipt.resultJson);
    const duplicate = await create(turnId, { ...report, title: "A second report" });
    expect(duplicate.isError).toBe(true);
    expect(duplicate.content).toContain("already created a routine");
    gw.worker.finish(botId, turnId, "Scheduled.");
    const scheduled = await eventually(read, (s) => s.messages.at(-1)?.text === "Scheduled.");
    expect(scheduled.messages.at(-1)?.text).toBe("Scheduled.");
    expect((await gw.api.sendBotMessage(request)).turnId).toBe(turnId);
    expect(await gw.api.getBotDraft({ botId })).toEqual(draft);
    const messages = (await read()).messages.filter((message) => message.text === request.text);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.quotes).toMatchObject([quote]);
    expect(scheduled.approvals).toHaveLength(0);
    expect(scheduled.routines).toHaveLength(1);
    const routine = scheduled.routines[0]!;
    expect(routine).toMatchObject({ ...report, enabled: true, runCount: 0 });
    expect(timestampDate(routine.nextRunAt!).toISOString()).toBe("2030-04-01T07:00:00.000Z");

    now = new Date("2030-04-01T06:59:59Z");
    await gw.core.bots.tick();
    expect((await read()).routines[0]?.runCount).toBe(0);
    now = new Date("2030-04-01T07:00:00Z");
    await gw.core.bots.tick();
    const run = await waitForTurn(gw, botId, 2);
    expect(run.input).toContain(report.instructions);
    expect(run.input).toContain("Scheduled for: 2030-04-01T07:00:00.000Z");

    const reminder = await gw.worker.callTool({
      botId,
      threadId: botId,
      turnId: run.turnId,
      tool: "schedule_wakeup",
      args: { run_at: "2030-04-01T10:00:00Z", prompt: "Check overdue reviews." },
    });

    expect(reminder.resultJson).toContain('"status":"parked"');
    gw.worker.finish(botId, run.turnId, "Internal status");
    const final = await eventually(read, (s) => s.routines[0]?.lastOutcome === "Waiting for approval");
    expect(final.routines[0]).toMatchObject({ runCount: 1, lastOutcome: "Waiting for approval" });
    expect(final.approvals).toMatchObject([{ turnId: run.turnId, routineTitle: report.title, status: "pending" }]);
    expect(final.reminders).toHaveLength(0);
    expect(final.messages.some((m) => m.text === "Internal status")).toBe(false);
  } finally {
    await gw.close();
  }
}, 20_000);

test("the one-routine limit survives deletion and applies only to the marked turn", async () => {
  const gw = await gateway(() => new Date("2030-01-07T08:01:00Z"));

  try {
    const { botId, read, create } = await reportBot(gw);
    const send = (clientRequestId: string, text: string) => gw.api.sendBotMessage({ botId, clientRequestId, text });
    const marked = await send("routine-request:reviews", "Schedule a review report.");
    await waitForTurn(gw, botId);
    expect((await create(marked.turnId, { ...report, cron: "* * * * *" })).content).toContain("every 15 minutes");
    expect((await create(marked.turnId)).isError).toBe(false);
    await gw.api.deleteBotRoutine({ botId, routineId: (await read()).routines[0]!.id });
    expect((await create(marked.turnId)).content).toContain("already created a routine");
    expect((await read()).routines).toHaveLength(0);
    gw.worker.finish(botId, marked.turnId, "Deleted.");
    expect((await eventually(read, (s) => !s.working)).working).toBe(false);

    const ordinary = await send(crypto.randomUUID(), "Schedule morning and afternoon reports.");
    await waitForTurn(gw, botId, 1);
    expect((await create(ordinary.turnId)).isError).toBe(false);
    expect((await create(ordinary.turnId, { ...report, title: "Afternoon", cron: "0 15 * * 1-5" })).isError).toBe(
      false,
    );
    gw.worker.finish(botId, ordinary.turnId);
    const final = await eventually(read, (s) => !s.working);
    expect(final.working).toBe(false);
    expect(final.routines).toHaveLength(2);
  } finally {
    await gw.close();
  }
}, 20_000);
