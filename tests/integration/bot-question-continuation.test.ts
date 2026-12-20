import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Provider, type RunBotTurn } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { SqlClient } from "effect/sql";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const options = {
  worker: { hello: { capabilities: ["bot_harness_v1", "bot_web_v1", "bot_workspace_v1", "bot_steer_v1"] } },
};

async function createBot(gw: ScriptedTestGateway) {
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

  return bot!.id;
}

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

async function ask(
  gw: ScriptedTestGateway,
  botId: string,
  original: string,
  args: { question: string; options?: string[] },
) {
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
    args,
    expiresAt: new Date(Date.now() + 10_000),
  });

  expect(result).toMatchObject({ isError: false, resultJson: expect.stringContaining('"status":"parked"') });

  return turnId;
}

test("a private bot question outlives its tool deadline and continues once after a gateway restart", async () => {
  const file = join(tempDir("canopy-bot-question-"), "gateway.sqlite");
  const key = randomBytes(32);

  let gw = await openScriptedSqliteTestGateway(file, key, options);

  const read = (botId: string) => gw.core.bots.run((s) => s.conversation(gw.userId, botId));

  const query = <Row extends object>(statement: string, params: string[]) =>
    gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<Row>(statement, params)));

  try {
    const botId = await createBot(gw);

    const page = async (cursor = "", beforeSeq = 0n) => {
      for await (const chat of gw.api.watchBotConversation(
        { botId, incremental: true, omitRoutineActivity: true, cursor, beforeSeq, pageSize: 1 },
        { timeoutMs: 5000 },
      ))
        return chat;
      throw new Error("Missing bot conversation");
    };

    const original = "Prepare the release notes.";
    const turnId = await ask(gw, botId, original, { question: "Which release?" });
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
    const pending = await page();
    expect(pending.approvals.find((a) => a.id === card!.id)).toMatchObject({ status: "pending" });

    const answer = { approvalId: card!.id, approve: true, answer: "The stable release" };
    await gw.api.answerBotApproval(answer);
    await gw.api.answerBotApproval(answer);
    const continued = await workerTurn(gw, botId, turnId);

    expect(continued?.input).toContain("The owner answered: The stable release");
    expect(continued?.input).toContain("Original request from that turn:\n" + original);
    const delta = await page(pending.cursor);
    expect(delta.delta).toBe(true);
    const event = delta.messages.find((m) => m.senderId === "system");
    expect(event).toMatchObject({ kind: "event", recipientId: botId, answeredQuestionId: card!.id });
    gw.worker.finish(botId, continued!.turnId, "Continuing the release notes.");
    await eventually(
      () => read(botId),
      (state) => !state.working,
    );
    expect(
      await query("SELECT status FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE 'parked:%'", [botId]),
    ).toEqual([{ status: "completed" }]);
    const latest = await page();
    expect(latest.messages[0]).toMatchObject({ senderId: botId, answeredQuestionId: "" });
    const history = await page(latest.cursor, latest.historyBeforeSeq);
    expect(history.messages).toMatchObject([{ id: event!.id, answeredQuestionId: card!.id }]);
  } finally {
    await gw.close();
  }
}, 25_000);

test("an early answer to a private parked question follows the asking turn's final message", async () => {
  const gw = await startScriptedSqliteTestGateway(options);

  try {
    const botId = await createBot(gw);
    const read = () => gw.core.bots.run((s) => s.conversation(gw.userId, botId));

    const turnId = await ask(gw, botId, "Check my build.", {
      question: "Which computer?",
      options: ["Office", "Laptop"],
    });

    const [card] = (await read()).approvals;
    const answer = { approvalId: card!.id, approve: true, answer: "Laptop" };
    await gw.api.answerBotApproval(answer);
    await gw.api.answerBotApproval(answer);

    const queued = await gw.core.bots.run((s) => s.conversation(gw.userId, botId, ""));
    expect(queued.approvals).toMatchObject([{ id: card!.id, status: "approved", answer: "Laptop" }]);
    expect(queued.messages.some((m) => m.answeredQuestionId === card!.id)).toBe(false);

    const note = "I found a failed build. Waiting for your choice of computer.";
    gw.worker.finish(botId, turnId, note);
    const continued = await workerTurn(gw, botId, turnId);
    expect(continued?.input).toContain("The owner answered: Laptop");
    expect(continued?.input).toContain(note);
    const delta = await gw.core.bots.run((s) => s.conversation(gw.userId, botId, queued.cursor));
    expect(delta.delta).toBe(true);
    expect(delta.messages.slice(-2)).toMatchObject([
      { senderId: botId, text: note },
      { senderId: "system", answeredQuestionId: card!.id },
    ]);
    expect(delta.messages.at(-1)?.text).not.toContain(note);
    gw.worker.finish(botId, continued!.turnId, "Checked the laptop.");

    const chat = await eventually(read, (state) => !state.working);
    expect(chat.working).toBe(false);
    expect(chat.messages.slice(1)).toMatchObject([
      { senderId: botId, text: note },
      { senderId: "system", answeredQuestionId: card!.id },
      { senderId: botId, text: "Checked the laptop." },
    ]);
  } finally {
    await gw.close();
  }
}, 25_000);

test("stopping the asking turn still publishes its queued private answer", async () => {
  const gw = await startScriptedSqliteTestGateway(options);

  try {
    const botId = await createBot(gw);
    const read = () => gw.core.bots.run((s) => s.conversation(gw.userId, botId));
    const turnId = await ask(gw, botId, "Check my build.", { question: "Which computer?" });
    const [card] = (await read()).approvals;
    await gw.api.answerBotApproval({ approvalId: card!.id, approve: true, answer: "Laptop" });
    await gw.api.interruptBot({ botId });

    const continued = await workerTurn(gw, botId, turnId);
    expect(continued?.input).toContain("The owner answered: Laptop");
    expect((await read()).messages.slice(-2)).toMatchObject([
      { text: "Stopped by you" },
      { senderId: "system", answeredQuestionId: card!.id },
    ]);
    gw.worker.finish(botId, continued!.turnId, "Checked the laptop.");
    expect((await eventually(read, (state) => !state.working)).working).toBe(false);
  } finally {
    await gw.close();
  }
}, 25_000);

test("archiving before the asking turn finishes keeps the answer but cancels its continuation", async () => {
  const gw = await startScriptedSqliteTestGateway(options);

  try {
    const botId = await createBot(gw);
    const read = () => gw.core.bots.run((s) => s.conversation(gw.userId, botId));
    const turnId = await ask(gw, botId, "Check my build.", { question: "Which computer?" });
    const [card] = (await read()).approvals;
    await gw.api.answerBotApproval({ approvalId: card!.id, approve: true, answer: "Laptop" });
    await gw.api.archiveBot({ botId });
    await gw.api.unarchiveBot({ botId });

    const next = await gw.api.sendBotMessage({ botId, clientRequestId: crypto.randomUUID(), text: "New topic" });
    const command = await workerTurn(gw, botId, turnId);
    expect(command?.turnId).toBe(next.turnId);
    gw.worker.finish(botId, next.turnId, "Ready.");
    const chat = await eventually(read, (state) => !state.working);
    expect(chat.working).toBe(false);
    expect(chat.approvals).toMatchObject([{ id: card!.id, status: "approved", answer: "Laptop" }]);
    expect(chat.messages.some((m) => m.answeredQuestionId === card!.id)).toBe(false);
  } finally {
    await gw.close();
  }
}, 25_000);
