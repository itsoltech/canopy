import { describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { InteractionKind, Provider, ui } from "@canopy/contracts";
import { botTestDatabases } from "./support/harness-bots.ts";
import type { JsonObject } from "@canopy/domain";
import type { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { botsSuite } from "./support/bots.ts";
import { MessengerStore } from "../../apps/gateway/src/messengers/store.ts";
import { botPlatform, prepareBotTool } from "../../apps/gateway/src/bots/platform.ts";
import { coreBotPlatformHost } from "../../apps/gateway/src/core/core-bots-host.ts";
import { areaTool } from "../../apps/gateway/src/bots/tools/index.ts";
import type { BotTurn, StoredCall } from "../../apps/gateway/src/bots/types.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { botThreadAudience } from "../../apps/gateway/src/core/bot-thread-audience.ts";
import { eventually } from "./support/gateway.ts";

describe.each(botTestDatabases)("bot project thread control across audiences on %s", (database) => {
  const { suite, add, send: sendOwnerInput } = botsSuite({ database });

  const query = <A extends object>(text: string, values: string[]) =>
    suite.gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<A>(text, values)));

  async function externalInput(botId: string, channelContext: boolean) {
    const { runtime, userId } = suite.gw;
    const now = new Date();
    const channelId = "CSERVICE";
    const authorId = "UREPORTER";

    const messenger = <A, E>(use: (s: MessengerStore["Service"]) => Effect.Effect<A, E>) =>
      runtime.runPromise(MessengerStore.use(use));

    const account = await messenger((s) =>
      s.saveAccount(userId, {
        name: "Service desk workspace",
        externalId: crypto.randomUUID(),
        appToken: "xapp-fixture",
        botToken: "xoxb-fixture",
      }),
    );

    await messenger((s) =>
      s.saveRoute(userId, {
        botId,
        accountId: account.id,
        channelContext,
        channelIds: [channelId],
        userIds: [authorId],
        directMessages: false,
        mentions: true,
        observe: false,
        delivery: "reply",
        instructions: "",
      }),
    );

    const lease = (await messenger((s) => s.claimAccount(userId, account.id, "thread-control-test", now)))!;
    await messenger((s) =>
      s.ingest(
        userId,
        {
          id: crypto.randomUUID(),
          accountId: account.id,
          channelId,
          threadId: "100.1",
          messageId: "100.2",
          authorId,
          text: "Investigate the service issue.",
          timestamp: "100.2",
          mention: true,
          direct: false,
        },
        lease,
        now,
      ),
    );

    await messenger((s) => s.dispatch(userId, new Date(now.getTime() + 3000)));
    const turn = (await suite.current.bots.run((s) => s.claim(userId)))!;
    expect(turn.bot_id).toBe(botId);
    expect(turn.conversation_id).toBeTruthy();

    return { turn, lease };
  }

  const externalTurn = async (botId: string, channelContext = true) =>
    (await externalInput(botId, channelContext)).turn;

  const plan = (turn: BotTurn, tool: string, args: JsonObject) =>
    suite.current.bots.run((s) =>
      s.planCall(
        turn,
        crypto.randomUUID(),
        areaTool.get(tool)?.spec ?? { name: tool, source: "platform", parameters: {}, description: "" },
        args,
      ),
    );

  async function invoke(turn: BotTurn, tool: string, args: JsonObject) {
    const core = suite.current;
    const call = await plan(turn, tool, args);
    const result = await botPlatform(coreBotPlatformHost(core, core[coreState].options), turn, call);

    return { call, result };
  }

  async function delegate(turn: BotTurn, projectId: string, workspaceId: string, title: string) {
    const call = await plan(turn, "start_thread", { project_id: projectId, workspace_id: workspaceId, title });

    const thread = await suite.current.startBotThread(
      turn,
      call,
      create(ui.CreateThreadRequestSchema, {
        projectId,
        workspaceId,
        provider: Provider.CODEX,
        title,
        initialMessage: "Investigate the service issue.",
        clientRequestId: call.id,
      }),
    );

    return { ...thread, callId: call.id };
  }

  async function expectTurnStatus(turnId: string, status: string) {
    const rows = await eventually(
      () => query<{ status: string }>("SELECT status FROM turns WHERE id=$1", [turnId]),
      (rows) => rows[0]?.status === status,
    );

    expect(rows).toEqual([{ status }]);
  }

  const send = (turn: BotTurn, threadId: string, text: string, delivery: "queue" | "steer") =>
    invoke(turn, "send_message", { thread_id: threadId, text, delivery });

  async function expectNoWrite(call: StoredCall) {
    expect(
      await query(
        `SELECT id FROM turns WHERE client_request_id=$1
         UNION ALL SELECT id FROM turn_steers WHERE client_request_id=$1
         UNION ALL SELECT call_id FROM bot_thread_watches WHERE CAST(call_id AS TEXT)=$1`,
        [call.id],
      ),
    ).toEqual([]);
  }

  async function expectDenied(turn: BotTurn, threadId: string, reason = expect.any(String)) {
    for (const delivery of ["queue", "steer"] as const) {
      const { call, result } = await send(turn, threadId, "This message must not be written.", delivery);
      expect(result).toHaveProperty("error", reason);
      await expectNoWrite(call);
    }
  }

  async function requestApproval(turn: BotTurn, threadId: string) {
    const core = suite.current;

    const call = await plan(turn, "send_message", {
      thread_id: threadId,
      text: "Send the follow-up after approval.",
      delivery: "queue",
    });

    const prepared = await prepareBotTool(coreBotPlatformHost(core, core[coreState].options), turn, call);
    expect(prepared?.statusPhrase).toBe("Messaging a thread");

    const approval = await core.bots.run((s) => s.approval(turn, call, prepared!.prompt!, false));
    expect(approval.status).toBe("pending");

    return call;
  }

  async function expectApprovedCallDenied(turn: BotTurn, call: StoredCall) {
    const core = suite.current;
    const result = await botPlatform(coreBotPlatformHost(core, core[coreState].options), turn, call);
    expect(result).toHaveProperty("error", expect.any(String));
    await expectNoWrite(call);
  }

  test("successive private completion reports can send to another owner thread within project access", async () => {
    const { api, userId } = suite.gw;
    const core = suite.current;
    const { bots } = core;
    const worker = suite.currentWorker;
    await bots.stop();
    worker.holdTurns = true;

    const sender = await add("Review dispatcher", { approvalPolicy: "full_auto" });

    try {
      const outsideProject = (await api.createProject({ name: "Outside selected projects" })).project!;

      const outsideWorkspace = (
        await api.createWorkspace({ projectId: outsideProject.id, workerId: suite.gw.workerId, rootPath: "/outside" })
      ).workspace!;

      const createOwnerThread = async (projectId: string, workspaceId: string, title: string, initialMessage = "") =>
        (await api.createThread({ projectId, workspaceId, provider: Provider.CODEX, title, initialMessage })).thread!;

      const source = await createOwnerThread(suite.projectId, suite.workspaceId, "Patch checks");
      const target = await createOwnerThread(suite.projectId, suite.workspaceId, "Review", "Review the patch.");
      const outside = await createOwnerThread(outsideProject.id, outsideWorkspace.id, "Other review");
      const [initial] = await query<{ id: string }>("SELECT id FROM turns WHERE thread_id=$1", [target.id]);
      await expectTurnStatus(initial!.id, "running");

      for (const [index, delivery] of (["queue", "steer", "queue"] as const).entries()) {
        if (index === 1) {
          const projectScope = { allProjects: false, projectIds: [suite.projectId] };
          const updated = await api.updateBot({ botId: sender.id, configuration: sender.configuration, projectScope });
          expect(updated.bot?.configuration?.projectScope).toMatchObject(projectScope);
        }

        const ownerTurnId = await sendOwnerInput(sender.id, `Run patch check ${index + 1}.`);
        const ownerTurn = (await bots.run((s) => s.claim(userId)))!;
        expect(ownerTurn.id).toBe(ownerTurnId);
        const watched = await send(ownerTurn, source.id, `Check patch ${index + 1}.`, "queue");

        const [work] = await query<{ id: string }>("SELECT id FROM turns WHERE thread_id=$1 AND client_request_id=$2", [
          source.id,
          watched.call.id,
        ]);

        expect(watched.result).toMatchObject({ thread_id: source.id, turn_id: work!.id, delivery: "queue" });
        await bots.run((s) => s.finish(ownerTurn, "completed", ""));
        await expectTurnStatus(work!.id, "running");
        const reportText = `Patch check ${index + 1} passed.`;
        await worker.finish(source.id, work!.id, reportText);
        await expectTurnStatus(work!.id, "completed");
        await bots.run((s) => s.deliver(userId));

        const report = (await bots.run((s) => s.claim(userId)))!;
        expect(report).toMatchObject({
          bot_id: sender.id,
          client_request_id: `thread:${watched.call.id}`,
          conversation_id: null,
          hops: 2,
          input: expect.stringContaining(reportText),
        });
        expect(await botThreadAudience(core, report)).toBe("");

        if (index > 0) await expectDenied(report, outside.id);

        const message = `Review patch ${index + 1} after its check.`;
        const call = await plan(report, "send_message", { thread_id: target.id, text: message, delivery });
        const options = core[coreState].options;
        await prepareBotTool(coreBotPlatformHost(core, options), report, call);
        const result = await botPlatform(coreBotPlatformHost(core, options), report, call);
        expect(result).toMatchObject({
          thread_id: target.id,
          turn_id: delivery === "steer" ? initial!.id : expect.any(String),
          delivery,
        });

        const readWrite = () =>
          query<{ input: object; hops: number; status: string }>(
            delivery === "steer"
              ? "SELECT input, hops, status FROM turn_steers WHERE thread_id=$1 AND client_request_id=$2"
              : "SELECT input, hops, status FROM turns WHERE thread_id=$1 AND client_request_id=$2",
            [target.id, call.id],
          );

        const status = delivery === "steer" ? "delivered" : "queued";
        const [write] = await eventually(readWrite, (rows) => rows[0]?.status === status);
        expect(write).toMatchObject({ hops: 3, status });
        expect(JSON.stringify(write?.input)).toContain(message);

        await bots.run((s) => s.finish(report, "completed", ""));
      }

      expect(
        await query("SELECT call_id FROM bot_thread_watches WHERE bot_id=$1 AND target_thread_id=$2", [
          sender.id,
          target.id,
        ]),
      ).toHaveLength(3);
      worker.holdTurns = false;
      await worker.finish(target.id, initial!.id, "Review complete.");

      const reviews = await eventually(
        () => query<{ status: string }>("SELECT status FROM turns WHERE thread_id=$1", [target.id]),
        (rows) => rows.length === 3 && rows.every(({ status }) => status === "completed"),
      );

      expect(reviews).toEqual(Array.from({ length: 3 }, () => ({ status: "completed" })));
    } finally {
      worker.holdTurns = false;
      await bots.remove(sender.id);
    }
  }, 20_000);

  test("send_message reports an archive only to runs that can read the thread", async () => {
    const { api } = suite.gw;
    const core = suite.current;
    const { bots } = core;
    await bots.stop();
    const bot = await add("Service desk", { approvalPolicy: "full_auto" });
    const other = await add("Other desk", { approvalPolicy: "full_auto" });
    const archived = "This thread is archived. Restore it before sending a message.";
    const unavailable = "This run cannot send to that thread. Ask the owner to check its status and access.";

    try {
      const channel = await externalTurn(bot.id);
      const target = await delegate(channel, suite.projectId, suite.workspaceId, "Resolved incident");
      await expectTurnStatus(target.turn_id!, "completed");
      await api.setThreadArchived({ threadId: target.thread_id, archived: true });
      const call = await plan(channel, "send_message", { thread_id: target.thread_id, text: "Reopen the issue." });
      const host = coreBotPlatformHost(core, core[coreState].options);
      await expect(prepareBotTool(host, channel, call)).rejects.toThrow(archived);
      await expectDenied(channel, target.thread_id, archived);
      await bots.run((s) => s.finish(channel, "completed", ""));

      const outside = await externalTurn(other.id);
      await expectDenied(outside, target.thread_id, unavailable);
      await expectDenied(outside, crypto.randomUUID(), unavailable);
      await api.updateBot({ botId: other.id, configuration: { ...other.configuration!, trustedRunPermissions: true } });
      await expectDenied(outside, target.thread_id, archived);
    } finally {
      await bots.remove(bot.id);
      await bots.remove(other.id);
    }
  }, 20_000);

  test("a messenger can archive an owner delegation only while its bot grant and original author are admitted", async () => {
    const { api, userId, runtime } = suite.gw;
    const { bots } = suite.current;
    const worker = suite.currentWorker;
    await bots.stop();
    worker.holdTurns = true;
    const bot = await add("Service desk archivist", { approvalPolicy: "full_auto" });

    const setGrant = (trustedRunPermissions: boolean) =>
      api.updateBot({ botId: bot.id, configuration: { ...bot.configuration!, trustedRunPermissions } });

    const archive = async (turn: BotTurn, threadId: string) =>
      (await invoke(turn, "archive_thread", { thread_id: threadId })).result;

    const denied = "This action requires owner permissions for this run.";

    try {
      await sendOwnerInput(bot.id, "Start the two incident checks.");
      const owner = (await bots.run((s) => s.claim(userId)))!;
      const first = await delegate(owner, suite.projectId, suite.workspaceId, "First incident");
      const second = await delegate(owner, suite.projectId, suite.workspaceId, "Second incident");
      await bots.run((s) => s.finish(owner, "completed", ""));

      const channel = await externalTurn(bot.id, false);
      await expect(archive(channel, first.thread_id)).rejects.toThrow(denied);
      await setGrant(true);
      expect(await archive(channel, first.thread_id)).toMatchObject({ id: first.thread_id, status: "archived" });
      await setGrant(false);
      await expect(archive(channel, second.thread_id)).rejects.toThrow(denied);

      await setGrant(true);
      const watched = await delegate(channel, suite.projectId, suite.workspaceId, "Service desk follow-up");
      await bots.run((s) => s.finish(channel, "completed", ""));
      await expectTurnStatus(watched.turn_id!, "running");
      await worker.finish(watched.thread_id, watched.turn_id!, "The service is healthy.");
      await expectTurnStatus(watched.turn_id!, "completed");
      await bots.run((s) => s.deliver(userId));

      // Archiving the first thread may also have produced its private completion notification.
      let callback = (await bots.run((s) => s.claim(userId)))!;

      if (callback.client_request_id === `thread:${first.callId}`) {
        await bots.run((s) => s.finish(callback, "completed", ""));
        callback = (await bots.run((s) => s.claim(userId)))!;
      }

      expect(callback.client_request_id).toBe(`thread:${watched.callId}`);
      const call = await plan(callback, "archive_thread", { thread_id: second.thread_id });
      const host = coreBotPlatformHost(suite.current, suite.current[coreState].options);
      expect(await prepareBotTool(host, callback, call)).toMatchObject({ approvalExempt: true });

      const store = await runtime.runPromise(MessengerStore);
      const [route] = await runtime.runPromise(store.routes(userId, bot.id));
      await runtime.runPromise(store.saveRoute(userId, { ...route!, userIds: ["UREPLACEMENT"] }));
      expect(await botPlatform(host, callback, call)).toEqual({ error: denied });
      expect((await api.getThread({ threadId: second.thread_id })).thread?.status).toBe("running");
    } finally {
      worker.holdTurns = false;
      await bots.remove(bot.id);
    }
  }, 20_000);

  test("revoking outside permissions closes an owner thread's watch before questions and results leave", async () => {
    const { api, userId } = suite.gw;
    const { bots } = suite.current;
    const worker = suite.currentWorker;
    await bots.stop();
    worker.holdTurns = true;
    const bot = await add("Incident coordinator", { approvalPolicy: "full_auto", trustedRunPermissions: true });

    try {
      const thread = (
        await api.createThread({
          projectId: suite.projectId,
          workspaceId: suite.workspaceId,
          provider: Provider.CODEX,
          title: "Owner incident",
        })
      ).thread!;

      const { turn: channel, lease } = await externalInput(bot.id, false);

      const subscription = await invoke(channel, "subscribe_thread", { thread_id: thread.id });
      expect(subscription.result).toHaveProperty("error", "Use the private chat to change a thread subscription.");

      const reminder = await invoke(channel, "schedule_wakeup", {
        prompt: "Follow up on the incident.",
        run_at: new Date(Date.now() + 60_000).toISOString(),
      });

      expect(reminder.result).toMatchObject({ schedule_id: reminder.call.id });
      await bots.run((s) => s.finish(channel, "completed", ""));
      await query("UPDATE bot_wakeups SET run_at=(SELECT created_at FROM bot_turns WHERE id=$1) WHERE id=$2", [
        channel.id,
        reminder.call.id,
      ]);
      await bots.run((s) => s.deliver(userId));
      const wakeup = (await bots.run((s) => s.claim(userId)))!;
      expect(wakeup.conversation_id).toBe(channel.conversation_id);
      const watched = await send(wakeup, thread.id, "Review the incident.", "queue");
      expect(watched.result).toMatchObject({ thread_id: thread.id, delivery: "queue" });
      expect(watched.result).not.toHaveProperty("completion");

      const [watch] = await query<{ target_turn_id: string }>(
        "SELECT target_turn_id FROM bot_thread_watches WHERE call_id=$1",
        [watched.call.id],
      );

      const turnId = watch!.target_turn_id;
      await bots.run((s) => s.finish(wakeup, "completed", ""));
      await expectTurnStatus(turnId, "running");

      const ask = async () => {
        const requestId = Bun.randomUUIDv7();
        worker.ask({
          threadId: thread.id,
          turnId,
          requestId,
          kind: InteractionKind.PERMISSION,
          toolName: "shell",
          requestJson: '{"command":"pwd"}',
        });
        expect(
          await eventually(
            () => query("SELECT id FROM interaction_requests WHERE id=$1 AND status='pending'", [requestId]),
            (rows) => rows.length > 0,
          ),
        ).toEqual([{ id: requestId }]);
        await bots.run((s) => s.deliver(userId));

        return requestId;
      };

      const first = await ask();
      const queued = (await bots.run((s) => s.claim(userId)))!;
      expect(queued.client_request_id).toBe(`thread-question:${watched.call.id}:${first}`);
      await bots.run((s) => s.finish(queued, "completed", "First permission request"));
      const store = await suite.gw.runtime.runPromise(MessengerStore);
      const [outbound] = await suite.gw.runtime.runPromise(store.outbound(userId, lease, new Date()));
      expect(outbound?.text).toBe("First permission request");

      const pending = await ask();
      const callback = (await bots.run((s) => s.claim(userId)))!;
      expect(callback.client_request_id).toBe(`thread-question:${watched.call.id}:${pending}`);
      expect(await bots.run((s) => s.originEnabled(callback))).toBe(true);
      await api.updateBot({ botId: bot.id, configuration: { ...bot.configuration!, trustedRunPermissions: false } });
      expect(
        await suite.gw.runtime.runPromise(
          store.sendClaimed(userId, lease, outbound!.id, new Date(), () => {
            throw new Error("Revoked watch reply reached the messenger transport");
          }),
        ),
      ).toBeUndefined();
      await bots.run((s) => s.finish(callback, "completed", "Private permission request"));
      expect(await query("SELECT id FROM messenger_outbound WHERE turn_id=$1", [callback.id])).toEqual([]);
      const second = await ask();
      expect(
        await query("SELECT id FROM bot_turns WHERE bot_id=$1 AND client_request_id=$2", [
          bot.id,
          `thread-question:${watched.call.id}:${second}`,
        ]),
      ).toEqual([]);
      await worker.finish(thread.id, turnId, "Owner-only incident result.");
      await expectTurnStatus(turnId, "completed");
      await bots.run((s) => s.deliver(userId));
      expect(
        await query("SELECT call_id FROM bot_thread_watches WHERE call_id=$1 AND delivered", [watched.call.id]),
      ).toEqual([{ call_id: watched.call.id }]);
      expect(
        await query("SELECT id FROM bot_turns WHERE bot_id=$1 AND client_request_id=$2", [
          bot.id,
          `thread:${watched.call.id}`,
        ]),
      ).toEqual([]);
    } finally {
      worker.holdTurns = false;
      await bots.remove(bot.id);
    }
  }, 20_000);

  test("a messenger continues the same bot’s owner delegation and receives its single result", async () => {
    const { bots } = suite.current;
    const { userId } = suite.gw;
    const worker = suite.currentWorker;
    await bots.stop();
    worker.holdTurns = true;
    const bot = await add("Service desk", { approvalPolicy: "full_auto" });

    try {
      await bots.run((s) =>
        s.enqueue(userId, bot.id, "Background request", crypto.randomUUID(), {
          hops: 1,
          sender: "system",
          event: true,
        }),
      );
      const background = (await bots.run((s) => s.claim(userId)))!;
      const hidden = await delegate(background, suite.projectId, suite.workspaceId, "Background investigation");
      await bots.run((s) => s.finish(background, "completed", ""));

      await sendOwnerInput(bot.id, "Investigate the service issue.");
      const owner = (await bots.run((s) => s.claim(userId)))!;
      const target = await delegate(owner, suite.projectId, suite.workspaceId, "Login investigation");
      await bots.run((s) => s.finish(owner, "completed", ""));
      await expectTurnStatus(target.turn_id!, "running");

      const messenger = await externalTurn(bot.id);

      const listed = (await invoke(messenger, "list_threads", { project_id: suite.projectId, query: "investigation" }))
        .result;

      expect(listed).toMatchObject([{ id: target.thread_id, title: "Login investigation" }]);
      const details = (await invoke(messenger, "get_thread", { thread_id: target.thread_id })).result;
      expect(details).toMatchObject({ id: target.thread_id, status: "running" });
      const unrelated = (await invoke(messenger, "read_thread", { thread_id: hidden.thread_id })).result;
      expect(unrelated).toHaveProperty(
        "error",
        "This run cannot read that thread. Ask the owner to check it in Canopy.",
      );

      const followup = await send(messenger, target.thread_id, "The reporter found another affected account.", "steer");
      expect(followup.result).toMatchObject({
        delivery: "steer",
        thread_id: target.thread_id,
        turn_id: target.turn_id,
      });
      expect(followup.result).not.toHaveProperty("completion");

      const [steer] = await eventually(
        () => query<{ status: string }>("SELECT status FROM turn_steers WHERE bot_call_id=$1", [followup.call.id]),
        (rows) => rows[0]?.status === "delivered",
      );

      expect(steer?.status).toBe("delivered");
      await bots.run((s) => s.finish(messenger, "completed", ""));

      const update = await worker.callTool({
        threadId: target.thread_id,
        turnId: target.turn_id!,
        tool: "message_delegating_bot",
        args: { text: "The reporter's account is affected." },
      });

      expect(update.isError, update.content).toBe(false);
      const callback = (await bots.run((s) => s.claim(userId)))!;
      expect(callback).toMatchObject({ bot_id: bot.id, conversation_id: messenger.conversation_id });
      await bots.run((s) => s.finish(callback, "completed", ""));

      const question = await worker.callTool({
        threadId: target.thread_id,
        turnId: target.turn_id!,
        tool: "ask_user",
        args: {
          wait: false,
          questions: [{ id: "client", header: "Client", kind: "text", question: "Which client is affected?" }],
        },
      });

      expect(question.isError, question.content).toBe(false);
      await bots.run((s) => s.deliver(userId));
      await bots.run((s) => s.deliver(userId));
      const notice = (await bots.run((s) => s.claim(userId)))!;
      expect(notice).toMatchObject({
        conversation_id: messenger.conversation_id,
        client_request_id: expect.stringMatching(/^thread-question:/),
      });
      await bots.run((s) => s.finish(notice, "completed", ""));
      expect(await bots.run((s) => s.claim(userId))).toBeUndefined();

      worker.finish(target.thread_id, target.turn_id!, "Login fixed for both accounts.");
      await expectTurnStatus(target.turn_id!, "completed");
      await bots.run((s) => s.deliver(userId));
      await bots.run((s) => s.deliver(userId));
      const report = (await bots.run((s) => s.claim(userId)))!;
      expect(report).toMatchObject({
        bot_id: bot.id,
        conversation_id: messenger.conversation_id,
        input: expect.stringContaining("Login fixed for both accounts."),
      });
      await bots.run((s) => s.finish(report, "completed", ""));
      expect(await bots.run((s) => s.claim(userId))).toBeUndefined();
      expect(
        await query("SELECT CAST(delivered AS INTEGER) AS delivered FROM bot_thread_watches WHERE target_turn_id=$1", [
          target.turn_id!,
        ]),
      ).toEqual([{ delivered: 1 }, { delivered: 1 }]);
      worker.finish(hidden.thread_id, hidden.turn_id!, "Background task complete.");
      await expectTurnStatus(hidden.turn_id!, "completed");
    } finally {
      worker.holdTurns = false;
      await bots.remove(bot.id);
    }
  }, 20_000);

  test("selected project access allows external queue and steer while preserving audience isolation", async () => {
    const { api, userId } = suite.gw;
    const { bots } = suite.current;
    const worker = suite.currentWorker;
    await bots.stop();
    worker.holdTurns = true;

    try {
      const sender = await add("Incident dispatcher", { approvalPolicy: "full_auto" });
      const recipient = await add("Service desk", { approvalPolicy: "full_auto" });
      const otherProject = (await api.createProject({ name: "Other service desk" })).project!;

      const otherWorkspace = (
        await api.createWorkspace({ projectId: otherProject.id, workerId: suite.gw.workerId, rootPath: "/other-repo" })
      ).workspace!;

      const recipientTurn = await externalTurn(recipient.id);
      const title = "Recipient-only incident details";
      const target = await delegate(recipientTurn, suite.projectId, suite.workspaceId, title);
      const otherTarget = await delegate(recipientTurn, otherProject.id, otherWorkspace.id, "Other project incident");
      await bots.run((s) => s.finish(recipientTurn, "completed", ""));

      const selectProjects = async (projectIds: string[]) => {
        const projectScope = { allProjects: false, projectIds };
        const updated = await api.updateBot({ botId: sender.id, configuration: sender.configuration, projectScope });
        expect(updated.bot?.configuration?.projectScope).toMatchObject(projectScope);
      };

      await selectProjects([suite.projectId]);
      const senderTurn = await externalTurn(sender.id);
      expect(senderTurn.conversation_id).not.toBe(recipientTurn.conversation_id);
      await expectTurnStatus(target.turn_id!, "running");
      await expectTurnStatus(otherTarget.turn_id!, "running");
      await expectDenied(senderTurn, otherTarget.thread_id);

      const withFiles = await invoke(senderTurn, "send_message", {
        thread_id: target.thread_id,
        text: "Forward this file across conversations.",
        attachment_ids: [crypto.randomUUID()],
      });

      expect(withFiles.result).toEqual({
        error: "This run cannot send to that thread. Ask the owner to check its status and access.",
      });
      await expectNoWrite(withFiles.call);

      const queued = await send(senderTurn, target.thread_id, "Queue a follow-up check.", "queue");
      const steered = await send(senderTurn, target.thread_id, "Check the service logs.", "steer");
      expect(queued.result).toMatchObject({
        delivery: "queue",
        thread_id: target.thread_id,
        completion: "unavailable",
      });
      expect(steered.result).toMatchObject({
        delivery: "steer",
        thread_id: target.thread_id,
        turn_id: target.turn_id,
        completion: "unavailable",
      });

      const [queuedTurn] = await query<{ id: string; input: object }>(
        "SELECT id, input FROM turns WHERE thread_id=$1 AND client_request_id=$2",
        [target.thread_id, queued.call.id],
      );

      expect(JSON.stringify(queuedTurn?.input)).toContain("Queue a follow-up check.");

      const [steer] = await eventually(
        () =>
          query<{ input: object; status: string }>(
            "SELECT input,status FROM turn_steers WHERE thread_id=$1 AND turn_id=$2 AND client_request_id=$3",
            [target.thread_id, target.turn_id!, steered.call.id],
          ),
        (rows) => rows[0]?.status === "delivered",
      );

      expect(steer?.status).toBe("delivered");
      expect(JSON.stringify(steer?.input)).toContain("Check the service logs.");
      expect(
        await query("SELECT call_id FROM bot_thread_watches WHERE bot_id=$1 AND target_thread_id=$2", [
          sender.id,
          target.thread_id,
        ]),
      ).toEqual([]);

      const pending = await requestApproval(senderTurn, target.thread_id);
      const answer = await api.answerBotApproval({ approvalId: pending.id, approve: true });
      expect(answer.approval?.status).toBe("approved");
      await selectProjects([]);
      await expectDenied(senderTurn, target.thread_id);
      await expectApprovedCallDenied(senderTurn, pending);
      await selectProjects([suite.projectId]);

      const resultText = "Recipient-only completion details";
      await worker.finish(target.thread_id, target.turn_id!, resultText);
      await expectTurnStatus(target.turn_id!, "completed");
      await bots.run((s) => s.deliver(userId));
      await expectTurnStatus(queuedTurn!.id, "running");

      const callback = await worker.callTool({
        threadId: target.thread_id,
        turnId: queuedTurn!.id,
        tool: "message_delegating_bot",
        args: { text: resultText },
      });

      expect(callback).toMatchObject({
        isError: true,
        content: "This turn includes a message with no return route.",
      });
      await worker.finish(target.thread_id, queuedTurn!.id, resultText);
      await expectTurnStatus(queuedTurn!.id, "completed");

      const listed = (await invoke(senderTurn, "list_threads", { project_id: suite.projectId })).result;
      expect(listed).toEqual(expect.any(Array));
      expect(JSON.stringify(listed)).not.toContain(target.thread_id);

      for (const tool of ["get_thread", "read_thread"]) {
        const { result } = await invoke(senderTurn, tool, { thread_id: target.thread_id });
        expect(result).toHaveProperty("error", expect.any(String));
        expect(JSON.stringify(result)).not.toContain(title);
        expect(JSON.stringify(result)).not.toContain(resultText);
      }

      await bots.run((s) => s.finish(senderTurn, "completed", ""));
      await worker.finish(otherTarget.thread_id, otherTarget.turn_id!, "Other incident complete.");
      await expectTurnStatus(otherTarget.turn_id!, "completed");
      await bots.run((s) => s.deliver(userId));

      expect(
        await query("SELECT id FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE 'thread:%'", [sender.id]),
      ).toEqual([]);
      expect(
        await query("SELECT id FROM bot_turns WHERE bot_id=$1 AND client_request_id=$2", [
          recipient.id,
          `thread:${target.callId}`,
        ]),
      ).toEqual([]);
      expect(
        await query("SELECT conversation_id, input FROM bot_turns WHERE bot_id=$1 AND client_request_id=$2", [
          recipient.id,
          `thread:${otherTarget.callId}`,
        ]),
      ).toEqual([
        { conversation_id: recipientTurn.conversation_id, input: expect.stringContaining("Other incident complete.") },
      ]);
      const report = (await bots.run((s) => s.claim(userId)))!;
      expect(report.client_request_id).toBe(`thread:${otherTarget.callId}`);
      await bots.run((s) => s.finish(report, "completed", ""));
    } finally {
      worker.holdTurns = false;
    }
  }, 20_000);
});
