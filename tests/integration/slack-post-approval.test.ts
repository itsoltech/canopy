import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentToolCallSchema, PermissionMode, Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { botEntries, layoutChat } from "@canopy/domain/bot-chat";
import { oauthRedirectUrl } from "../../apps/gateway/src/connectors/catalog.ts";
import { eventually } from "./support/gateway.ts";
import { fakeConnector } from "./support/connector.ts";
import { harnessBots, type HarnessBots } from "./support/harness-bots.ts";
import { slackOAuthFixture } from "./support/slack-oauth.ts";

describe.skipIf(!dockerAvailable)("direct Slack posts through gateway and worker", () => {
  const mcp = fakeConnector({ userToken: true });
  const slack = slackOAuthFixture();
  const standaloneToken = "xoxb-standalone-fixture";
  const posts: { fields: URLSearchParams; usedBotToken: boolean; usedStandaloneToken: boolean }[] = [];
  const fileRequests: { path: string; body: Record<string, string> | Uint8Array }[] = [];
  let f: HarnessBots;
  let connected: Awaited<ReturnType<typeof connectSlackBots>>;

  beforeAll(async () => {
    f = await harnessBots({
      messengerTransport: {
        ...slack.transport,
        fetch: async (input, init) => {
          const request = new Request(input, init);
          const { pathname } = new URL(request.url);
          const authorization = request.headers.get("authorization");
          const usedStandaloneToken = authorization === `Bearer ${standaloneToken}`;

          if (pathname === "/api/auth.test" && usedStandaloneToken)
            return Response.json({ ok: true, team_id: "TSTANDALONE", bot_id: "BSTANDALONE", user_id: "USTANDALONE" });

          if (pathname === "/upload/FREPORT") {
            fileRequests.push({ path: pathname, body: new Uint8Array(await request.arrayBuffer()) });

            return new Response("OK");
          }

          if (pathname === "/api/files.getUploadURLExternal" || pathname === "/api/files.completeUploadExternal") {
            fileRequests.push({ path: pathname, body: Object.fromEntries(new URLSearchParams(await request.text())) });

            return Response.json(
              pathname === "/api/files.getUploadURLExternal"
                ? { ok: true, file_id: "FREPORT", upload_url: new URL("/upload/FREPORT", request.url).href }
                : { ok: true, files: [{ id: "FREPORT" }] },
            );
          }

          if (pathname !== "/api/chat.postMessage") return fetch(request);
          const fields = new URLSearchParams(await request.text());
          const usedBotToken = authorization?.startsWith("Bearer xoxe.xoxb-") === true;
          posts.push({ fields, usedBotToken, usedStandaloneToken });

          return Response.json({ ok: true, channel: fields.get("channel"), ts: `1234.00000${posts.length}` });
        },
      },
    });
    connected = await connectSlackBots();
  }, 60_000);
  afterAll(async () => {
    await f?.close();
    await slack.close();
    await mcp.close();
  });

  async function connectSlackBots() {
    const { api, core, userId } = f.gw;
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");
    const fileBot = await f.add(Provider.CODEX, f.workerId, "full_auto");
    await api.saveConnectorOAuthApp({
      connectorType: "slack",
      ...mcp.registeredApp(oauthRedirectUrl()),
      issuer: mcp.issuer,
    });

    const account = (
      await api.saveConnectorAccount({ connectorType: "slack", name: "Work Slack", url: mcp.url, authKind: "oauth" })
    ).account!;

    const request = {
      accountId: account.id,
      browserBinding: "b".repeat(43),
      redirectUri: "http://127.0.0.1:19129/api/connectors/oauth/callback",
    };

    const start = await api.beginConnectorOAuth(request);
    const back = new URL((await fetch(start.authorizationUrl, { redirect: "manual" })).headers.get("location")!);

    const connected = await api.completeConnectorOAuth({
      state: back.searchParams.get("state")!,
      code: back.searchParams.get("code")!,
      browserBinding: request.browserBinding,
      issuer: mcp.issuer,
    });

    expect(connected.error).toBe("");
    await api.setConnectorAccess({
      accountId: account.id,
      expectedRevision: connected.account!.revision,
      botIds: [bot.id, fileBot.id],
    });
    const catalog = () => core.connectors.tools(userId, { botId: bot.id });
    expect((await catalog()).some((tool) => tool.name.endsWith("__canopy_post_slack"))).toBe(false);

    await api.saveMessengerAccount({ name: "Work Slack", connectorAccountId: account.id, appToken: "xapp-fixture" });
    const messaging = await api.beginConnectorOAuth({ ...request, slackMessaging: true });
    expect(
      (
        await api.completeConnectorOAuth({
          ...slack.consent(messaging.authorizationUrl),
          browserBinding: request.browserBinding,
        })
      ).error,
    ).toBe("");
    const post = (await catalog()).find((tool) => tool.name.endsWith("__canopy_post_slack"))!;
    expect(post.readOnly).toBe(false);

    return { account, bot, fileBot, post };
  }

  test("a standing rule is explicit, scoped to a destination, and revocable", async () => {
    const { api, core, userId } = f.gw;
    const { account, bot, fileBot, post } = connected;
    const thread = await f.thread(Provider.CODEX);
    expect(
      (await core.connectors.tools(userId, { projectId: thread.projectId, workerId: f.workerId })).some(
        (tool) => tool.name === post.name,
      ),
    ).toBe(false);

    const replyIn = (channel: string, parent: string) =>
      f.tool(bot.id, post.name, { channel, reply_to: parent, message: "**Follow-up** <done>" });

    const pending = async () =>
      (
        await eventually(
          () => f.read(bot.id),
          (view) => view.approvals.some((card) => card.status === "pending"),
          10_000,
        )
      ).approvals.find((card) => card.status === "pending")!;

    await replyIn("C123", "1234.123456");
    const first = await pending();
    expect(posts).toHaveLength(0);
    expect(first.ruleOptions).toHaveLength(1);
    expect(first.fields.map((field) => field.label).sort()).toEqual(["Channel", "Message", "Reply to"]);
    const rule = first.ruleOptions[0]!;
    expect(rule).toMatchObject({ targetId: account.id, toolName: "C123" });
    await api.answerBotApproval({ approvalId: first.id, approve: true, ruleOptionId: rule.id });
    await f.settled(bot.id);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.usedBotToken).toBe(true);
    expect(Object.fromEntries(posts[0]!.fields)).toMatchObject({
      channel: "C123",
      text: "Follow-up &lt;done&gt;",
      thread_ts: "1234.123456",
    });
    expect(JSON.parse(posts[0]!.fields.get("blocks") ?? "null")).toEqual([
      {
        type: "rich_text",
        elements: [
          {
            type: "rich_text_section",
            elements: [
              { type: "text", text: "Follow-up", style: { bold: true } },
              { type: "text", text: " " },
              { type: "text", text: "<done>" },
            ],
          },
        ],
      },
    ]);

    await f.tool(bot.id, "create_routine", {
      title: "Post a release update",
      instructions: `TOOL:${post.name}\nARGS:{"channel":"C123","reply_to":"1234.234567","message":"Release update"}`,
      cron: "0 0 * * *",
      timezone: "UTC",
    });
    const routine = (await f.settled(bot.id)).routines[0]!;

    const runRoutine = async () => {
      await f.query("UPDATE bot_routines SET next_run_at=now() WHERE id=$1", [routine.id]);
      await core.bots.tick();
    };

    await runRoutine();

    const second = await eventually(
      () => f.read(bot.id),
      (view) => view.routines[0]?.lastOutcome === "Completed background actions",
    );

    expect(second.routines[0]?.lastOutcome).toBe("Completed background actions");
    expect(second.approvals.at(-1)).toMatchObject({ routineTitle: routine.title, allowedByRule: { id: rule.id } });
    expect(posts).toHaveLength(2);
    expect(posts[1]?.fields.get("thread_ts")).toBe("1234.234567");
    expect(mcp.calls).toEqual([]);

    await replyIn("C456", "1234.345678");
    const other = await pending();
    expect(other.allowedByRule).toBeUndefined();
    await api.answerBotApproval({ approvalId: other.id, approve: false });
    await f.settled(bot.id);
    await api.deleteBotApprovalRule({ botId: bot.id, ruleId: rule.id });
    await runRoutine();
    const revoked = await pending();
    expect(revoked.routineTitle).toBe(routine.title);
    expect(revoked.allowedByRule).toBeUndefined();
    expect(posts).toHaveLength(2);
    await api.answerBotApproval({ approvalId: revoked.id, approve: false });

    const declined = await eventually(
      () => f.read(bot.id),
      (view) => view.routines[0]?.lastOutcome === "Action declined",
    );

    expect(declined.routines[0]?.lastOutcome).toBe("Action declined");

    const current = (await api.listConnectors({})).accounts.find((item) => item.id === account.id)!;
    await api.setConnectorAccess({
      accountId: account.id,
      expectedRevision: current.revision,
      botIds: [bot.id, fileBot.id],
      projectIds: [thread.projectId],
    });

    const turn = await api.sendMessage({
      threadId: thread.id,
      text: "HOLD:slack-post",
      clientRequestId: crypto.randomUUID(),
      permissionMode: PermissionMode.ASK,
    });

    const connectorState = async () =>
      (await api.getThreadPanel({ threadId: thread.id })).connectors.find((item) => item.accountId === account.id)
        ?.sessionState;

    expect(await eventually(connectorState, (state) => state === "available", 15_000)).toBe("available");

    const active = await eventually(
      () => f.query("SELECT id FROM turns WHERE id=$1 AND status='running'", [turn.turn!.id]),
      (rows) => rows.length === 1,
    );

    expect(active).toHaveLength(1);
    const callId = Bun.randomUUIDv7();

    const toolCall = create(AgentToolCallSchema, {
      callId,
      threadId: thread.id,
      turnId: turn.turn!.id,
      connectorAccountId: account.id,
      toolName: post.name,
      argumentsJson: JSON.stringify({ channel: "C123", message: "Thread update" }),
    });

    const waiting = core.connectors.handle(toolCall, f.workerId);
    expect(
      await eventually(
        () => f.query("SELECT id FROM interaction_requests WHERE id=$1 AND status='pending'", [callId]),
        (rows) => rows.length > 0,
      ),
    ).toHaveLength(1);
    expect(posts).toHaveLength(2);
    await api.answerInteraction({ requestId: callId, allow: true });
    const sent = await waiting;
    expect(sent.isError).toBe(false);
    expect(sent.content).toContain("https://app.slack.com/archives/C123/p1234000003");
    expect(JSON.parse((await core.connectors.handle(toolCall, f.workerId)).content)).toEqual(JSON.parse(sent.content));
    expect(posts).toHaveLength(3);
    await f.release("slack-post");
    await f.finished(thread.id, turn.turn!.id);
  }, 45_000);

  test("a private bot chat shares a file-only reply and rejects files from another chat", async () => {
    const { api } = f.gw;
    const { bot, fileBot, post } = connected;
    const target = { channel: "CFINANCE", reply_to: "1700000000.001234" };
    const bytes = new TextEncoder().encode("item,cost\r\nCrème,42 €\r\n");
    const postsBefore = posts.length;

    async function attach(botId: string, data: Uint8Array) {
      const { attachment } = await api.uploadAttachment({ botId, name: "report.csv", data });
      await api.sendBotMessage({ botId, attachmentIds: [attachment!.id], clientRequestId: crypto.randomUUID() });
      await f.settled(botId);

      return attachment!.id;
    }

    expect(JSON.parse(post.inputSchemaJson)).toMatchObject({
      properties: { attachment_ids: { type: "array", items: { type: "string" } } },
      required: ["channel"],
    });
    const own = await attach(fileBot.id, bytes);
    const foreign = await attach(bot.id, new TextEncoder().encode("item,cost\r\nPrivate,100 €\r\n"));
    await f.tool(fileBot.id, post.name, { ...target, attachment_ids: [own] });

    const card = await eventually(
      async () => (await f.read(fileBot.id)).approvals.find((approval) => approval.status === "pending"),
      Boolean,
    );

    expect(card?.fields.find((field) => field.label === "Files")?.value).toContain("report.csv");
    expect(fileRequests).toEqual([]);
    await api.answerBotApproval({ approvalId: card!.id, approve: true, ruleOptionId: card!.ruleOptions[0]!.id });
    const delivered = await f.settled(fileBot.id);
    expect(delivered.messages.at(-1)?.text).toMatch(/shared 1 file/i);
    expect(fileRequests).toEqual([
      { path: "/api/files.getUploadURLExternal", body: { filename: "report.csv", length: String(bytes.byteLength) } },
      { path: "/upload/FREPORT", body: bytes },
      {
        path: "/api/files.completeUploadExternal",
        body: {
          channel_id: target.channel,
          thread_ts: target.reply_to,
          files: JSON.stringify([{ id: "FREPORT", title: "report.csv" }]),
        },
      },
    ]);
    expect(posts).toHaveLength(postsBefore);

    await f.tool(fileBot.id, post.name, { ...target, attachment_ids: [own, foreign] });
    expect((await f.settled(fileBot.id)).messages.at(-1)?.text).toContain("unavailable in the current conversation");
    expect(fileRequests).toHaveLength(3);
    expect(posts).toHaveLength(postsBefore);
  }, 30_000);

  test("a full-auto bot needs approval to post through standalone Slack and loses access when its route is removed", async () => {
    const { api, core, userId } = f.gw;
    const bot = await f.add(Provider.CODEX, f.workerId, "full_auto");

    const { account } = await api.saveMessengerAccount({
      name: "Standalone Slack",
      appToken: "xapp-standalone-fixture",
      botToken: standaloneToken,
    });

    expect(account?.requiresSlackUser).toBe(false);
    expect(await core.connectors.tools(userId, { botId: bot.id })).toEqual([]);
    const accountId = account!.id;
    const channel = "CANNOUNCEMENTS";
    const otherChannel = "CRELEASES";

    const { route } = await api.saveBotMessengerRoute({
      route: {
        botId: bot.id,
        accountId,
        channelIds: [channel, otherChannel],
        userIds: ["UOWNER"],
        mentions: true,
        delivery: "notify",
      },
    });

    const pending = () =>
      eventually(
        async () => (await f.read(bot.id)).approvals.find((card) => card.status === "pending"),
        Boolean,
        10_000,
      );

    const postsBefore = posts.length;
    const replyTo = "1700000000.001234";
    await f.tool(bot.id, "post_slack_message", {
      account_id: accountId,
      channel,
      reply_to: replyTo,
      message: "Release announced",
    });

    const first = await pending();
    expect(first?.ruleOptions).toEqual([
      expect.objectContaining({ kind: "slack_post", targetId: accountId, toolName: channel }),
    ]);
    expect(posts).toHaveLength(postsBefore);
    const rule = first!.ruleOptions[0]!;
    await api.answerBotApproval({ approvalId: first!.id, approve: true, ruleOptionId: rule.id });
    const delivered = await f.settled(bot.id);

    expect(posts).toHaveLength(postsBefore + 1);
    const posted = posts.at(-1)!;
    expect(posted.usedStandaloneToken).toBe(true);
    expect(Object.fromEntries(posted.fields)).toMatchObject({
      channel,
      thread_ts: replyTo,
      text: "Release announced",
    });
    expect(delivered.messages.at(-1)?.text).toContain(
      `https://app.slack.com/archives/${channel}/p123400000${postsBefore + 1}`,
    );

    await f.tool(bot.id, "post_slack_message", { account_id: accountId, channel, message: "Release update" });
    const allowed = await f.settled(bot.id);
    expect(allowed.approvals.at(-1)?.allowedByRule).toMatchObject({ id: rule.id });
    const history = layoutChat({ entries: botEntries(allowed), participants: new Map(), me: "me", kind: "direct" });

    const deliveries = history.flatMap((row) =>
      row.kind === "message" && row.message.publication ? [row.message.publication] : [],
    );

    expect(deliveries.map((post) => [post.preview, post.rule?.id])).toEqual([
      ["Release announced", undefined],
      ["Release update", rule.id],
    ]);
    expect(history.filter((row) => row.kind === "approval").map((row) => row.id)).toEqual([first!.id]);
    expect(posts).toHaveLength(postsBefore + 2);
    expect(posts.at(-1)!.fields.has("thread_ts")).toBe(false);

    await f.tool(bot.id, "post_slack_message", {
      account_id: accountId,
      channel: otherChannel,
      message: "Release schedule",
    });
    const second = await pending();
    expect(second?.ruleOptions[0]).toMatchObject({ kind: "slack_post", targetId: accountId, toolName: otherChannel });
    expect(posts).toHaveLength(postsBefore + 2);
    await api.deleteBotMessengerRoute({ routeId: route!.id });
    await api.answerBotApproval({ approvalId: second!.id, approve: true });

    const blocked = await f.settled(bot.id);
    expect(blocked.messages.at(-1)?.text).toContain("Choose a destination from your active Slack subscriptions.");
    expect(posts).toHaveLength(postsBefore + 2);
  }, 30_000);
});
