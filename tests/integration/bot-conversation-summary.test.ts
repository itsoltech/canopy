import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { eventually, failure } from "./support/gateway.ts";
import { harnessBotsFor } from "./support/harness-bots.ts";
import { slackMessengerFixture } from "./support/slack-messenger.ts";

type Fixture = Awaited<ReturnType<typeof harnessBotsFor>>;

type Generate = (prompt: string) => Promise<string | Error> | string | Error;

describe("private bot conversation summaries over gRPC and SQLite", () => {
  let f: Fixture;
  let slack: ReturnType<typeof slackMessengerFixture>;
  let clockOffset = 0;
  let generate: Generate;
  const prompts: string[] = [];

  beforeAll(async () => {
    slack = slackMessengerFixture();
    f = await harnessBotsFor("sqlite", {
      messengerTransport: slack.transport,
      botClock: () => new Date(Date.now() + clockOffset),
    });
    const handle = f.host.handleCommand.bind(f.host);
    f.host.handleCommand = async (command) => {
      if (command.kind.case !== "generateText") return handle(command);
      const prompt = command.kind.value.prompt;
      prompts.push(prompt);
      const reply = await generate(prompt);

      return reply instanceof Error
        ? { commandId: command.commandId, ok: false, errorCode: "GENERATION_FAILED", errorMessage: reply.message }
        : { commandId: command.commandId, ok: true, generatedText: reply };
    };
  }, 30_000);

  afterAll(async () => {
    try {
      await f?.close();
    } finally {
      await slack?.close();
    }
  });

  async function send(botId: string, text: string) {
    const { turnId } = await f.send(botId, text);
    expect((await f.settled(botId)).messages.at(-1)?.text).toBe("FIXTURE_OK");

    return turnId;
  }

  const summarize = (botId: string, requestId = crypto.randomUUID(), signal?: AbortSignal) =>
    f.gw.api.summarizeBotConversation({ botId, requestId }, signal ? { signal } : undefined);

  function lastInput() {
    return f
      .inputs()
      .at(-1)
      ?.parts.map((p) => p.text)
      .join("\n");
  }

  const session = (botId: string) =>
    f.records().findLast((r) => r.event === "turn" && r.home.includes(`/bots/${botId}/`))?.session;

  test("folds dated history across windows, then starts the waiting input after the saved summary", async () => {
    const { id } = await f.add(Provider.CODEX);
    const first = await send(id, "Milestone alder");
    const large = "Backlog item. ".repeat(2000);
    const last = await send(id, `Milestone birch\n${large}\nMilestone cedar`);

    for (const [turn, date] of [
      [first, "2024-01-03"],
      [last, "2024-09-27"],
    ] as const)
      await f.query("UPDATE bot_messages SET created_at=$1 WHERE turn_id=$2", [date + "T12:15:00.000000Z", turn]);
    const oldSession = session(id);
    expect(oldSession).toBeTruthy();

    const release = Promise.withResolvers<void>();
    const start = prompts.length;
    const markers = ["alder", "birch", "cedar"];
    generate = async (prompt) => {
      await release.promise;

      return `Retained milestones: ${markers.filter((m) => prompt.includes(m)).join(", ")}`;
    };

    const requestId = crypto.randomUUID();
    const pending = summarize(id, requestId);
    const after = "Queue the dogwood review";

    try {
      expect(await Promise.race([eventually(async () => prompts.length > start, Boolean), pending])).toBe(true);
      await f.send(id, after);
      expect((await f.read(id)).messages.some((m) => m.text === after)).toBe(true);
    } finally {
      release.resolve();
      await pending;
    }

    const summary = "Retained milestones: alder, birch, cedar";
    expect((await pending).summary).toBe(summary);
    const pages = prompts.slice(start);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]).toContain("2024-01-03");
    expect(pages.join("\n")).toContain("2024-09-27");
    expect(pages[0]).not.toContain("Milestone cedar");
    expect(pages.join("\n")).not.toContain(after);
    expect((await f.settled(id)).messages.map((m) => m.text)).toEqual([summary, after, "FIXTURE_OK"]);
    expect(session(id)).toBeTruthy();
    expect(session(id)).not.toBe(oldSession);
    expect(lastInput()).toContain(summary);
    expect(lastInput()).not.toContain("Backlog item.");
    const calls = prompts.length;
    expect((await summarize(id, requestId)).summary).toBe(summary);
    expect(prompts).toHaveLength(calls);
  }, 30_000);

  test("failed and cancelled generation preserve the transcript and allow the same request to retry", async () => {
    const { id } = await f.add(Provider.CODEX);
    const requestId = crypto.randomUUID();
    await send(id, `Original release decision. ${"Meeting notes. ".repeat(1_000)}`);
    const original = (await f.read(id)).messages;
    const firstAttempt = prompts.length;
    generate = () => (prompts.length === firstAttempt + 1 ? "Partial release summary" : new Error("model unavailable"));
    expect(await failure(summarize(id, requestId))).toContain("could not finish the conversation summary");
    expect(prompts).toHaveLength(firstAttempt + 2);
    expect((await f.read(id)).messages).toEqual(original);

    const release = Promise.withResolvers<string>();
    const start = prompts.length;
    generate = () => release.promise;
    const controller = new AbortController();
    const pending = failure(summarize(id, requestId, controller.signal));

    try {
      expect(await eventually(async () => prompts.length > start, Boolean)).toBe(true);
      controller.abort();
      expect(await pending).toContain("[canceled]");
      // A call can be cancelled after the worker starts inference. Let its successful reply arrive late.
      await send(id, "Input accepted after cancellation");
    } finally {
      release.resolve("Stale result from the cancelled generation");
      await pending;
    }

    const beforeRetry = (await f.read(id)).messages;
    expect(beforeRetry.slice(0, original.length)).toEqual(original);
    expect(beforeRetry.slice(original.length).map((m) => m.text)).toEqual([
      "Input accepted after cancellation",
      "FIXTURE_OK",
    ]);
    generate = () => "Retried the original release decision";
    expect((await summarize(id, requestId)).summary).toBe("Retried the original release decision");
    expect(prompts.at(-1)).toContain("Input accepted after cancellation");
    expect((await f.read(id)).messages.map((m) => m.text)).toEqual(["Retried the original release decision"]);
  }, 30_000);

  async function connectSlack(botId: string) {
    const { account } = await f.gw.api.saveMessengerAccount({
      name: "Summary scopes",
      appToken: "xapp-fixture",
      botToken: "xoxb-fixture",
    });

    await f.gw.api.saveBotMessengerRoute({
      route: {
        botId,
        accountId: account!.id,
        channelIds: ["CGENERAL"],
        userIds: ["UOWNER"],
        mentions: true,
        delivery: "reply",
      },
    });
    f.gw.core.messengers.start();
    expect(
      await eventually(
        async () => (await f.gw.api.listMessengerAccounts({})).accounts.find((a) => a.id === account!.id)?.status,
        (s) => s === "connected",
      ),
    ).toBe("connected");
  }

  async function deliver(text: string, timestamp: string) {
    const replies = slack.sent.length;
    slack.emit(timestamp, `<@UAPP> ${text}`, timestamp);
    expect(await eventually(async () => slack.acknowledged.has(timestamp), Boolean)).toBe(true);
    clockOffset += 4000;
    await f.gw.core.messengers.tick();
    expect(
      await eventually(
        async () => slack.sent.length,
        (n) => n > replies,
      ),
    ).toBe(replies + 1);
  }

  test("the owner summary excludes Slack and stays out of both the next Slack prompt and its native session", async () => {
    const { id } = await f.add(Provider.CODEX);
    await connectSlack(id);
    await deliver("External invoice reference", "100.1");
    await send(id, "Private renewal terms");
    const original = (await f.read(id)).messages;
    expect(original.some((m) => m.text.includes("External invoice reference"))).toBe(true);

    const conversations = await f.query<{ conversation_id: string }>(
      "SELECT conversation_id FROM bot_turns WHERE bot_id=$1 AND conversation_id IS NOT NULL",
      [id],
    );

    const rejected = await failure(
      f.gw.api.summarizeBotConversation({
        botId: id,
        requestId: crypto.randomUUID(),
        conversationId: conversations[0]!.conversation_id,
      }),
    );

    expect(rejected).toContain("Choose a private bot conversation");
    expect((await f.read(id)).messages).toEqual(original);

    const start = prompts.length;
    const summary = "Confidential renewal summary";
    generate = () => summary;
    expect((await summarize(id)).summary).toBe(summary);
    expect(prompts.slice(start).join("\n")).toContain("Private renewal terms");
    expect(prompts.slice(start).join("\n")).not.toContain("External invoice reference");
    const external = original.find((m) => m.text.includes("External invoice reference"))!;
    expect((await f.read(id)).messages).toContainEqual(external);

    await send(id, "Owner follow-up");
    const privateSession = session(id);
    expect(privateSession).toBeTruthy();
    expect(lastInput()).toContain(summary);
    expect(lastInput()).not.toContain("External invoice reference");
    await deliver("Channel follow-up", "100.2");
    expect(session(id)).toBeTruthy();
    expect(session(id)).not.toBe(privateSession);
    const input = lastInput();
    expect(input).toContain("Channel follow-up");
    expect(input).not.toContain(summary);
    expect(input).not.toContain("Owner follow-up");
  }, 30_000);

  test("reset removes a reminder's historical receipt while preserving the scheduled reminder", async () => {
    const { id } = await f.add(Provider.CODEX, f.workerId, "full_auto");

    const { turnId } = await f.tool(id, "schedule_wakeup", {
      prompt: "Check the independent reminder",
      run_at: new Date(Date.now() + 3_600_000).toISOString(),
    });

    await f.settled(id);

    const [reminder] = await f.query<{ id: string }>(
      "SELECT w.id FROM bot_wakeups w JOIN bot_tool_calls c ON c.id=w.id WHERE w.bot_id=$1 AND c.turn_id=$2",
      [id, turnId],
    );

    expect(reminder).toBeDefined();

    const readReceipt = () => f.tool(id, "read_bot_operation", { operation_id: reminder!.id });
    await readReceipt();
    expect((await f.settled(id)).messages.at(-1)?.text).toContain("performed");
    generate = () => "Keep the scheduling preference.";
    await summarize(id);
    await send(id, "What context is still visible?");
    expect(lastInput()).not.toContain(reminder!.id);
    await readReceipt();
    expect((await f.settled(id)).messages.at(-1)?.text).toContain("This operation is unavailable");
    expect(await f.query("SELECT id FROM bot_wakeups WHERE id=$1 AND NOT cancelled", [reminder!.id])).toEqual([
      reminder!,
    ]);
  }, 20_000);

  test("a foreign owner's bot cannot be summarized through the owner RPC", async () => {
    const { id } = await f.add(Provider.CODEX);
    await send(id, "Another owner's record");
    const foreign = crypto.randomUUID();
    await f.query("INSERT INTO users(id,email,display_name,role) VALUES($1,'another@example.test','Another','user')", [
      foreign,
    ]);
    await f.query("UPDATE bots SET owner_user_id=$1 WHERE id=$2", [foreign, id]);
    const start = prompts.length;
    expect(await failure(summarize(id))).toContain("[not_found]");
    expect(prompts).toHaveLength(start);
    expect(await f.query("SELECT text FROM bot_messages WHERE bot_id=$1 ORDER BY seq", [id])).toEqual([
      { text: "Another owner's record" },
      { text: "FIXTURE_OK" },
    ]);
  }, 30_000);
});
