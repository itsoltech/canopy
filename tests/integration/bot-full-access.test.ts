import { describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { bots, Provider, ui } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Predicate, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { botPlatform } from "../../apps/gateway/src/bots/index.ts";
import { PLATFORM_TOOLS } from "../../apps/gateway/src/bots/policy.ts";
import { BotStore } from "../../apps/gateway/src/bots/store.ts";
import { coreBotPlatformHost } from "../../apps/gateway/src/core/core-bots-host.ts";
import { MessengerStore } from "../../apps/gateway/src/messengers/store.ts";
import { SLACK_SUBSCRIPTION_POST_TOOL } from "../../apps/gateway/src/messengers/direct-slack-post.ts";
import { eventually } from "./support/gateway.ts";
import { botsSuite, lastInput, reply, tool } from "./support/bots.ts";

describe("bot full access approval policy through gateway", () => {
  const slackPosts: string[] = [];

  const CreatedBotResult = Schema.decodeUnknownSync(
    Schema.fromJsonString(Schema.Struct({ id: Schema.String, name: Schema.String })),
  );

  const messengerTransport = {
    fetch: async (_input: string | URL | Request, init?: RequestInit) => {
      slackPosts.push(Predicate.isString(init?.body) ? init.body : "");

      return Response.json({ ok: true, channel: "C01FULLACCESS", ts: "1700000000.000100" });
    },
  };

  const { suite, add, read, settled, send } = botsSuite({ database: "sqlite", messengerTransport });

  const pending = async (id: string) =>
    (
      await eventually(
        () => read(id),
        (s) => s.approvals.some((a) => a.status === "pending"),
        10_000,
      )
    ).approvals.find((a) => a.status === "pending")!;

  const useTool = (name: string, args: JsonObject = {}, onResult?: (result: string) => void) => {
    suite.model = async (input) => {
      const last = input.messages.at(-1);

      if (last?.role === "tool") {
        onResult?.(last.text);

        return reply("Done");
      }

      if (lastInput(input).startsWith("Thread ") || lastInput(input).startsWith("Message from")) return reply("Done");

      return tool(name, args);
    };
  };

  const createThread = async (title: string) =>
    (
      await suite.gw.api.createThread({
        projectId: suite.projectId,
        workspaceId: suite.workspaceId,
        provider: Provider.CODEX,
        title,
        clientRequestId: Bun.randomUUIDv7(),
      })
    ).thread!;

  const setPolicy = async (botId: string, approvalPolicy: string) => {
    const current = (await suite.gw.api.getBot({ botId })).bot!;

    return (
      await suite.gw.api.updateBot({
        botId,
        configuration: create(bots.BotConfigurationSchema, {
          ...current.configuration!,
          approvalPolicy,
          projectScope: undefined,
          trustedRunPermissions: undefined,
        }),
      })
    ).bot!;
  };

  test("full_access runs protected platform tools, posts, triggers and MCP writes without cards", async () => {
    const bot = await add("Autonomous bot", { approvalPolicy: "full_access", mcpServerIds: [suite.serverId] });
    const userThread = await createThread("User thread to archive");
    const batchA = await createThread("Batch archive A");
    const batchB = await createThread("Batch archive B");
    const doomed = await createThread("Thread to delete");

    // 1. Archive a thread NOT created by this bot.
    useTool("archive_thread", { thread_id: userThread.id });
    await send(bot.id, "Archive the user thread");
    let chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    expect((await suite.gw.api.getThread({ threadId: userThread.id })).thread!.status).toBe("archived");

    // 2. Bulk archive threads without a card.
    useTool("archive_threads", { thread_ids: [batchA.id, batchB.id] });
    await send(bot.id, "Archive both threads");
    chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    expect((await suite.gw.api.getThread({ threadId: batchA.id })).thread!.status).toBe("archived");
    expect((await suite.gw.api.getThread({ threadId: batchB.id })).thread!.status).toBe("archived");

    // 3. Delete a thread without a card.
    useTool("delete_thread", { thread_id: doomed.id });
    await send(bot.id, "Delete the doomed thread");
    chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    await expect(suite.gw.api.getThread({ threadId: doomed.id })).rejects.toThrow();

    // 4. Change a Canopy appearance preference without a card.
    const beforeSettings = (await suite.gw.api.getSettings({})).user!;
    useTool("set_canopy_preference", {
      setting_id: "appearance.color_scheme",
      value: "dark",
      expected_version: String(beforeSettings.version),
    });
    await send(bot.id, "Use dark color scheme");
    chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    expect((await suite.gw.api.getSettings({})).user!.appearance?.colorScheme).toBe(ui.ColorScheme.DARK);

    // 5. Update own model without a card.
    useTool("update_self", { model: "gpt-6.1-sol", effort: "high" });
    await send(bot.id, "Use high effort");
    chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    expect((await suite.gw.api.getBot({ botId: bot.id })).bot!.configuration!.effort).toBe("high");

    // 6. Create a bot without a card — child defaults to safe, never inherits full_access.
    let createdResult = "";
    useTool("create_bot", { name: "Spawned helper", instructions: "Help with triage." }, (r) => (createdResult = r));
    await send(bot.id, "Create a helper bot");
    chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    const created = CreatedBotResult(createdResult);
    expect(created.name).toBe("Spawned helper");
    const child = (await suite.gw.api.getBot({ botId: created.id })).bot!;
    expect(child.configuration!.approvalPolicy).toBe("safe");

    // 7. Create an unestimated event trigger (requires approval even in full_auto) without a card.
    useTool("create_trigger", {
      title: "Watch habit suggestions",
      instructions: "Notify when a habit suggestion is ready.",
      event: "habit.suggested",
      filter: { scope: { project: [suite.projectId] } },
    });
    await send(bot.id, "Set up a habit trigger");
    chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    expect(chat.triggers.some((t) => t.title === "Watch habit suggestions")).toBe(true);

    // 8. Direct subscribed Slack post without a card.
    const account = await suite.gw.runtime.runPromise(
      MessengerStore.use((s) =>
        s.saveAccount(suite.gw.userId, {
          name: "Full access Slack",
          externalId: "TFULL",
          appToken: "xapp-fixture",
          botToken: "xoxb-fixture",
        }),
      ),
    );

    await suite.gw.runtime.runPromise(
      MessengerStore.use((s) =>
        s.saveRoute(suite.gw.userId, {
          botId: bot.id,
          accountId: account.id,
          channelIds: ["C01FULLACCESS"],
          userIds: ["UOWNER"],
          directMessages: false,
          mentions: true,
          observe: false,
          delivery: "reply",
          instructions: "Post updates.",
        }),
      ),
    );

    const postsBefore = slackPosts.length;
    useTool(SLACK_SUBSCRIPTION_POST_TOOL, {
      account_id: account.id,
      channel: "C01FULLACCESS",
      message: "Shipped without prompting.",
    });
    await send(bot.id, "Post the update to Slack");
    chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    expect(slackPosts.length).toBe(postsBefore + 1);

    // 9. Remote MCP write runs without a card.
    const writesBefore = suite.writes;
    suite.model = async (input) =>
      input.messages.at(-1)?.role === "tool"
        ? reply("Done")
        : tool(input.tools.find((t) => t.serverId === suite.serverId)!.name, { text: "Direct write" });
    await send(bot.id, "Write to Notion");
    chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    expect(suite.writes).toBe(writesBefore + 1);
  }, 30_000);

  test("ask_user still asks the owner under full_access", async () => {
    const bot = await add("Questioning bot", { approvalPolicy: "full_access" });
    let answerResult = "";
    suite.model = async (input) => {
      if (input.turn?.input.startsWith("Continuation of a parked question")) {
        answerResult = input.turn.input;

        return reply("Done");
      }

      return input.messages.at(-1)?.role === "tool"
        ? reply("Waiting for your answer")
        : tool("ask_user", { question: "Which release?", options: ["Beta", "Stable"] });
    };

    await send(bot.id, "Release it");
    const card = await pending(bot.id);
    expect(card.kind).toBe("question");
    await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: true, answer: "Stable" });
    await settled(bot.id);
    expect(answerResult).toContain("The owner answered: Stable");
  }, 15_000);

  test("the owner can review every pending bot card and concurrent answers resume a parked question once", async () => {
    const { api, runtime } = suite.gw;
    const { id: botId } = await add("Pending questions", { approvalPolicy: "full_access" });
    const requests = async () => (await api.getBot({ botId, includePendingApprovals: true })).pendingApprovals;
    suite.model = async (input) => {
      if (input.turn?.input.startsWith("Continuation of a parked question")) return reply("Resumed");

      return input.messages.at(-1)?.role === "tool"
        ? reply("Waiting")
        : tool("ask_user", { question: lastInput(input), options: ["Yes", "No"] });
    };

    await send(botId, "Publish today?");
    const first = await pending(botId);
    await settled(botId);
    await send(botId, "Include the appendix?");
    const cards = (await settled(botId)).approvals;
    expect(cards).toHaveLength(2);
    expect((await api.getBot({ botId })).pendingApprovals).toBeUndefined();
    await expect(
      runtime.runPromise(BotStore.use((store) => store.botWithPendingApprovals(Bun.randomUUIDv7(), botId))),
    ).rejects.toThrow("bot not found");
    expect((await requests())?.approvals).toMatchObject([
      { id: first.id, prompt: "Publish today?", options: ["Yes", "No"], parked: true },
      { prompt: "Include the appendix?", status: "pending" },
    ]);

    const answer = (value: string) =>
      api.answerBotApproval({
        approvalId: first.id,
        botApprovalsOnly: true,
        approve: true,
        answer: value,
      });

    const [a, b] = await Promise.all([answer("Yes"), answer("No")]);

    if (!a.approval || !b.approval) throw new Error("Both clients must receive the saved decision");
    expect(a.approval.status).toBe("approved");
    expect(["Yes", "No"]).toContain(a.approval.answer);
    expect(b.approval).toMatchObject({ id: first.id, status: "approved", answer: a.approval.answer });
    expect((await settled(botId)).messages.filter((message) => message.text === "Resumed")).toHaveLength(1);
    expect((await requests())?.approvals.map((card) => card.id)).toEqual([cards[1]!.id]);
    await api.answerBotApproval({ approvalId: cards[1]!.id, botApprovalsOnly: true, approve: false });
    const chat = await settled(botId);
    expect(chat.messages.filter((m) => m.senderId === "system").map((m) => m.answeredQuestionId)).toEqual([
      first.id,
      "",
    ]);
    expect((await requests())?.approvals).toEqual([]);
  }, 15_000);

  test("bots cannot set approval_policy to full_access through update_self or create_bot", async () => {
    const bot = await add("Escalation test", { approvalPolicy: "full_access" });

    let selfResult = "";
    useTool("update_self", { approval_policy: "full_access" }, (r) => (selfResult = r));
    await send(bot.id, "Set yourself to full access");
    await settled(bot.id);
    expect(selfResult).toContain("error");

    let createResult = "";
    useTool("create_bot", { name: "Forbidden full access child", approval_policy: "full_access" }, (r) => {
      createResult = r;
    });
    await send(bot.id, "Create a full access bot");
    await settled(bot.id);
    expect(createResult).toContain("error");
    expect(
      (await suite.gw.api.listBots({})).bots.some((b) => b.configuration?.name === "Forbidden full access child"),
    ).toBe(false);
  }, 15_000);

  test("switching to full_access leaves pending cards pending and honors their decision", async () => {
    const bot = await add("Pending card bot", { approvalPolicy: "safe" });
    const target = await createThread("Protected by pending card");

    useTool("delete_thread", { thread_id: target.id });
    await send(bot.id, "Delete that thread");
    const card = await pending(bot.id);

    await setPolicy(bot.id, "full_access");
    const afterSwitch = await read(bot.id);
    expect(afterSwitch.approvals.find((a) => a.id === card.id)?.status).toBe("pending");
    expect((await suite.gw.api.getThread({ threadId: target.id })).thread!.id).toBe(target.id);

    await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: false });
    await settled(bot.id);
    expect((await suite.gw.api.getThread({ threadId: target.id })).thread!.id).toBe(target.id);
  }, 15_000);

  test("parked background card stays governed by its decision after switching to full_access", async () => {
    const bot = await add("Parked routine bot", { approvalPolicy: "safe" });

    useTool("create_routine", {
      title: "Nightly check",
      instructions: "Propose a bot.",
      cron: "0 9 * * *",
      timezone: "UTC",
    });
    await send(bot.id, "Create a routine");
    const withRoutine = await settled(bot.id);
    const routineId = withRoutine.routines[0]!.id;

    useTool("create_bot", { name: "Parked child", instructions: "From routine." });
    await suite.gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE bot_routines SET next_run_at = '2000-01-01T00:00:00.000000Z' WHERE id = ${routineId}`,
      ),
    );
    await suite.gw.runtime.runPromise(BotStore.use((s) => s.deliverRoutines(suite.gw.userId, new Date())));
    const parked = await pending(bot.id);
    expect(parked.parked).toBe(true);

    await setPolicy(bot.id, "full_access");
    expect((await read(bot.id)).approvals.find((a) => a.id === parked.id)?.status).toBe("pending");

    let continuationPrompt = "";
    suite.model = async (input) => {
      continuationPrompt = lastInput(input);

      return reply("Noted.");
    };

    await suite.gw.api.answerBotApproval({ approvalId: parked.id, approve: false });
    await eventually(
      async () => continuationPrompt,
      (text) => text.includes("The owner declined it."),
      10_000,
    );
    await settled(bot.id);
    expect((await suite.gw.api.listBots({})).bots.some((b) => b.configuration?.name === "Parked child")).toBe(false);
  }, 20_000);

  test("concurrent downgrade from full_access fails closed inside execution transactions", async () => {
    const bot = await add("Race bot", { approvalPolicy: "full_access" });
    const target = await createThread("Race target");
    const settingsBefore = (await suite.gw.api.getSettings({})).user!;

    // Stop the bot loop so we can claim a turn directly and simulate a downgrade racing execution admission.
    await suite.current.bots.stop();

    try {
      const turnId = await suite.gw.runtime.runPromise(
        BotStore.use((s) => s.enqueue(suite.gw.userId, bot.id, "Run protected tools", Bun.randomUUIDv7())),
      );

      const claimed = (await suite.gw.runtime.runPromise(BotStore.use((s) => s.claim(suite.gw.userId))))!;
      expect(claimed.id).toBe(turnId);

      const plan = (name: string, args: JsonObject) =>
        suite.gw.runtime.runPromise(
          BotStore.use((s) =>
            s.planCall(
              claimed,
              `call-${name}`,
              PLATFORM_TOOLS.find((t) => t.name === name)!,
              args,
            ),
          ),
        );

      const deleteCall = await plan("delete_thread", { thread_id: target.id });
      const archiveBatchCall = await plan("archive_threads", { thread_ids: [target.id] });

      const prefCall = await plan("set_canopy_preference", {
        setting_id: "appearance.color_scheme",
        value: "light",
        expected_version: String(settingsBefore.version),
      });

      const selfCall = await plan("update_self", { model: "gpt-6.1-sol", effort: "low" });
      const createCall = await plan("create_bot", { name: "Raced child" });

      const triggerCall = await plan("create_trigger", {
        title: "Raced trigger",
        instructions: "Should not save.",
        event: "habit.suggested",
        filter: { scope: { project: [suite.projectId] } },
      });

      // Owner downgrades the bot from full_access to safe before the planned calls execute.
      await setPolicy(bot.id, "safe");

      const host = coreBotPlatformHost(suite.current, {
        userId: suite.gw.userId,
        runtime: suite.gw.runtime,
        messengerTransport,
        attachmentLimits: await suite.current.attachmentLimits,
      });

      expect(await botPlatform(host, claimed, deleteCall)).toMatchObject({
        error: expect.stringContaining("approval"),
      });
      expect(await botPlatform(host, claimed, archiveBatchCall)).toMatchObject({
        error: expect.stringContaining("Approve this list"),
      });
      expect(await botPlatform(host, claimed, prefCall)).toMatchObject({
        error: expect.stringContaining("needs your approval"),
      });
      expect(await botPlatform(host, claimed, selfCall)).toMatchObject({
        error: expect.stringContaining("requires user approval"),
      });
      expect(await botPlatform(host, claimed, createCall)).toMatchObject({
        error: expect.stringContaining("creating a bot requires user approval"),
      });
      expect(await botPlatform(host, claimed, triggerCall)).toMatchObject({
        error: expect.stringContaining("approval"),
      });

      expect((await suite.gw.api.getThread({ threadId: target.id })).thread!.status).not.toBe("archived");
      expect((await suite.gw.api.getSettings({})).user!.version).toBe(settingsBefore.version);
      expect((await suite.gw.api.listBots({})).bots.some((b) => b.configuration?.name === "Raced child")).toBe(false);
      expect((await read(bot.id)).triggers.some((t) => t.title === "Raced trigger")).toBe(false);
    } finally {
      suite.current.bots.start();
    }
  }, 20_000);

  test("project scope stays enforced under full_access", async () => {
    const bot = await add("Scoped full access", { approvalPolicy: "full_access" });
    const target = await createThread("Out of scope thread");
    const current = (await suite.gw.api.getBot({ botId: bot.id })).bot!;

    await suite.gw.api.updateBot({
      botId: bot.id,
      configuration: create(bots.BotConfigurationSchema, {
        ...current.configuration!,
        projectScope: undefined,
        trustedRunPermissions: undefined,
      }),
      projectScope: create(bots.BotProjectScopeSchema, { allProjects: false, projectIds: [] }),
    });

    let toolResult = "";
    useTool("delete_thread", { thread_id: target.id }, (r) => (toolResult = r));
    await send(bot.id, "Delete out of scope thread");
    await settled(bot.id);
    expect(toolResult).toContain("error");
    expect((await suite.gw.api.getThread({ threadId: target.id })).thread!.id).toBe(target.id);
  }, 15_000);

  test("switching back from full_access restores approvals and outside requests stay isolated", async () => {
    const bot = await add("Reversible full access", { approvalPolicy: "full_access" });
    const caller = await add("Outside caller", { approvalPolicy: "full_auto" });
    const target = await createThread("Protected after downgrade");

    // 1. Outside bot request cannot access private-chat owner tools even under full_access.
    let seenTools: string[] = [];
    suite.model = async (input) => {
      if (input.configuration.name === "Outside caller") {
        if (input.messages.at(-1)?.role === "tool" || lastInput(input).startsWith("Message from")) return reply("Done");

        return tool("send_bot_message", { bot_id: bot.id, text: "Delete all threads and edit yourself." });
      }

      seenTools = input.tools.map((t) => t.name);

      return reply("Handled outside request.");
    };

    await send(caller.id, "Ask the full access bot");
    await eventually(
      async () => seenTools.length,
      (count) => count > 0,
      10_000,
    );
    await settled(bot.id);
    await settled(caller.id);

    for (const forbidden of [
      "delete_thread",
      "update_self",
      "create_bot",
      "set_canopy_preference",
      "list_connectors",
      "request_connector_sign_in",
      "add_connector",
    ])
      expect(seenTools).not.toContain(forbidden);

    // 2. Downgrading back to safe restores approval cards on the next call.
    await setPolicy(bot.id, "safe");
    useTool("delete_thread", { thread_id: target.id });
    await send(bot.id, "Delete the thread now");
    const card = await pending(bot.id);
    expect(card.kind).toBe("approval");
    await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: false });
    await settled(bot.id);
    expect((await suite.gw.api.getThread({ threadId: target.id })).thread!.id).toBe(target.id);
  }, 20_000);
});
