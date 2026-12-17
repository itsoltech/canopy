import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import { startSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { DEFAULT_BUS_LIMITS, type JsonObject } from "@canopy/domain";
import { create, toJsonString } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { bots, Provider, ProviderProfileKind } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { GatewayCore } from "@canopy/gateway/core";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { botPlatform } from "../../apps/gateway/src/bots/platform.ts";
import { coreBotPlatformHost } from "../../apps/gateway/src/core/core-bots-host.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { PLATFORM_TOOLS } from "../../apps/gateway/src/bots/policy.ts";
import type { BotModel, ModelInput, ModelReply } from "../../apps/gateway/src/bots/types.ts";
import { eventually, failure, startTestGateway, type TestGateway } from "./support/gateway.ts";

const activity = (conversation: bots.BotConversation) =>
  conversation.messages.filter((m) => m.senderId === "activity").map((m) => m.text);

const messages = (conversation: bots.BotConversation) => conversation.messages.filter((m) => m.senderId !== "activity");

const reply = (text = "Internal: nothing important") => ({ text, calls: [] });

const tool = (name: string, args: JsonObject): ModelReply => ({
  text: "Internal progress",
  calls: [{ id: "requested", name, arguments: args }],
});

const inputOf = (i: ModelInput) => i.messages.findLast((m) => m.role === "user")?.text ?? "";

const definition = {
  title: "Check important changes",
  instructions: "Check X; notify me only if Y is important. Otherwise remain silent.",
  cron: "*/15 * * * *",
  timezone: "Europe/Warsaw",
};

describe.skipIf(!dockerAvailable)("bot routines: durable scheduling and hidden tool loop", () => {
  let gw: TestGateway;
  let core: GatewayCore;
  let clock: Date;
  let model: BotModel;
  let ids: string[] = [];

  const fresh = () =>
    new GatewayCore({
      runtime: gw.runtime,
      userId: gw.userId,
      instanceId: Bun.randomUUIDv7(),
      botClock: () => clock,
      botModel: (i) => model(i),
    });

  const query = <A extends object>(text: string, values: unknown[] = []) =>
    gw.runtime.runPromise(
      Effect.gen(function* () {
        return yield* (yield* SqlClient.SqlClient).unsafe<A>(text, values);
      }),
    );

  const read = (id: string) => core.bots.run((s) => s.conversation(gw.userId, id));

  const idle = async (id: string) => {
    const pending = await eventually(
      () => query("SELECT id FROM bot_turns WHERE bot_id = $1 AND status IN ('queued','running','waiting')", [id]),
      (r) => r.length === 0,
      10_000,
    );

    expect(pending).toHaveLength(0);

    return read(id);
  };

  const add = async () => {
    const bot = (
      await gw.api.createBot({
        clientRequestId: Bun.randomUUIDv7(),
        configuration: {
          name: `Routine ${Bun.randomUUIDv7()}`,
          shape: "round",
          color: "#22aaff",
          provider: Provider.CODEX,
          providerInstance: "routines-test",
          model: "gpt-6.1-sol",
          approvalPolicy: "always",
        },
      })
    ).bot!;

    ids.push(bot.id);

    return bot.id;
  };

  const send = async (id: string, text: string) => {
    await core.bots.send(
      create(bots.SendBotMessageRequestSchema, { botId: id, text, clientRequestId: Bun.randomUUIDv7() }),
    );

    return idle(id);
  };

  const make = async (id: string, patch = {}) => {
    model = async (i) =>
      i.messages.at(-1)?.role === "tool"
        ? reply("Routine is ready")
        : tool("create_routine", { ...definition, ...patch });
    const snapshot = await send(id, "Every 15 min check X and tell me only if Y");
    expect(snapshot.approvals).toHaveLength(0);
    expect(snapshot.routines).toHaveLength(1);

    return snapshot.routines[0]!;
  };

  const due = async (r: bots.BotRoutine) => {
    clock = timestampDate(r.nextRunAt!);
    await core.bots.tick();
  };

  beforeAll(async () => {
    gw = await startTestGateway();
    await gw.api.saveProviderInstance({
      harness: Provider.CODEX,
      id: "routines-test",
      label: "Routines test",
      create: true,
      kind: ProviderProfileKind.CLIPROXYAPI,
      baseUrl: "http://127.0.0.1:1",
      apiKey: "fixture",
      allWorkers: true,
    });
    await eventually(
      () => gw.core.bots.run((s) => s.harnessModels(gw.userId, Provider.CODEX, "routines-test")),
      (models) => models.some((m) => m.id === "gpt-6.1-sol"),
    );
  }, 30_000);
  beforeEach(() => {
    clock = new Date("2030-01-07T08:01:00Z");
    core = fresh();
    ids = [];
    model = async () => reply();
  });
  afterEach(async () => {
    await core.bots.stop();

    for (const id of ids) await gw.api.deleteBot({ botId: id });
  });
  afterAll(async () => {
    await gw?.close();
  });

  test("a tool-created routine fires silently, retains context and audit, and changes the stream without a new last message", async () => {
    const id = await add();
    const r = await make(id);
    expect(r.scheduleText).toContain("15 minutes");
    const before = await read(id);
    expect(before.bot?.unreadCount).toBe(1);
    await gw.api.markBotRead({ botId: id, throughSeq: before.messages.at(-1)!.seq });
    const baseline = await read(id);
    expect(baseline.bot?.unreadCount).toBe(0);
    const seen: ModelInput[] = [];
    model = async (i) => {
      seen.push(i);

      return reply("Invisible final answer");
    };

    await due(r);
    const final = await idle(id);
    expect(messages(final)).toEqual(baseline.messages);
    expect(activity(final)).toEqual([`Routine “${r.title}” started`, `Routine “${r.title}” completed`]);
    expect(final.bot?.lastMessage?.id).toBe(baseline.bot?.lastMessage?.id);
    expect(final.statusLine).toBe("");
    expect(final.working).toBe(false);
    expect(final.bot?.unreadCount).toBe(0);
    expect(final.routines[0]?.runCount).toBe(1);
    expect(final.routines[0]?.lastOutcome).toBe("Nothing to report");
    expect(seen[0]?.instructions).toContain("HIDDEN BACKGROUND RUN");
    expect(seen[0]?.tools.find((spec) => spec.name === "message_user")?.parameters["properties"]).toEqual({
      text: { type: "string" },
    });
    expect(seen[0]?.messages.some((m) => m.text.includes("Every 15 min"))).toBe(true);
    expect(inputOf(seen[0]!)).toContain(definition.instructions);
    expect(seen[0]?.messages.map((m) => m.text)).not.toContain(`Routine “${r.title}” started`);

    const audit = await query<{ checkpoint: unknown }>(
      "SELECT checkpoint FROM bot_turns WHERE bot_id = $1 AND routine_id = $2",
      [id, r.id],
    );

    expect(JSON.stringify(audit)).toContain("Invisible final answer");
    const abort = new AbortController();

    for await (const event of core.bots.watch(id, abort.signal)) {
      expect(event.routines[0]?.runCount).toBe(1);
      break;
    }

    abort.abort();
  });

  test("a stored user timezone drives an omitted routine timezone and local next run; invalid settings are rejected", async () => {
    const previous = (await gw.api.getSettings({})).user!;

    try {
      const saved = (await gw.api.updateUserSettings({ timezone: "Europe/Warsaw", expectedVersion: previous.version }))
        .settings!;

      expect((await gw.api.getSettings({})).user?.timezone).toBe("Europe/Warsaw");

      for (const timezone of ["Invalid/Nowhere", "+01:00", ""]) {
        expect(await failure(gw.api.updateUserSettings({ timezone, expectedVersion: saved.version }))).toContain(
          "IANA timezone",
        );
      }

      expect((await gw.api.getSettings({})).user?.version).toBe(saved.version);
      const id = await add();
      const seen: ModelInput[] = [];
      model = async (i) => {
        seen.push(i);

        return i.messages.at(-1)?.role === "tool"
          ? reply("Ready")
          : tool("create_routine", {
              title: definition.title,
              instructions: definition.instructions,
              cron: "0 9 * * 1-5",
            });
      };

      const r = (await send(id, "Every weekday at 9 check important changes")).routines[0]!;
      // Monday 08:01 UTC is already 09:01 in Warsaw: the next run is Tuesday 09:00 CET.
      expect(r.timezone).toBe("Europe/Warsaw");
      expect(timestampDate(r.nextRunAt!).toISOString()).toBe("2030-01-08T08:00:00.000Z");
      expect(seen[0]?.instructions).toContain("User timezone: Europe/Warsaw");
      expect(seen[0]?.instructions).toContain("09:01:00");
      expect(seen[0]?.instructions).toContain(clock.toISOString());
    } finally {
      const current = (await gw.api.getSettings({})).user!;
      await gw.api.updateUserSettings({ timezone: previous.timezone || "UTC", expectedVersion: current.version });
    }
  });

  test("message_user is deliberate, visible exactly once after a checkpoint restart, even under always policy", async () => {
    const id = await add();
    const r = await make(id);
    const baseline = (await read(id)).messages.length;
    await gw.api.markBotRead({ botId: id, throughSeq: (await read(id)).messages.at(-1)!.seq });
    clock = timestampDate(r.nextRunAt!);
    await core.bots.run((s) => s.deliverRoutines(gw.userId, clock));
    const turn = (await core.bots.run((s) => s.claim(gw.userId)))!;
    const spec = PLATFORM_TOOLS.find((t) => t.name === "message_user")!;
    const key = "persisted-message";
    const call = await core.bots.run((s) => s.planCall(turn, key, spec, { text: "Important Y happened" }));
    const acting = await read(id);
    expect(acting.chatActivity).toBe(bots.BotChatActivity.IDLE);
    expect(acting.statusLine).toContain("Sending you a message");
    expect(acting.statusLine).toContain(r.title);
    expect(acting.statusLine).not.toContain("Important Y happened");
    const history = await core.bots.run((s) => s.history(turn));
    await core.bots.run((s) =>
      s.checkpoint(turn, [
        ...history,
        {
          role: "assistant",
          text: "Hidden progress",
          calls: [{ id: key, name: spec.name, arguments: call.arguments }],
        },
      ]),
    );
    expect(await botPlatform(coreBotPlatformHost(core, core[coreState].options), turn, call)).toEqual({
      delivered: true,
    });
    await core.bots.run((s) => s.release(turn));
    await core.bots.stop();
    core = fresh();
    model = async () => reply("Invisible completed");
    await core.bots.tick();
    const final = await idle(id);
    expect(activity(final)).toEqual([`Routine “${r.title}” started`, `Routine “${r.title}” completed`]);
    expect(messages(final)).toHaveLength(baseline + 1);
    expect(final.messages.filter((m) => m.routineActivity).map((m) => m.text)).toEqual(activity(final));
    const historyPage = await gw.api.listBotRoutineRuns({ botId: id, routineId: r.id });
    expect(historyPage.runs).toMatchObject([
      {
        id: turn.id,
        followUp: false,
        status: "completed",
        summary: "Invisible completed",
        actions: [{ label: "Sending you a message", status: "completed" }],
      },
    ]);
    expect(historyPage.runs[0]?.startedAt).toBeDefined();
    expect(historyPage.runs[0]?.finishedAt).toBeDefined();
    expect(toJsonString(bots.ListBotRoutineRunsResponseSchema, historyPage)).not.toContain("Important Y happened");
    expect(messages(final).at(-1)?.text).toBe("Important Y happened");
    expect(messages(final).at(-1)?.recipientId).toBe("user");
    expect(final.approvals).toHaveLength(0);
    expect(final.routines[0]?.lastOutcome).toBe("Sent you a message");
    expect(final.bot?.unreadCount).toBe(1);
    const readResult = (await gw.api.markBotRead({ botId: id, throughSeq: final.messages.at(-1)!.seq })).bot!;
    expect(readResult.unreadCount).toBe(0);
    expect(readResult.lastMessage?.text).toBe("Important Y happened");
    model = async (i) =>
      i.messages.at(-1)?.role === "tool" ? reply() : tool("message_user", { text: "Another important update" });
    await due(final.routines[0]!);
    const next = await idle(id);
    expect(messages(next)).toHaveLength(baseline + 2);
    expect(messages(next).at(-1)?.text).toBe("Another important update");
    expect(next.approvals).toHaveLength(0);
    expect(next.bot?.unreadCount).toBe(1);
  });

  test("a failed routine records its outcome without leaking the error or notifying the owner", async () => {
    const id = await add();
    const r = await make(id);
    model = async () => {
      throw new Error("Private failure details");
    };

    const before = await send(id, "A separate private request");

    await due(r);
    const failed = await idle(id);
    expect(activity(failed)).toEqual([`Routine “${r.title}” started`, `Routine “${r.title}” failed`]);
    expect(messages(failed)).toEqual(before.messages);
    expect(failed.bot?.unreadCount).toBe(before.bot?.unreadCount);
    expect(failed.bot?.lastMessage).toEqual(before.bot?.lastMessage);
    expect(failed.routines[0]?.lastOutcome).toBe("Run failed");

    model = async () => reply("Recovered private reply");
    await core.bots.retry(id);
    const recovered = await idle(id);
    expect(recovered.bot?.lastMessage?.text).toBe("Recovered private reply");
    expect(activity(recovered)).toEqual(activity(failed));
    expect(recovered.routines[0]?.lastOutcome).toBe("Run failed");

    model = async (input) => {
      if (input.messages.at(-1)?.role === "tool") throw new Error("Failure after the message committed");

      return tool("message_user", { text: "Important update" });
    };

    await due(recovered.routines[0]!);
    const partial = await idle(id);
    expect(messages(partial).at(-1)?.text).toBe("Important update");
    expect(partial.routines[0]?.lastOutcome).toBe("Run failed · Sent you a message");
    const page = await gw.api.listBotRoutineRuns({ botId: id, routineId: r.id });
    expect(page.runs.map((run) => run.status)).toEqual(["failed", "failed"]);
    expect(page.runs[0]?.actions).toMatchObject([{ status: "completed" }]);
    expect(toJsonString(bots.ListBotRoutineRunsResponseSchema, page)).not.toMatch(
      /Private failure details|Important update|Internal progress/,
    );
  });

  test("disabled/deleted routines cannot run, including an occurrence already queued", async () => {
    const id = await add();
    let r = await make(id);
    model = async () => {
      throw new Error("must not run");
    };

    clock = timestampDate(r.nextRunAt!);
    await core.bots.run((s) => s.deliverRoutines(gw.userId, clock));
    await gw.api.setBotRoutineEnabled({ botId: id, routineId: r.id, enabled: false });
    await core.bots.tick();
    expect((await idle(id)).routines[0]?.enabled).toBe(false);
    r = await core.bots.setRoutineEnabled(
      create(bots.SetBotRoutineEnabledRequestSchema, { botId: id, routineId: r.id, enabled: true }),
    );
    clock = timestampDate(r.nextRunAt!);
    await core.bots.run((s) => s.deliverRoutines(gw.userId, clock));
    await gw.api.deleteBotRoutine({ botId: id, routineId: r.id });
    await core.bots.tick();
    const deleted = await idle(id);
    expect(deleted.routines).toHaveLength(0);
    expect(activity(deleted)).toEqual([]);
    expect(await query("SELECT id FROM bot_turns WHERE routine_id = $1 AND status = 'completed'", [r.id])).toHaveLength(
      0,
    );
  });

  test("competing gateways and restart coalesce missed occurrences and never double-claim a scheduled run", async () => {
    const id = await add();
    const r = await make(id);
    clock = new Date(timestampDate(r.nextRunAt!).getTime() + 24 * 60 * 60_000);
    await Promise.all([
      core.bots.run((s) => s.deliverRoutines(gw.userId, clock)),
      core.bots.run((s) => s.deliverRoutines(gw.userId, clock)),
    ]);
    await core.bots.stop();
    core = fresh();
    let calls = 0;
    model = async () => {
      calls++;

      return reply();
    };

    await core.bots.tick();
    await idle(id);
    await core.bots.tick();
    const final = await read(id);
    expect(calls).toBe(1);
    expect(final.routines[0]?.runCount).toBe(1);
    expect(timestampDate(final.routines[0]!.nextRunAt!).getTime()).toBeGreaterThan(clock.getTime());
    expect(await query("SELECT id FROM bot_turns WHERE routine_id = $1", [r.id])).toHaveLength(1);
  });

  test("routine work queues behind a user turn, while real approvals remain visible and attributed", async () => {
    const id = await add();
    const r = await make(id);
    const held = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    let foreground = true;
    let overlapped = false;
    model = async (i) => {
      if (inputOf(i) === "Hold this conversation") {
        entered.resolve();
        await held.promise;
        foreground = false;

        return reply("Visible answer");
      }

      if (foreground) overlapped = true;

      if (i.messages.at(-1)?.role === "tool") return reply();

      return tool("ask_user", { question: "A real decision is needed", options: ["Proceed", "Stop"] });
    };

    await core.bots.send(
      create(bots.SendBotMessageRequestSchema, {
        botId: id,
        text: "Hold this conversation",
        clientRequestId: Bun.randomUUIDv7(),
      }),
    );
    await entered.promise;
    await due(r);
    expect(overlapped).toBe(false);
    const pending = await query("SELECT id FROM bot_turns WHERE routine_id = $1 AND status = 'queued'", [r.id]);
    expect(pending).toHaveLength(1);
    expect(activity(await read(id))).toEqual([]);
    held.resolve();
    await eventually(
      () => read(id),
      (s) => messages(s).at(-1)?.text === "Visible answer",
    );
    await core.bots.tick();

    // The routine's question is parked: the card stays with the owner and the run ends without blocking the bot.
    const parked = await idle(id);
    const card = parked.approvals.find((a) => a.status === "pending");

    expect(card?.routineTitle).toBe(r.title);
    expect(card?.parked).toBe(true);
    expect(parked.statusLine).toBe("");
    expect(messages(parked).at(-1)?.text).toBe("Visible answer");
    expect(activity(parked)).toEqual([`Routine “${r.title}” started`, `Routine “${r.title}” completed`]);
    const runs = async () => (await gw.api.listBotRoutineRuns({ botId: id, routineId: r.id })).runs;
    expect(await runs()).toMatchObject([{ status: "waiting", actions: [{ status: "waiting" }] }]);
    model = async () => reply("Continued");
    await gw.api.answerBotApproval({ approvalId: card!.id, approve: true, answer: "Proceed" });
    await core.bots.tick();
    const resumed = await idle(id);
    expect(resumed.messages.filter((m) => m.routineActivity).map((m) => m.text)).toEqual([
      `Routine “${r.title}” started`,
      `Routine “${r.title}” completed`,
      `Follow-up for routine “${r.title}” started`,
      `Follow-up for routine “${r.title}” completed`,
    ]);
    expect(await runs()).toMatchObject([
      { status: "completed", followUp: true },
      { status: "completed", followUp: false, actions: [{ status: "completed" }] },
    ]);
  });

  test("owner and bot scoping applies to UI toggles/deletion and routine tools", async () => {
    const id = await add();
    const r = await make(id);
    const other = await add();
    expect(await failure(gw.api.listBotRoutineRuns({ botId: other, routineId: r.id }))).toContain("routine not found");
    expect(await failure(gw.api.setBotRoutineEnabled({ botId: other, routineId: r.id, enabled: false }))).toContain(
      "not found",
    );
    expect(await failure(gw.api.deleteBotRoutine({ botId: other, routineId: r.id }))).toContain("not found");
    const strangerId = Bun.randomUUIDv7();
    const stranger = new GatewayCore({ runtime: gw.runtime, instanceId: "stranger", userId: strangerId });
    expect(
      await failure(
        stranger.bots.run((s) =>
          s.listRoutineRuns(strangerId, create(bots.ListBotRoutineRunsRequestSchema, { botId: id, routineId: r.id })),
        ),
      ),
    ).toContain("bot not found");
    expect(
      await failure(
        stranger.bots.setRoutineEnabled(
          create(bots.SetBotRoutineEnabledRequestSchema, { botId: id, routineId: r.id, enabled: false }),
        ),
      ),
    ).toContain("not found");
    expect(
      await failure(
        stranger.bots.deleteRoutine(create(bots.DeleteBotRoutineRequestSchema, { botId: id, routineId: r.id })),
      ),
    ).toContain("not found");
    expect(
      await failure(stranger.bots.markRead(create(bots.MarkBotReadRequestSchema, { botId: id, throughSeq: 1n }))),
    ).toContain("not found");
    model = async (i) =>
      i.messages.at(-1)?.role === "tool"
        ? reply(i.messages.at(-1)!.text)
        : tool("delete_routine", { routine_id: r.id });
    expect((await send(other, "Delete that routine")).messages.at(-1)?.text).toContain("not found");
    expect((await read(id)).routines[0]?.enabled).toBe(true);
  });

  test("a busy run coalesces later ticks, and disabling an active model fences out its late answer", async () => {
    const id = await add();
    const r = await make(id);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    model = async () => {
      entered.resolve();
      await release.promise;

      return reply("Must stay invisible after disabling");
    };

    await due(r);
    await entered.promise;
    clock = new Date(clock.getTime() + 24 * 60 * 60_000);
    await core.bots.tick();
    expect(await query("SELECT id FROM bot_turns WHERE routine_id = $1", [r.id])).toHaveLength(1);
    const active = await read(id);

    try {
      expect(active.working).toBe(false);
      expect(active.streamingText).toBe("");
      expect(active.statusLine).toContain("Typing…");
      expect(active.statusLine).toContain(r.title);
      await gw.api.setBotRoutineEnabled({ botId: id, routineId: r.id, enabled: false });
    } finally {
      release.resolve();
    }

    await idle(id);
    const stopped = await read(id);
    expect(stopped.routines[0]?.lastOutcome).toBe("Stopped");
    expect(stopped.statusLine).toBe("");
    expect(activity(stopped)).toEqual([`Routine “${r.title}” started`, `Routine “${r.title}” stopped`]);
    expect(
      await query("SELECT id FROM bot_messages WHERE text LIKE '%Must stay invisible%' AND bot_id = $1", [id]),
    ).toHaveLength(0);
  });

  test("a reply from another bot returns to the routine as hidden work with its notification instructions", async () => {
    const id = await add();
    const other = await add();
    const r = await make(id);
    const bot = (await gw.api.getBot({ botId: id })).bot!;
    await gw.api.updateBot({ botId: id, configuration: { ...bot.configuration!, approvalPolicy: "safe" } });
    const otherName = (await gw.api.getBot({ botId: other })).bot!.configuration!.name;
    const recipientCanFinish = Promise.withResolvers<void>();
    let followup: ModelInput | undefined;
    model = async (i) => {
      if (i.configuration.name === otherName) {
        await recipientCanFinish.promise;

        return reply("No important changes");
      }

      if (inputOf(i).includes("Message from")) {
        followup = i;

        return reply("Silent follow-up final");
      }

      return i.messages.at(-1)?.role === "tool"
        ? reply()
        : tool("send_bot_message", { bot_id: other, text: "Check if anything important happened" });
    };

    const baseline = (await read(id)).messages.length;

    try {
      await due(r);
      expect((await idle(id)).routines[0]!.lastOutcome).toBe("Request accepted");
    } finally {
      recipientCanFinish.resolve();
    }

    await core.bots.tick();
    await idle(other);
    await core.bots.tick();
    const final = await idle(id);
    expect(followup?.instructions).toContain("HIDDEN BACKGROUND RUN");
    expect(inputOf(followup!)).toContain(definition.instructions);
    expect(messages(final)).toHaveLength(baseline + 1);
    expect(messages(final).at(-1)?.text).toStartWith("Messaged ");
    expect(activity(final)).toEqual([
      `Routine “${r.title}” started`,
      `Routine “${r.title}” completed`,
      `Follow-up for routine “${r.title}” started`,
      `Follow-up for routine “${r.title}” completed`,
    ]);
    expect(
      final.messages.some((m) => m.text.includes("Silent follow-up") || m.text.includes("No important changes")),
    ).toBe(false);
    expect(await query("SELECT id FROM bot_turns WHERE bot_id = $1 AND routine_id = $2", [id, r.id])).toHaveLength(2);
  });

  test("minimum interval, timezone, count and hops are enforced in the real tool path; edits preserve fields", async () => {
    const id = await add();

    for (const bad of [{ cron: "* * * * *" }, { cron: "0,1,30 * * * *" }, { timezone: "Invalid/Nowhere" }]) {
      model = async (i) =>
        i.messages.at(-1)?.role === "tool"
          ? reply(i.messages.at(-1)!.text)
          : tool("create_routine", { ...definition, ...bad });
      const result = await send(id, "Set up a routine");
      expect(result.routines).toHaveLength(0);
      expect(result.messages.at(-1)?.text).toContain("error");
    }

    let r = await make(id);
    model = async (i) =>
      i.messages.at(-1)?.role === "tool"
        ? reply("Updated")
        : tool("update_routine", { routine_id: r.id, title: "Weekday check", cron: "0 9,16 * * 1-5", enabled: false });
    r = (await send(id, "Change the times and pause it")).routines[0]!;
    expect(r.title).toBe("Weekday check");
    expect(r.enabled).toBe(false);
    expect(r.instructions).toBe(definition.instructions);
    expect(r.scheduleText).toContain("09:00");
    expect(r.scheduleText).toContain("16:00");
    model = async (i) => (i.messages.at(-1)?.role === "tool" ? reply("Created") : tool("create_routine", definition));

    for (let n = 1; n < 20; n++) await send(id, "Add another requested routine");
    const limited = await send(id, "Add a 21st routine");
    expect(limited.routines).toHaveLength(20);
    expect(
      JSON.stringify(await query("SELECT result FROM bot_tool_calls WHERE result::text LIKE '%at most 20%'")),
    ).toContain("at most 20");
    const other = await add();

    const turnId = await core.bots.run((s) =>
      s.enqueue(gw.userId, other, "Exhausted chain", Bun.randomUUIDv7(), { hops: DEFAULT_BUS_LIMITS.maxHops }),
    );

    await core.bots.tick();
    await idle(other);
    expect(
      JSON.stringify(await query("SELECT c.result FROM bot_tool_calls c WHERE c.turn_id = $1", [turnId])),
    ).toContain("Send a new message to continue.");
  }, 30_000);
});

test("SQLite routine history pages legacy checkpoints across tied timestamps and excludes triggers", async () => {
  const gw = await startSqliteTestGateway(join(tempDir("canopy-routine-runs-"), "gateway.sqlite"), randomBytes(32));
  const botId = Bun.randomUUIDv7();
  const routineId = Bun.randomUUIDv7();
  const trigger = Bun.randomUUIDv7();
  const triggered = Bun.randomUUIDv7();

  const ids = Array.from({ length: 21 }, () => crypto.randomUUID())
    .sort()
    .reverse();

  const runs = (before = "") => gw.api.listBotRoutineRuns({ botId, routineId, before });

  try {
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
              VALUES(${botId},${gw.userId},'bot','{}','codex','native')`;
            yield* sql`INSERT INTO bot_routines(id,bot_id,title,instructions,schedule_text,hops,enabled,cron,kind,event,filter)
              VALUES(${routineId},${botId},'Review','Review','Daily',1,false,'0 8 * * *','routine',NULL,NULL),
              (${trigger},${botId},'Review','Review','',1,false,NULL,'trigger','habit.suggested','{}')`;
            yield* sql`INSERT INTO bot_turns(id,bot_id,routine_id,client_request_id,input,status)
              VALUES(${triggered},${botId},${trigger},'trigger:review','Review','completed')`;

            for (const id of ids) {
              const messages = [
                { role: "tool", text: "private output" },
                { role: "assistant", text: "Review finished", calls: [] },
              ];

              if (id === ids[1]) messages.pop();
              const checkpoint = id === ids[0] ? { ownerContext: true, messages } : messages;

              yield* sql`INSERT INTO bot_turns(id,bot_id,routine_id,client_request_id,input,status,created_at,checkpoint)
                VALUES(${id},${botId},${routineId},${`routine:${routineId}:${id}`},'Review','completed',
                  '2026-03-01T10:00:00.001234Z',${JSON.stringify(checkpoint)})`;
            }

            yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text)
              VALUES(${Bun.randomUUIDv7()},${botId},${ids[0]!},'activity:routine-started','activity','user','event','Same title'),
              (${Bun.randomUUIDv7()},${botId},${triggered},'activity:routine-started','activity','user','event','Same title'),
              (${Bun.randomUUIDv7()},${botId},${ids[0]!},'activity:other','activity','user','event','Same title'),
              (${Bun.randomUUIDv7()},${botId},${ids[0]!},'activity:routine-completed','activity','user','event','Same title')`;
            yield* sql`INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments,status,result)
              VALUES(${Bun.randomUUIDv7()},${ids[0]!},'read','{"source":"platform","name":"list_threads","readOnly":true}',
              '{"query":"private query"}','completed','{"error":"private error"}'),
              (${Bun.randomUUIDv7()},${ids[0]!},'search','{"source":"mcp","serverName":"Notes","name":"mcp_notes","remoteName":"search","readOnly":true}',
              '{}','completed','{"content":[{"type":"text","text":"private match"}]}')`;
          }),
        ),
      ),
    );
    const first = await runs();
    expect(first.nextBefore).not.toBe("");
    expect(first.runs[0]?.createdAt?.nanos).toBe(1234000);
    expect(first.runs[0]?.summary).toBe("Review finished");
    expect(first.runs[1]?.summary).toBe("");
    expect(first.runs[0]?.actions).toMatchObject([
      { label: "Checking threads", status: "failed" },
      { label: "Searching Notes", status: "completed" },
    ]);
    expect(toJsonString(bots.ListBotRoutineRunsResponseSchema, first)).not.toContain("private");
    const last = await runs(first.nextBefore);
    expect([...first.runs, ...last.runs].map((r) => r.id)).toEqual(ids);
    expect(last.runs[0]?.summary).toBe("Review finished");
    expect(last.nextBefore).toBe("");
    expect(await failure(runs(triggered))).toContain("Invalid routine history cursor");
    expect(await failure(gw.api.listBotRoutineRuns({ botId, routineId: trigger }))).toContain("routine not found");
    await gw.api.deleteBotRoutine({ botId, routineId });
    expect(await failure(runs())).toContain("routine not found");
    const chat = await gw.core.bots.run((s) => s.conversation(gw.userId, botId, ""));
    expect(chat.messages.map((m) => m.routineActivity)).toEqual([true, false, false, true]);

    const filtered = await gw.core.bots.run((s) =>
      s.conversation(gw.userId, botId, chat.cursor, { pageSize: 2, omitRoutineActivity: true }),
    );

    expect(filtered.messages.map((m) => m.id)).toEqual(chat.messages.slice(1, 3).map((m) => m.id));
    expect(filtered.historyHasMore).toBe(false);
    const old = chat.cursor.replace(/:[^:]+$/, ":thread-excerpts");
    const refreshed = await gw.core.bots.run((s) => s.conversation(gw.userId, botId, old));
    expect(refreshed.messages.filter((m) => m.routineActivity)).toHaveLength(2);
  } finally {
    await gw.close();
  }
});
