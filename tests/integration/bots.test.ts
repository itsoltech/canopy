import { describe, expect, test } from "bun:test";
import { create, toJson } from "@bufbuild/protobuf";
import { bots, MentionKind, ProfileModelsSchema, Provider, ProviderProfileKind } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { formatBotQuestionAnswers, formatBotQuestionSelection } from "@canopy/domain/bot-chat";
import { GatewayCore } from "@canopy/gateway/core";
import { GatewayStore } from "@canopy/gateway/store";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { BotStore } from "../../apps/gateway/src/bots/store.ts";
import type { ModelInput } from "../../apps/gateway/src/bots/types.ts";
import { eventually, failure } from "./support/gateway.ts";
import { botsSuite, reply, tool, lastInput } from "./support/bots.ts";

describe.skipIf(!dockerAvailable)("gateway bots: durable conversations, exchanges and approvals", () => {
  const { suite, configuration, add, read, settled, send, restart } = botsSuite();

  test("idle preflight is owner-scoped, honors lease deadlines and recovers durable work", async () => {
    await suite.current.bots.stop();
    const poll = (owner = suite.gw.userId) => suite.current.bots.run((s) => s.poll(owner, new Date()));

    try {
      expect(await poll()).toEqual({ ready: false, configured: false });
      const bot = await add("Queue preflight");
      expect(await poll()).toEqual({ ready: false, configured: true });

      const turn = await suite.current.bots.run((s) =>
        s.enqueue(suite.gw.userId, bot.id, "recover", crypto.randomUUID()),
      );

      expect((await poll()).ready).toBe(true);
      expect(await poll(crypto.randomUUID())).toEqual({ ready: false, configured: false });
      await suite.current.bots.run((s) => s.claim(suite.gw.userId));
      expect(await poll()).toEqual({ ready: false, configured: true });

      const lease = (interval: string) =>
        suite.gw.runtime.runPromise(
          Effect.flatMap(
            SqlClient.SqlClient,
            (sql) => sql`UPDATE bot_turns SET lease_until=now()+${interval}::interval WHERE id=${turn}::uuid`,
          ),
        );

      await lease("1.5 seconds");
      const waiting = await poll();
      expect(waiting.ready).toBe(false);
      await lease("-1 second");
      expect((await poll()).ready).toBe(true);
      suite.current.bots.start();
      expect((await settled(bot.id)).messages.at(-1)?.text).toBe("Reply: recover");
      await suite.current.bots.remove(bot.id);
    } finally {
      suite.current.bots.start();
    }
  });

  test("create/list/update and one idempotent conversation stream, hidden from Threads", async () => {
    suite.model = async (i) => reply(`Reply: ${lastInput(i)}`);
    const requestId = Bun.randomUUIDv7();
    const request = { configuration: configuration("First"), clientRequestId: requestId };
    const a = (await suite.gw.api.createBot(request)).bot!;
    expect((await suite.gw.api.createBot(request)).bot!.id).toBe(a.id);
    expect((await suite.gw.api.listBots({})).bots.some((b) => b.id === a.id)).toBe(true);
    const updated = await suite.gw.api.updateBot({ botId: a.id, configuration: configuration("Renamed") });
    expect(updated.bot?.configuration?.name).toBe("Renamed");
    const sendRequest = { botId: a.id, text: "hello", clientRequestId: Bun.randomUUIDv7() };
    const first = await suite.gw.api.sendBotMessage(sendRequest);
    expect((await suite.gw.api.sendBotMessage(sendRequest)).turnId).toBe(first.turnId);
    expect((await settled(a.id)).messages.map((m) => m.text)).toEqual(["hello", "Reply: hello"]);
    await send(a.id, "second");
    expect((await settled(a.id)).messages.at(-1)?.text).toBe("Reply: second");
    expect((await suite.gw.api.listBots({})).bots.find((b) => b.id === a.id)?.lastMessage?.text).toBe("Reply: second");
    const abort = new AbortController();

    for await (const snapshot of suite.gw.api.watchBotConversation({ botId: a.id }, { signal: abort.signal })) {
      expect(snapshot.messages).toHaveLength(4);
      break;
    }

    abort.abort();
    expect((await suite.gw.api.listThreads({})).threads).toHaveLength(0);
    const otherUser = Bun.randomUUIDv7();
    await expect(suite.gw.runtime.runPromise(BotStore.use((s) => s.owned(otherUser, a.id)))).rejects.toThrow();
  });

  test("queued messages retain the preceding reply even when their input was saved earlier", async () => {
    const started = Promise.withResolvers<void>();
    const proceed = Promise.withResolvers<void>();
    const seen: string[][] = [];
    suite.model = async (i) => {
      seen.push(i.messages.map((m) => m.text));

      if (lastInput(i) === "first queued") {
        started.resolve();
        await proceed.promise;
      }

      return reply(`Answer: ${lastInput(i)}`);
    };

    const bot = await add("Queue history");
    await send(bot.id, "first queued");
    await started.promise;
    await send(bot.id, "second queued");
    proceed.resolve();
    await settled(bot.id);
    expect(seen).toEqual([["first queued"], ["first queued", "Answer: first queued", "second queued"]]);
  });

  test("structured bot mentions and quotes are durable, validated and unambiguous to the model", async () => {
    const seen: ModelInput[] = [];
    suite.model = async (input) => {
      seen.push(input);

      return reply("ok");
    };

    const bot = await add("Mention author");
    const target = await add("Kropek");
    const legacyDuplicate = await add("Legacy Kropek");
    // Old data may contain identical names; new creates/updates enforce unique names.
    await suite.gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE bots SET configuration = jsonb_set(configuration, '{name}', '"Kropek"'::jsonb) WHERE id = ${legacyDuplicate.id}::uuid`;
      }),
    );
    const text = "🙂 ask @Kropek how he's doing";

    const mention = {
      kind: MentionKind.BOT,
      name: target.id,
      label: "Kropek",
      start: text.indexOf("@"),
      end: text.indexOf("@") + "@Kropek".length,
    };

    const quotes = [
      {
        text: "Wątek został zarchiwizowany.\nStatus: interrupted",
        comment: "Czy możesz zapytać o ten wynik?",
        sourceItemId: Bun.randomUUIDv7(),
        sourceThreadId: bot.id,
        sourceKind: "agent_message",
      },
    ];

    const request = { botId: bot.id, text, mentions: [mention], quotes, clientRequestId: Bun.randomUUIDv7() };
    const accepted = await suite.gw.api.sendBotMessage(request);
    const stored = (await settled(bot.id)).messages[0]!;
    expect(stored.text).toBe(text);
    expect(stored.quotes[0]?.text).toBe(quotes[0]!.text);
    expect(stored.quotes[0]?.comment).toBe(quotes[0]!.comment);
    expect(stored.quotes[0]?.sourceItemId).toBe(quotes[0]!.sourceItemId);
    expect(stored.mentions.map((m) => [m.kind, m.name, m.label, m.start, m.end])).toEqual([
      [MentionKind.BOT, target.id, "Kropek", mention.start, mention.end],
    ]);
    expect(lastInput(seen[0]!)).toContain(text);
    expect(lastInput(seen[0]!)).toContain(`"Kropek" (bot_id ${target.id})`);
    const quoteData = lastInput(seen[0]!).split("\n")[1]!;
    expect(Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.JsonObject)))(quoteData)).toMatchObject(quotes);
    await send(bot.id, "and now?");
    await settled(bot.id);
    expect(seen[1]!.messages[0]!.text).toContain(`bot_id ${target.id}`);
    expect(seen[1]!.messages[0]!.text).toContain(quotes[0]!.comment);

    const foreign = await add("Foreign");

    const otherUser = await suite.gw.runtime.runPromise(
      GatewayStore.use((s) => s.ensureUser("mentions-other@test.local", "Other")),
    );

    await suite.gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE bots SET owner_user_id = ${otherUser}::uuid WHERE id = ${foreign.id}::uuid`;
      }),
    );

    const invalid = [
      [{ ...mention, name: foreign.id }],
      [{ ...mention, name: Bun.randomUUIDv7() }],
      [{ ...mention, name: bot.id }],
      [{ ...mention, kind: MentionKind.SKILL }],
      [{ ...mention, name: "invalid-id" }],
      [{ ...mention, start: mention.start + 1 }],
      [{ ...mention, end: text.length + 1 }],
      [mention, mention],
      Array.from({ length: 51 }, () => mention),
    ];

    for (const mentions of invalid)
      expect(
        await failure(suite.gw.api.sendBotMessage({ ...request, mentions, clientRequestId: Bun.randomUUIDv7() })),
      ).not.toBe("");
    expect((await read(bot.id)).messages.filter((m) => m.senderId === "user")).toHaveLength(2);

    for (const invalidQuotes of [
      [{ text: " " }],
      [{ text: "x", sourceKind: "unknown" }],
      [{ text: "x".repeat(20_001) }],
      [{ text: "x", comment: "x".repeat(4_001) }],
      Array.from({ length: 21 }, () => ({ text: "x" })),
    ])
      expect(
        await failure(
          suite.gw.api.sendBotMessage({ ...request, quotes: invalidQuotes, clientRequestId: Bun.randomUUIDv7() }),
        ),
      ).not.toBe("");
    await suite.gw.api.sendBotMessage({ botId: bot.id, text: "", quotes, clientRequestId: Bun.randomUUIDv7() });
    const quoteOnly = (await settled(bot.id)).messages.find((m) => m.senderId === "user" && m.text === "");
    expect(quoteOnly?.quotes[0]?.text).toBe(quotes[0]!.text);
    // The displayed name is untrusted input; model context comes from the selected owner's bot.
    await suite.gw.api.sendBotMessage({
      ...request,
      text: "@Spoof",
      mentions: [{ ...mention, label: "Spoof", start: 0, end: 6 }],
      clientRequestId: Bun.randomUUIDv7(),
    });
    expect((await settled(bot.id)).messages.find((m) => m.text === "@Spoof")?.mentions[0]?.label).toBe("Kropek");
    expect(lastInput(seen.at(-1)!)).toContain(`"Kropek" (bot_id ${target.id})`);
    await suite.gw.api.deleteBot({ botId: target.id });
    expect((await suite.gw.api.sendBotMessage(request)).turnId).toBe(accepted.turnId);
    expect(await failure(suite.gw.api.sendBotMessage({ ...request, clientRequestId: Bun.randomUUIDv7() }))).not.toBe(
      "",
    );
  }, 20_000);

  test("gateway restart mid-inference resumes its durable input without duplicate messages", async () => {
    const started = Promise.withResolvers<void>();
    suite.model = async (input) => {
      started.resolve();
      await new Promise<void>((resolve) => input.signal.addEventListener("abort", () => resolve(), { once: true }));
      input.signal.throwIfAborted();

      return reply("unreachable");
    };

    const bot = await add("Restart");
    await send(bot.id, "survive restart");
    await started.promise;
    expect(await read(bot.id)).toMatchObject({
      statusLine: "Typing…",
      chatActivity: bots.BotChatActivity.WORKING,
    });
    await suite.current.bots.stop();
    suite.model = async (i) => reply(`Recovered: ${lastInput(i)}`);
    await restart();
    expect((await settled(bot.id)).messages.map((m) => m.text)).toEqual([
      "survive restart",
      "Recovered: survive restart",
    ]);
  });

  test("bot exchanges enqueue a target reply and a follow-up beyond eight messages", async () => {
    const a = await add("A", { trustedRunPermissions: true });
    const b = await add("B", { trustedRunPermissions: true });
    const permissions: boolean[] = [];
    suite.model = async (i) => {
      if (i.turn?.exchange_id) permissions.push(i.tools.some((entry) => entry.name === "save_skill"));

      if (i.configuration.name === "B") return reply("B says hello");

      if (lastInput(i).startsWith("Message from")) return reply("Received B's reply");

      return i.messages.at(-1)?.role === "tool"
        ? reply("Sent")
        : tool("send_bot_message", { bot_id: b.id, text: "hello B" });
    };

    await send(a.id, "ask B");

    const result = await eventually(
      () => read(a.id),
      (s) => s.messages.some((m) => m.text === "Received B's reply"),
      10_000,
    );

    expect(permissions).toEqual([true, true]);
    expect(result.messages.some((m) => m.text.includes("Message from B"))).toBe(true);
    const exchangeId = result.messages.find((m) => m.exchangeId)!.exchangeId;
    expect((await suite.current.bots.exchange(exchangeId)).some((m) => m.text === "B says hello")).toBe(true);
    await suite.current.bots.run((s) => s.enqueue(suite.gw.userId, a.id, "automated", Bun.randomUUIDv7(), { hops: 7 }));
    expect((await settled(a.id)).working).toBe(false);
    expect((await read(b.id)).messages.filter((m) => m.text.includes("hello B"))).toHaveLength(2);
  }, 20_000);

  test("durable one-shot wakeups deliver once and cancellation prevents a turn", async () => {
    const bot = await add("Reminders");
    suite.model = async (i) =>
      lastInput(i) === "Reminder prompt"
        ? reply("Reminder received")
        : i.messages.at(-1)?.role === "tool"
          ? reply("Scheduled")
          : tool("schedule_wakeup", { run_at: new Date(Date.now() + 1500).toISOString(), prompt: "Reminder prompt" });
    await send(bot.id, "remind me");

    const received = await eventually(
      () => read(bot.id),
      (s) => s.messages.some((m) => m.text === "Reminder received"),
      10_000,
    );

    expect(received.messages.filter((m) => m.text === "Reminder prompt")).toHaveLength(1);
    suite.model = async (i) => {
      const last = i.messages.at(-1);

      if (last?.role === "tool") {
        const result = JSON.parse(last.text) as { schedule_id?: string };

        return result.schedule_id ? tool("cancel_schedule", { schedule_id: result.schedule_id }) : reply("Cancelled");
      }

      return tool("schedule_wakeup", { run_at: new Date(Date.now() + 60_000).toISOString(), prompt: "Must not run" });
    };

    await send(bot.id, "cancel reminder");

    const pending = await eventually(
      () => read(bot.id),
      (s) => s.approvals.some((a) => a.status === "pending"),
    );

    await suite.current.bots.answer(
      create(bots.AnswerBotApprovalRequestSchema, {
        approvalId: pending.approvals.find((a) => a.status === "pending")!.id,
        approve: true,
      }),
    );
    await settled(bot.id);
    const schedules = await suite.current.bots.run((s) => s.wakeups(bot.id));
    expect(schedules.some((s) => s["cancelled"] === true)).toBe(true);
  }, 15_000);

  test("an expired lease cannot commit an old model answer after another gateway takes over", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    suite.model = async () => {
      entered.resolve();
      await release.promise;

      return reply("Stale answer");
    };

    const bot = await add("Fenced");
    await send(bot.id, "take over");
    await entered.promise;
    // The old gateway stalls like one handing over: it keeps its running turn but claims nothing. Otherwise its own
    // 250 ms queue tick can re-claim the expired lease before the competitor ticks, and the turn never settles.
    Object.defineProperty(suite.current.updates, "draining", { value: true, configurable: true });
    await suite.gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE bot_turns SET lease_until = now() - interval '1 second' WHERE bot_id = ${bot.id}::uuid AND status = 'running'`;
      }),
    );

    const competitor = new GatewayCore({
      runtime: suite.gw.runtime,
      userId: suite.gw.userId,
      instanceId: "competitor",
      botModel: async () => reply("New owner answer"),
    });

    try {
      await competitor.bots.tick();
      expect((await settled(bot.id)).messages.at(-1)?.text).toBe("New owner answer");
      release.resolve();
      await suite.current.bots.stop();
      expect((await read(bot.id)).messages.filter((m) => m.senderId === bot.id).map((m) => m.text)).toEqual([
        "New owner answer",
      ]);
    } finally {
      release.resolve();
      await competitor.bots.stop();
      Reflect.deleteProperty(suite.current.updates, "draining");
      suite.current.bots.start();
    }
  }, 15_000);

  test("ListBots carries the newest waiting card for notifications, only to its owner", async () => {
    const bot = await add("Notices");
    suite.model = async (i) =>
      i.turn?.input.startsWith("Continuation of a parked question") || i.messages.at(-1)?.role === "tool"
        ? reply("Thanks")
        : tool("ask_user", { question: "Ship the **release** now?", options: ["Yes", "No"] });
    await send(bot.id, "ask me");

    const listed = await eventually(
      async () => (await suite.gw.api.listBots({})).bots.find((b) => b.id === bot.id),
      (b) => b?.pendingApproval?.status === "pending",
    );

    expect(listed?.pendingApproval).toMatchObject({
      kind: "question",
      prompt: "Ship the **release** now?",
      fields: [],
    });
    const otherUser = Bun.randomUUIDv7();
    expect(await suite.gw.runtime.runPromise(BotStore.use((s) => s.list(otherUser)))).toEqual([]);

    await suite.current.bots.answer(
      create(bots.AnswerBotApprovalRequestSchema, {
        approvalId: listed!.pendingApproval!.id,
        approve: true,
        answer: "Yes",
      }),
    );
    await settled(bot.id);
    expect((await suite.gw.api.listBots({})).bots.find((b) => b.id === bot.id)?.pendingApproval).toBeUndefined();
  });

  test("batched questions persist and one answer continues the task after a gateway restart", async () => {
    const bot = await add("Questions");

    const questions = [
      { question: "Which projects?", options: ["CRM", "Web", "Docs"], multiple: true },
      { question: "When?" },
    ];

    const answer = "1. Which projects?\n- CRM\n- Docs\n- Mobile\n\n2. When?\nAfter the review";
    suite.model = async (i) => {
      if (i.turn?.input.startsWith("Continuation of a parked question")) return reply(i.turn.input);

      return i.messages.at(-1)?.role === "tool" ? reply("Waiting for your answer") : tool("ask_user", { questions });
    };

    await send(bot.id, "question");

    const pending = await eventually(
      () => read(bot.id),
      (s) => s.approvals.some((a) => a.status === "pending"),
    );

    expect(pending.approvals).toHaveLength(1);
    const card = pending.approvals[0]!;
    expect(card).toMatchObject({
      questions: [
        { question: "Which projects?", options: ["CRM", "Web", "Docs"], multiple: true },
        { question: "When?", options: [], multiple: false },
      ],
      prompt: "1. Which projects?\nSelect all that apply.\n- CRM\n- Web\n- Docs\n\n2. When?",
      options: [],
    });
    await settled(bot.id);
    await restart();
    expect((await read(bot.id)).approvals).toEqual([card]);

    const decide = (text: string) =>
      suite.current.bots.answer(
        create(bots.AnswerBotApprovalRequestSchema, { approvalId: card.id, approve: true, answer: text }),
      );

    const submission = formatBotQuestionAnswers(card.questions, [
      formatBotQuestionSelection(card.questions[0]!.options, [2, 0], "Mobile"),
      "After the review",
    ]);

    expect(await decide(submission)).toMatchObject({ status: "approved", answer, questions: card.questions });
    expect((await settled(bot.id)).messages.at(-1)?.text).toContain(`The owner answered: ${answer}`);
    expect(await decide("Late reply")).toMatchObject({ status: "approved", answer, questions: card.questions });
    await send(bot.id, "another question");
    await eventually(
      () => read(bot.id),
      (s) => s.approvals.some((a) => a.status === "pending"),
    );
    await suite.current.bots.interrupt(bot.id);
    expect((await read(bot.id)).working).toBe(false);
    await suite.current.bots.remove(bot.id);
    expect((await suite.current.bots.list()).some((b) => b.id === bot.id)).toBe(false);
  }, 20_000);
  test("malformed question batches return a tool error without creating a card", async () => {
    const bot = await add("Question validation");
    const q = { question: "When?" };

    const calls = [
      { questions: [] },
      { questions: Array.from({ length: 5 }, () => q) },
      { questions: [{ question: " " }] },
      { questions: [{ ...q, multiple: true, options: [] }] },
      { questions: [{ ...q, multiple: "true", options: ["Today"] }] },
      { questions: [{ question: "a".repeat(2001) }] },
      { questions: [{ ...q, options: ["a".repeat(201)] }] },
      { questions: [{ ...q, options: ["a", "b", "c", "d", "e", "f", "g"] }] },
      { questions: [{ ...q, options: [" "] }] },
      { questions: [{ ...q, options: [3] }] },
      { questions: [{ ...q, options: ["today", " today "] }] },
      { question: "Which?", questions: [q] },
      { options: ["today"], questions: [q] },
    ].map((args, index) => ({ id: String(index), name: "ask_user", arguments: args }));

    suite.model = async (input) => {
      if (input.messages.at(-1)?.role !== "tool") return { text: "", calls };
      const errors = input.messages.filter((m) => m.role === "tool").map((m) => m.text);

      return reply(errors.join("\n"));
    };

    await send(bot.id, "Ask for input");
    const snapshot = await settled(bot.id);
    expect(snapshot.approvals).toHaveLength(0);
    const errors = snapshot.messages.at(-1)?.text.split("\n") ?? [];
    expect(errors).toHaveLength(calls.length);

    for (const error of errors) expect(error).toMatch(/^\{"error":"(?:Use |Option labels)/);
  });

  test("harness aliases stay intact; failed replies are marked and can be retried", async () => {
    await suite.gw.api.saveProviderInstance({
      harness: Provider.CLAUDE,
      id: "bots-claude",
      label: "Claude proxy",
      create: true,
      kind: ProviderProfileKind.CLIPROXYAPI,
      baseUrl: "http://127.0.0.1:1",
      apiKey: "fixture",
      allWorkers: true,
    });

    const catalog = create(ProfileModelsSchema, {
      provider: Provider.CLAUDE,
      profileId: "bots-claude",
      models: [{ id: "default", resolvedModel: "claude-opus-5-5", isDefault: true }, { id: "claude-sonnet-5-5" }],
    });

    await suite.gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        // A worker of its own: the connected scripted worker replaces its catalog on every config push.
        const workerId = Bun.randomUUIDv7();
        yield* sql`INSERT INTO workers (id, name, credential_hash) VALUES (${workerId}::uuid, 'catalog only', 'unused')`;
        yield* sql`INSERT INTO worker_model_catalogs (worker_id, config_version, profiles) VALUES (${workerId}::uuid, 1, ${JSON.stringify([toJson(ProfileModelsSchema, catalog)])}::jsonb)`;
      }),
    );
    const claude = { provider: Provider.CLAUDE, providerInstance: "bots-claude" };
    const saved = await add("Aliased", { ...claude, model: "default" });
    expect(saved.configuration?.model).toBe("default");

    const create_ = (name: string, model: string) =>
      suite.current.bots.create(
        create(bots.CreateBotRequestSchema, {
          configuration: configuration(name, { ...claude, model }),
          clientRequestId: Bun.randomUUIDv7(),
        }),
      );

    await expect(create_("Unresolved", "sonnet")).rejects.toThrow(/matching model/);
    await expect(create_("Unknown", "claude-missing")).rejects.toThrow(/matching model/);
    expect(
      (
        await suite.gw.api.updateBot({
          botId: saved.id,
          configuration: configuration("Aliased", { ...claude, model: "default" }),
        })
      ).bot?.configuration?.model,
    ).toBe("default");

    // The official harness resolves its own aliases, including definitions saved before migration.
    await suite.gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE bots SET configuration = jsonb_set(configuration, '{model}', '"default"') WHERE id = ${saved.id}::uuid`;
      }),
    );
    const models: string[] = [];
    let fail = true;
    suite.model = async (i) => {
      models.push(i.configuration.model);

      if (fail) throw new Error("HARNESS_ERROR");

      return reply("Back again");
    };

    await send(saved.id, "hello alias");
    const failed = await settled(saved.id);
    expect(models).toEqual(["default"]);
    expect(failed.messages.at(-1)).toMatchObject({ failed: true, text: "Bot could not finish this turn" });
    expect((await suite.current.bots.list()).find((b) => b.id === saved.id)?.lastMessage?.failed).toBe(true);
    fail = false;
    await suite.gw.api.retryBot({ botId: saved.id });

    const retried = await eventually(
      () => read(saved.id),
      (s) => s.messages.at(-1)?.text === "Back again",
      10_000,
    );

    expect(retried.messages.map((m) => [m.text, m.failed])).toEqual([
      ["hello alias", false],
      ["Back again", false],
    ]);
    await expect(suite.current.bots.retry(saved.id)).rejects.toThrow(/failed/);
  }, 20_000);
  test("an edited approval card runs nothing and hands the user's version back to the model", async () => {
    const bot = await add("Editor");
    suite.model = async (i) =>
      i.messages.at(-1)?.role === "tool"
        ? reply(i.messages.at(-1)!.text)
        : tool("archive_thread", { thread_id: Bun.randomUUIDv7() });
    await send(bot.id, "archive it");

    const pending = await eventually(
      () => read(bot.id),
      (s) => s.approvals.some((a) => a.status === "pending"),
    );

    expect(pending.approvals[0]!.prompt).toStartWith("Needs approval");
    await suite.current.bots.answer(
      create(bots.AnswerBotApprovalRequestSchema, {
        approvalId: pending.approvals[0]!.id,
        approve: false,
        answer: "Archive the other thread instead",
      }),
    );
    const result = JSON.parse((await settled(bot.id)).messages.at(-1)!.text) as { status: string; edited: string };
    expect(result).toMatchObject({ status: "changes_requested", edited: "Archive the other thread instead" });
  }, 15_000);

  async function archiveFixture(title: string, parentThreadId = "") {
    return (
      await suite.gw.api.createThread({
        title,
        parentThreadId,
        projectId: suite.projectId,
        workspaceId: suite.workspaceId,
        provider: Provider.CODEX,
      })
    ).thread!;
  }

  async function requestArchive(botId: string, threadIds: string[]) {
    suite.model = async (input) =>
      input.messages.at(-1)?.role === "tool"
        ? reply(input.messages.at(-1)!.text)
        : tool("archive_threads", { thread_ids: threadIds });
    await send(botId, "Archive these threads");

    return eventually(
      () => read(botId),
      (s) => s.approvals.some((a) => a.status === "pending"),
    );
  }

  async function expectArchived(threadIds: string[], archived: boolean) {
    const threads = await Promise.all(threadIds.map((threadId) => suite.gw.api.getThread({ threadId })));

    expect(threads.map(({ thread }) => Boolean(thread?.archivedAt))).toEqual(threadIds.map(() => archived));
    expect(threads.every(({ thread }) => thread !== undefined)).toBe(true);
  }

  test("one approval covers the exact archive list even in full auto", async () => {
    const bot = await add("Bulk archive", { approvalPolicy: "full_auto" });
    const main = await archiveFixture("Review one");
    const side = await archiveFixture("Review one follow-up", main.id);
    const other = await archiveFixture("Review two");
    const excluded = await archiveFixture("Leave active");
    const targets = [main, side, other];
    const ids = targets.map((t) => t.id);
    const first = await requestArchive(bot.id, ids);

    expect(first.approvals).toHaveLength(1);
    const card = first.approvals[0]!;
    expect(card.ruleOptions).toEqual([]);
    expect(card.prompt).toStartWith("Needs approval · Archive 3 threads\n");
    expect(card.fields[0]?.label).toBe("Threads");
    expect(card.fields[0]?.value.split("\n").sort()).toEqual(targets.map((t) => `- “${t.title}” (${t.id})`).sort());
    await expectArchived(ids, false);
    await suite.current.bots.answer(
      create(bots.AnswerBotApprovalRequestSchema, { approvalId: card.id, approve: false }),
    );
    expect((await settled(bot.id)).approvals[0]?.status).toBe("discarded");
    await expectArchived(ids, false);

    const next = (await requestArchive(bot.id, ids)).approvals.filter((a) => a.status === "pending");
    expect(next).toHaveLength(1);
    expect(next[0]?.id).not.toBe(card.id);
    await suite.gw.api.answerBotApproval({ approvalId: next[0]!.id, approve: true });
    expect((await settled(bot.id)).messages.at(-1)?.text).toContain('"archived":true');
    await expectArchived(ids, true);
    await expectArchived([excluded.id], false);
  }, 20_000);

  test("an approved list cannot grow through a new side thread", async () => {
    const bot = await add("Changed archive scope");
    const first = await archiveFixture("First selected");
    const second = await archiveFixture("Second selected");
    const card = (await requestArchive(bot.id, [first.id, second.id])).approvals[0]!;
    const added = await archiveFixture("Added while waiting", second.id);

    await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: true });
    expect((await settled(bot.id)).messages.at(-1)?.text).toContain("missing active side threads");
    await expectArchived([first.id, second.id, added.id], false);
  }, 15_000);

  test("archiving a selected thread elsewhere invalidates the pending batch", async () => {
    const bot = await add("Unavailable archive target");
    const first = await archiveFixture("First available");
    const second = await archiveFixture("Soon archived");
    const card = (await requestArchive(bot.id, [first.id, second.id])).approvals[0]!;
    await suite.gw.api.setThreadArchived({ threadId: second.id, archived: true });
    await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: true });

    expect((await settled(bot.id)).messages.at(-1)?.text).toContain("selected threads are unavailable");
    await expectArchived([first.id], false);
    await expectArchived([second.id], true);
  }, 15_000);

  test("a side thread restoring during execution invalidates the approved list atomically", async () => {
    const bot = await add("Concurrent side restore");
    const first = await archiveFixture("First in batch");
    const main = await archiveFixture("Main in batch");
    const side = await archiveFixture("Archived side to restore", main.id);
    const { api, runtime, userId } = suite.gw;
    await api.setThreadArchived({ threadId: side.id, archived: true });
    const card = (await requestArchive(bot.id, [first.id, main.id])).approvals[0]!;
    const restored = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();

    const restoring = runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* GatewayStore.use((s) => s.setThreadArchived(userId, side.id, false));
            restored.resolve((yield* sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`)[0]!.pid);
            yield* Effect.promise(() => release.promise);
          }),
        ),
      ),
    );

    void restoring.catch(restored.reject);

    try {
      const pid = await restored.promise;
      await api.answerBotApproval({ approvalId: card.id, approve: true });

      const waiting = await eventually(
        () =>
          runtime.runPromise(
            SqlClient.SqlClient.use(
              (sql) =>
                sql`SELECT pid FROM pg_stat_activity WHERE datname = current_database()
                AND ${pid}::integer = ANY(pg_blocking_pids(pid)) AND strpos(query, 'FOR NO KEY UPDATE') > 0
                AND strpos(query, 'parent_thread_id') > 0`,
            ),
          ),
        (rows) => rows.length > 0,
      );

      expect(waiting).not.toHaveLength(0);
    } finally {
      release.resolve();
      await restoring;
      await settled(bot.id);
    }

    expect((await read(bot.id)).messages.at(-1)?.text).toContain("missing active side threads");
    await expectArchived([first.id, main.id, side.id], false);
  }, 20_000);
});
