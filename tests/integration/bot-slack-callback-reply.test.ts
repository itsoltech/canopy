import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { PROCESS_WATCHDOGS_CAPABILITY } from "@canopy/domain/release/protocol";
import { Effect } from "effect";
import { SqlClient, type Statement } from "effect/sql";
import { botsSuite, reply, tool } from "./support/bots.ts";
import { eventually } from "./support/gateway.ts";
import { pollingFixture } from "./support/github-polling.ts";
import { connectGitHub } from "./support/github-pr.ts";
import { botTestDatabases } from "./support/harness-bots.ts";

const channel = "CSUPPORT";
const root = "100.1";
const publicReply = "The fix is ready for review.";

describe.each(botTestDatabases)("Slack replies after a private thread callback on %s", (database) => {
  const sent: { channel: string | null; thread: string | null; text: string | null }[] = [];
  const github = pollingFixture();

  const { suite, add, read, settled } = botsSuite({
    database,
    worker: { hello: { capabilities: [PROCESS_WATCHDOGS_CAPABILITY] } },
    github: github.options,
    messengerTransport: {
      fetch: async (input, init) => {
        const request = new Request(input, init);

        if (new URL(request.url).pathname !== "/api/chat.postMessage")
          return Response.json({ ok: false, error: "unexpected_method" });

        const fields = new URLSearchParams(await request.text());
        sent.push({ channel: fields.get("channel"), thread: fields.get("thread_ts"), text: fields.get("text") });

        return Response.json({ ok: true, channel: fields.get("channel"), ts: "100.2" });
      },
    },
  });

  afterAll(() => github.close());

  beforeEach(async () => {
    await suite.current.bots.stop();
    suite.currentWorker.holdTurns = true;
    sent.length = 0;
  });

  async function waitForTurn(id: string, status: string) {
    expect(
      await eventually(
        () =>
          suite.gw.runtime.runPromise(
            SqlClient.SqlClient.use((sql) => sql<{ status: string }>`SELECT status FROM turns WHERE id=${id}`).pipe(
              Effect.map(([turn]) => turn?.status),
            ),
          ),
        (value) => value === status,
      ),
    ).toBe(status);
  }

  async function startSlackDelegation(name: string, watchChecks = false) {
    const bot = await add(name, { approvalPolicy: "full_access" });
    const { userId } = suite.gw;
    const store = suite.current.messengers;

    const account = await store.run((s) =>
      s.saveAccount(userId, {
        name: "Support Slack",
        externalId: crypto.randomUUID(),
        appToken: "xapp-fixture",
        botToken: "xoxb-fixture",
      }),
    );

    const route = await store.run((s) =>
      s.saveRoute(userId, {
        botId: bot.id,
        accountId: account.id,
        channelIds: [channel],
        userIds: ["UREPORTER"],
        directMessages: false,
        mentions: true,
        channelContext: false,
        observe: false,
        delivery: "reply",
        instructions: "",
      }),
    );

    const now = new Date();
    const lease = (await store.run((s) => s.claimAccount(userId, account.id, "callback-fixture", now)))!;
    await store.run((s) =>
      s.ingest(
        userId,
        {
          id: crypto.randomUUID(),
          accountId: account.id,
          channelId: channel,
          threadId: root,
          messageId: root,
          authorId: "UREPORTER",
          text: "Investigate the login issue",
          timestamp: root,
          mention: true,
          direct: false,
        },
        lease,
        now,
      ),
    );
    await store.run((s) => s.dispatch(userId, new Date(now.getTime() + 3000)));
    const source = (await suite.current.bots.run((s) => s.claim(userId)))!;

    const call = await suite.current.bots.run((s) =>
      s.planCall(source, "delegate", { name: "start_thread", description: "", source: "platform", parameters: {} }, {}),
    );

    const work = await suite.current.startBotThread(
      source,
      call,
      create(ui.CreateThreadRequestSchema, {
        projectId: suite.projectId,
        workspaceId: suite.workspaceId,
        provider: Provider.CODEX,
        title: "Login fix",
        initialMessage: "Investigate the login issue",
        clientRequestId: call.id,
      }),
    );

    await suite.current.bots.run((s) => s.finish(source, "completed", ""));
    const original = work.turn_id!;
    await waitForTurn(original, "running");

    if (watchChecks) {
      const repositoryName = "itsoltech/canopy";
      const accountId = await connectGitHub(suite.gw, github);
      await suite.gw.api.setGitHubRepositoryAccount({ repositoryName, accountId });
      await suite.gw.api.linkThreadPullRequest({
        threadId: work.thread_id,
        url: `https://github.com/${repositoryName}/pull/42`,
      });

      const watch = await suite.currentWorker.callTool({
        threadId: work.thread_id,
        turnId: original,
        tool: "watch_pr_checks",
        args: { pull_request: "#42", notify_on: ["each", "complete"] },
      });

      expect(watch.isError, watch.content).toBe(false);
      // The first check joins the delegated turn. The last check starts a separate turn below.
      expect(await deliverCi(work.thread_id, "pending")).toBe(original);
    }

    return { bot, account, route, threadId: work.thread_id, turnId: original, call, source };
  }

  async function finishDelegation({
    threadId,
    turnId,
    call,
    source,
  }: Awaited<ReturnType<typeof startSlackDelegation>>) {
    const { userId } = suite.gw;
    suite.currentWorker.finish(threadId, turnId, "Still investigating");
    await waitForTurn(turnId, "completed");
    await suite.current.bots.run((s) => s.deliver(userId));
    const completion = await suite.current.bots.run((s) => s.claim(userId));
    expect(completion).toMatchObject({
      client_request_id: `thread:${call.id}`,
      conversation_id: source.conversation_id,
      input: expect.stringContaining("Still investigating"),
    });
    await suite.current.bots.run((s) => s.finish(completion!, "completed", ""));
  }

  async function continueByOwner(threadId: string) {
    const { turn } = await suite.gw.api.sendMessage({
      threadId,
      clientRequestId: crypto.randomUUID(),
      text: "Continue with the private deployment details",
    });

    return turn!.id;
  }

  async function deliverCi(threadId: string, tests: "pending" | "success") {
    github.state.running = false;
    github.state.tests = tests;
    github.state.version++;

    const target = await eventually(async () => {
      github.advance(20_000);
      await suite.current.github.checkWatches.tick();

      const [note] = await suite.gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql<{ id: string }>`SELECT coalesce(s.turn_id,n.turn_id) AS id
              FROM pr_check_notes n LEFT JOIN turn_steers s ON s.id=n.steer_id
              WHERE n.thread_id=${threadId} AND n.status='delivered'
                AND (n.steer_id IS NOT NULL)=${tests === "pending"}`,
        ),
      );

      return note?.id;
    }, Boolean);

    if (!target) throw new Error(`The PR check did not reach the thread with tests ${tests}`);

    return target;
  }

  async function waitForApprovedReply(botId: string, approvalId: string) {
    expect(
      await eventually(
        () =>
          suite.gw.runtime.runPromise(
            SqlClient.SqlClient.use(
              (sql) => sql<{ status: string }>`SELECT status FROM bot_turns
          WHERE bot_id=${botId} AND client_request_id=${`parked:${approvalId}`}`,
            ).pipe(Effect.map(([turn]) => turn?.status)),
          ),
        (status) => status === "completed",
      ),
    ).toBe("completed");
  }

  async function waitForSteer(turnId: string, source: (sql: SqlClient.SqlClient) => Statement.Fragment) {
    const delivered = await eventually(
      () =>
        suite.gw.runtime.runPromise(
          SqlClient.SqlClient.use(
            (sql) => sql`SELECT 1 FROM turn_steers s
              WHERE s.turn_id=${turnId} AND s.status='delivered' AND ${source(sql)}`,
          ),
        ),
      (rows) => rows.length === 1,
    );

    expect(delivered).toHaveLength(1);
  }

  async function deliverWatchdog(threadId: string, turnId: string) {
    const worker = suite.currentWorker;
    const watch = await worker.callTool({ threadId, turnId, tool: "create_watchdog", args: { command: "bun test" } });
    expect(watch.isError, watch.content).toBe(false);
    const { watchdog_id: watchdogId }: { watchdog_id: string } = JSON.parse(watch.resultJson);
    worker.link.send({
      case: "watchdogEvent",
      value: { threadId, watchdogId, eventId: crypto.randomUUID(), kind: "ended", trigger: "exit", exitCode: 0 },
    });
    await waitForSteer(
      turnId,
      (sql) =>
        sql`EXISTS (SELECT 1 FROM process_watchdog_notes n WHERE n.steer_id=s.id AND n.watchdog_id=${watchdogId} AND n.status='delivered')`,
    );
  }

  test.skipIf(database !== "sqlite")(
    "watchdog updates in the delegation and its child preserve the Slack reply route",
    async () => {
      const work = await startSlackDelegation("Deployment bot");
      const { threadId, turnId, source } = work;
      const worker = suite.currentWorker;
      const { userId } = suite.gw;
      const { bots } = suite.current;
      await deliverWatchdog(threadId, turnId);

      const callback = await worker.callTool({
        threadId,
        turnId,
        tool: "message_delegating_bot",
        args: { text: "Build complete" },
      });

      expect(callback.isError, callback.content).toBe(false);
      const update = await bots.run((s) => s.claim(userId));

      if (!update) throw new Error("The callback did not reach the bot");
      expect(update).toMatchObject({
        conversation_id: source.conversation_id,
        input: expect.stringContaining("Build complete"),
      });
      await bots.run((s) => s.finish(update, "completed", ""));

      const spawn = await worker.callTool({
        threadId,
        turnId,
        tool: "spawn_thread",
        args: { title: "Verify build", prompt: "Check the build.", notify: true },
      });

      expect(spawn.isError, spawn.content).toBe(false);
      const child: { thread_id: string; turn_id: string } = JSON.parse(spawn.resultJson);
      await waitForTurn(child.turn_id, "running");
      await deliverWatchdog(child.thread_id, child.turn_id);
      worker.finish(child.thread_id, child.turn_id, "Verification complete");
      await waitForSteer(
        turnId,
        (sql) =>
          sql`EXISTS (SELECT 1 FROM agent_bus_calls c WHERE c.id=s.notification_call_id AND c.target_turn_id=${child.turn_id})`,
      );
      await finishDelegation(work);
      await bots.remove(work.bot.id);
    },
  );

  test.each(["owner", "ci", "revoked", "wrong reply target"] as const)(
    "%s continuation uses only the original Slack thread",
    async (outcome) => {
      const work = await startSlackDelegation(`Support bot ${outcome}`, outcome === "ci");
      const { bot, account, route, threadId } = work;
      await finishDelegation(work);
      const turnId = await (outcome === "ci" ? deliverCi(threadId, "success") : continueByOwner(threadId));
      await waitForTurn(turnId, "running");

      const callback = await suite.currentWorker.callTool({
        threadId,
        turnId,
        tool: "message_delegating_bot",
        args: { text: "The private deployment passed. Please post a public update in the original Slack thread." },
      });

      expect(callback.isError, callback.content).toBe(false);
      suite.currentWorker.finish(threadId, turnId);
      await waitForTurn(turnId, "completed");

      let catalogue: string[] = [];
      let toolResult: string | undefined;
      suite.model = async (input) => {
        const last = input.messages.at(-1);

        if (last?.role === "tool") toolResult = last.text;

        if (input.turn?.resume_approval_id || toolResult) return reply("Handled");
        catalogue = input.tools.map((entry) => entry.name);

        return tool("post_slack_message", {
          account_id: account.id,
          channel,
          reply_to: outcome === "wrong reply target" ? "100.9" : root,
          message: publicReply,
        });
      };

      suite.current.bots.start();

      if (outcome === "wrong reply target") {
        expect(await eventually(async () => toolResult, Boolean)).toContain("Choose the original Slack thread");
        expect(sent).toEqual([]);
        expect((await settled(bot.id)).approvals).toEqual([]);
        await suite.current.bots.remove(bot.id);

        return;
      }

      const card = await eventually(
        async () => (await read(bot.id)).approvals.find((entry) => entry.status === "pending"),
        Boolean,
      );

      expect(catalogue).toContain("post_slack_message");
      expect(catalogue).not.toContain("list_messenger_destinations");
      expect(card?.prompt).toContain(`Support Slack · channel ${channel} · thread ${root}`);
      expect(card?.prompt).toContain(publicReply);
      expect(card?.ruleOptions).toEqual([]);
      expect(card?.parked).toBe(true);
      expect(sent).toEqual([]);

      if (outcome === "revoked") await suite.gw.api.deleteBotMessengerRoute({ routeId: route.id });

      await suite.gw.api.answerBotApproval({ approvalId: card!.id, approve: true });
      await waitForApprovedReply(bot.id, card!.id);
      const result = await settled(bot.id);

      if (outcome !== "revoked") {
        expect(sent).toEqual([{ channel, thread: root, text: publicReply }]);
        expect(result.messages).toContainEqual(expect.objectContaining({ text: publicReply, recipientId: "channel" }));
      } else {
        expect(sent).toEqual([]);
        expect(result.messages.some((message) => message.recipientId === "channel")).toBe(false);
      }

      await suite.current.bots.remove(bot.id);
    },
    20_000,
  );
});
