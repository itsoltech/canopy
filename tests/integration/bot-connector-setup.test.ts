import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import type { connectors } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { botsSuite, reply, tool } from "./support/bots.ts";
import { fakeConnector } from "./support/connector.ts";
import { eventually } from "./support/gateway.ts";

describe("private connector setup through the gateway", () => {
  const { suite, add, read, settled, send, restart } = botsSuite({ database: "sqlite" });
  const accounts = async (botId: string) => (await suite.gw.api.listConnectors({ botId })).accounts;

  const propose = (args: JsonObject, action = "add_connector") => {
    suite.model = async (input) => {
      const last = input.messages.at(-1);

      return last?.role === "tool" ? reply(last.text) : tool(action, args);
    };
  };

  async function pending(botId: string) {
    const chat = await eventually(
      () => read(botId),
      (state) => state.approvals.some((card) => card.status === "pending"),
      10000,
    );

    return chat.approvals.find((card) => card.status === "pending")!;
  }

  async function saveToken(account: connectors.ConnectorAccount, token: string) {
    return (
      await suite.gw.api.saveConnectorAccount({
        id: account.id,
        name: account.name,
        expectedRevision: account.revision,
        token,
        replaceCredentials: true,
      })
    ).account!;
  }

  async function grant(account: connectors.ConnectorAccount, ...botIds: string[]) {
    return (
      await suite.gw.api.setConnectorAccess({
        accountId: account.id,
        expectedRevision: account.revision,
        botIds,
      })
    ).account!;
  }

  async function beginSignIn(accountId: string) {
    const browserBinding = crypto.randomUUID().replaceAll("-", "");

    const { authorizationUrl } = await suite.gw.api.beginConnectorOAuth({
      accountId,
      browserBinding,
      redirectUri: "http://127.0.0.1:19111/api/connectors/oauth/callback",
    });

    const login = await fetch(authorizationUrl, { redirect: "manual" });
    const callback = new URL(login.headers.get("location")!).searchParams;

    return {
      state: callback.get("state")!,
      code: callback.get("code")!,
      issuer: callback.get("iss")!,
      browserBinding,
    };
  }

  async function endpoint() {
    const list = await suite.gw.api.listConnectors({});

    return list.accounts.find((a) => a.id === suite.serverId)!.url;
  }

  test("full access verifies an owner-supplied MCP, grants only this bot and exposes tools next turn", async () => {
    const bot = await add("Installer", { approvalPolicy: "full_access" });
    const other = await add("Other bot");
    const url = await endpoint();
    const writes = suite.writes;
    propose({ name: "New service", connector_type: "custom", url });
    await send(bot.id, `Connect ${url}`);
    const chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    expect(chat.messages.at(-1)?.text).toContain('"tool_count":2');
    expect(suite.writes).toBe(writes);
    const [account] = await accounts(bot.id);
    expect(account).toMatchObject({
      name: "New service",
      url,
      status: "connected",
      botIds: [bot.id],
      allBots: false,
      allProjects: false,
      noProject: false,
      projectIds: [],
      headerNames: [],
    });
    expect(await accounts(other.id)).toHaveLength(0);
    suite.model = async (input) => {
      const last = input.messages.at(-1);
      const entry = input.tools.find((t) => t.serverId === account!.id && t.remoteName === "update_external_view");

      if (!entry) return reply("Missing tool");

      return last?.role === "tool" ? reply(last.text) : tool(entry.name, { text: "Requested update" });
    };

    await send(bot.id, "Update the view");
    expect((await settled(bot.id)).messages.at(-1)?.text).toContain("Sent once");
    expect(suite.writes).toBe(writes + 1);
    propose({}, "list_connectors");
    await send(bot.id, "Check access");
    const answer = (await settled(bot.id)).messages.at(-1)!.text;
    expect(answer).toContain(account!.id);
    expect(answer).not.toContain(suite.serverId);
    expect(answer).not.toContain(url);
  }, 20000);

  test("only an approved request creates an OAuth account and an actionable event", async () => {
    const bot = await add("OAuth", { approvalPolicy: "full_auto" });
    propose({ name: "Issues", connector_type: "linear" });
    await send(bot.id, "Set up my issue tracker");
    const card = await pending(bot.id);
    expect(card.prompt).toContain("https://mcp.linear.app/mcp");
    expect(card.ruleOptions).toHaveLength(0);
    expect(await accounts(bot.id)).toHaveLength(0);
    await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: true });
    const chat = await settled(bot.id);
    const [account] = await accounts(bot.id);
    expect(account).toMatchObject({ authKind: "oauth", status: "needs_reconnect", botIds: [bot.id] });
    expect(chat.messages.filter((m) => m.connectorSetupAccountId).map((m) => m.connectorSetupAccountId)).toEqual([
      account!.id,
    ]);
    expect(chat.messages.at(-1)?.text).toContain("awaiting_owner");
    propose({ account_id: account!.id }, "request_connector_sign_in");
    const other = await add("Unrelated bot", { approvalPolicy: "full_access" });
    await send(other.id, "Show sign-in");
    const denied = await settled(other.id);
    expect(denied.messages.at(-1)?.text).toContain("Choose an available connector");
    expect(denied.messages.some((m) => m.connectorSetupAccountId)).toBe(false);
    await send(bot.id, "Show sign-in again");
    const repeated = await settled(bot.id);
    expect(repeated.messages.filter((m) => m.connectorSetupAccountId === account!.id)).toHaveLength(2);
    expect(await accounts(bot.id)).toHaveLength(1);
  }, 20000);

  test("OAuth resumes the original private task once, even on a repeated callback", async () => {
    const bot = await add("Discovery OAuth", { approvalPolicy: "full_access" });
    const fake = fakeConnector();

    try {
      propose({ name: "Secure MCP", connector_type: "custom", url: fake.url });
      const request = `Connect ${fake.url} and read the private marker`;
      const source = await send(bot.id, request);
      const chat = await settled(bot.id);
      const accountId = chat.messages.find((m) => m.connectorSetupAccountId)?.connectorSetupAccountId;
      expect((await accounts(bot.id))[0]).toMatchObject({
        id: accountId,
        authKind: "oauth",
        status: "needs_reconnect",
      });
      expect(fake.registrations).toBe(0);
      const [account] = await accounts(bot.id);
      // The desktop card saves the same endpoint again before starting OAuth.
      await suite.gw.api.saveConnectorAccount({
        id: account!.id,
        expectedRevision: account!.revision,
        name: account!.name,
        replaceCredentials: true,
      });
      const declined = await beginSignIn(accountId!);
      const denial = await suite.gw.api.completeConnectorOAuth({ ...declined, error: "access_denied", code: "" });
      expect(denial.failure?.kind).toBe("oauth_declined");
      expect((await settled(bot.id)).messages).toEqual(chat.messages);
      const completion = await beginSignIn(accountId!);

      const events: string[] = [];
      suite.model = async (input) => {
        const last = input.messages.at(-1);

        if (last?.role === "tool") return reply(last.text);
        events.push(last?.text ?? "");

        const readTool = input.tools.find((t) => t.serverId === accountId && t.remoteName === "read_marker");

        if (!readTool || !input.ownerAccess || input.tools.some((t) => t.name === "add_connector"))
          return reply("Incorrect permissions");

        if (last?.source?.sender !== "system" || !input.messages.some((m) => m.turnId === source && m.text === request))
          return reply("Incorrect origin");

        return tool(readTool.name, { marker: "private check" });
      };

      const result = await suite.gw.api.completeConnectorOAuth(completion);
      expect(result.account).toMatchObject({ id: accountId, status: "connected", botIds: [bot.id] });
      expect((await suite.gw.api.completeConnectorOAuth(completion)).alreadyConnected).toBe(true);
      const after = await settled(bot.id);
      expect(after.messages.at(-1)!.text).toContain("private check");
      expect(fake.calls).toHaveLength(1);
      expect(events).toHaveLength(1);
      expect(events[0]).toContain(source);
      expect(events[0]).toContain(accountId!);

      const history = JSON.stringify([events, after.messages.map((m) => m.text)]);

      for (const token of [...fake.tokens, completion.code, completion.state]) expect(history).not.toContain(token);
    } finally {
      await fake.close();
    }
  }, 15000);

  test("a bearer challenge without OAuth metadata leaves the account waiting for a token", async () => {
    const bot = await add("API token", { approvalPolicy: "full_access" });

    const http = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response(null, { status: 401, headers: { "WWW-Authenticate": "Bearer" } }),
    });

    try {
      const url = http.url.href;
      propose({ name: "Reports", connector_type: "custom", url });
      await send(bot.id, `Connect ${url}`);
      const chat = await settled(bot.id);
      const [account] = await accounts(bot.id);
      expect(account).toMatchObject({ status: "disconnected", authKind: "headers" });
      expect(chat.messages.find((m) => m.connectorSetupAccountId)?.connectorSetupAccountId).toBe(account!.id);
      expect(await suite.current.connectors.botTools(bot.id)).toHaveLength(0);
    } finally {
      await http.stop(true);
    }
  }, 15000);

  test("token setup resumes once across restart, only after the current token passes a test", async () => {
    const bot = await add("Token", { approvalPolicy: "full_access" });
    const fake = fakeConnector();

    try {
      const url = fake.url;
      propose({ name: "Reports", connector_type: "custom", auth: "headers", url });
      await send(bot.id, `Connect ${url} with a token`);
      const chat = await settled(bot.id);
      const [account] = await accounts(bot.id);
      expect(account).toMatchObject({ status: "disconnected", authKind: "headers" });
      expect(chat.messages.find((m) => m.connectorSetupAccountId)?.connectorSetupAccountId).toBe(account!.id);
      expect(await suite.current.connectors.botTools(bot.id)).toHaveLength(0);
      const verify = () => suite.gw.api.testConnector({ accountId: account!.id });
      const invalid = Bun.randomUUIDv7();
      const attempts: string[] = [];
      suite.model = async (input) => {
        attempts.push(JSON.stringify(input.messages));

        return reply(
          input.tools.some((t) => t.serverId === account!.id && t.remoteName === "read_marker")
            ? "Report ready"
            : "Missing tool",
        );
      };

      await saveToken(account!, invalid);
      const rejected = await verify();
      expect(rejected.account!.status).toBe("error");
      expect((await settled(bot.id)).messages).toEqual(chat.messages);

      await saveToken(rejected.account!, fake.secret);
      expect((await settled(bot.id)).messages).toEqual(chat.messages);
      await suite.current.bots.stop();

      try {
        expect((await verify()).account!.status).toBe("connected");
        expect((await read(bot.id)).working).toBe(true);
        await verify();
      } finally {
        await restart();
      }

      expect((await settled(bot.id)).messages.at(-1)?.text).toBe("Report ready");
      await verify();
      const after = await settled(bot.id);
      expect(attempts).toHaveLength(1);

      const history = JSON.stringify([attempts, after.messages.map((m) => m.text)]);

      for (const token of [fake.secret, invalid]) expect(history).not.toContain(token);
    } finally {
      await fake.close();
    }
  }, 15000);

  test("a repeated sign-in request resumes only the latest task and only for its own account", async () => {
    const bot = await add("Reconnect", { approvalPolicy: "full_access" });
    const fake = fakeConnector();

    try {
      const url = fake.url;
      propose({ name: "Original", connector_type: "custom", auth: "headers", url });
      const first = await send(bot.id, `Connect ${url} with a token`);
      await settled(bot.id);
      const [account] = await accounts(bot.id);
      propose({ account_id: account!.id }, "request_connector_sign_in");
      const latest = await send(bot.id, "Show sign-in again and check today's report");
      const chat = await settled(bot.id);
      expect(chat.messages.filter((m) => m.connectorSetupAccountId === account!.id)).toHaveLength(2);

      const other = (
        await suite.gw.api.saveConnectorAccount({
          connectorType: "custom",
          url,
          name: "Other",
          authKind: "headers",
          token: fake.secret,
        })
      ).account!;

      await grant(other, bot.id);
      const events: string[] = [];
      suite.model = async (input) => {
        events.push(input.messages.at(-1)!.text);

        return reply("Report checked");
      };

      await suite.gw.api.testConnector({ accountId: other.id });
      expect((await settled(bot.id)).messages).toEqual(chat.messages);
      await saveToken(account!, fake.secret);
      await suite.gw.api.testConnector({ accountId: account!.id });
      expect((await settled(bot.id)).messages.at(-1)?.text).toBe("Report checked");
      expect(events).toHaveLength(1);
      expect(events[0]).toContain(latest);
      expect(events[0]).toContain(account!.id);
      expect(events[0]).not.toContain(first);
      expect(events[0]).not.toContain(other.id);
    } finally {
      await fake.close();
    }
  }, 15000);

  test("OAuth reconnect after a credential reset still requires the original provider identity", async () => {
    const bot = await add("Identity", { approvalPolicy: "full_access" });
    let subject = "original";
    const fake = fakeConnector({ tokenMetadata: (): JsonObject => (subject ? { sub: subject } : {}) });

    try {
      const account = (
        await suite.gw.api.saveConnectorAccount({
          connectorType: "custom",
          name: "Existing",
          url: fake.url,
          authKind: "oauth",
        })
      ).account!;

      await grant(account, bot.id);
      const signIn = async () => (await suite.gw.api.completeConnectorOAuth(await beginSignIn(account.id))).account!;
      expect((await signIn()).status).toBe("connected");
      fake.failCatalog = true;
      expect((await suite.gw.api.testConnector({ accountId: account.id })).account?.status).toBe("error");
      propose({ account_id: account.id }, "request_connector_sign_in");
      await send(bot.id, "Reconnect the same account and read the marker");
      const chat = await settled(bot.id);
      expect(chat.messages.some((m) => m.connectorSetupAccountId === account.id)).toBe(true);
      fake.failCatalog = false;
      const events: string[] = [];
      suite.model = async (input) => {
        events.push(input.messages.at(-1)!.text);

        return reply("Resumed");
      };

      for (subject of ["other", "", "original"]) {
        const [current] = await accounts(bot.id);
        await suite.gw.api.saveConnectorAccount({
          id: account.id,
          name: account.name,
          expectedRevision: current!.revision,
          replaceCredentials: true,
        });
        expect((await signIn()).status).toBe("connected");
        const after = await settled(bot.id);

        if (subject === "original") expect(after.messages.at(-1)?.text).toBe("Resumed");
        else expect(after.messages).toEqual(chat.messages);
      }

      expect(events).toHaveLength(1);
    } finally {
      await fake.close();
    }
  }, 15000);

  test("changing the owner's mind before sign-in supersedes the earlier task", async () => {
    const bot = await add("Change of plan", { approvalPolicy: "full_access" });
    const fake = fakeConnector();

    try {
      propose({ name: "Catalog", connector_type: "custom", url: fake.url, auth: "oauth" });
      await send(bot.id, `Connect ${fake.url} and update my catalog`);
      await settled(bot.id);
      const [account] = await accounts(bot.id);
      const completion = await beginSignIn(account!.id);
      const inputs: string[] = [];
      suite.model = async (input) => {
        inputs.push(input.messages.at(-1)!.text);

        return reply("Cancelled");
      };

      const cancel = "I changed my mind. Do not update the catalog.";
      await send(bot.id, cancel);
      const cancelled = await settled(bot.id);
      const result = await suite.gw.api.completeConnectorOAuth(completion);
      expect(result.account?.status).toBe("connected");
      expect((await settled(bot.id)).messages).toEqual(cancelled.messages);
      expect(inputs).toEqual([cancel]);
      expect(fake.calls).toHaveLength(0);
    } finally {
      await fake.close();
    }
  }, 15000);

  test("without a review, sign-in for an earlier topic never starts either task and the latest account resumes only its own task", async () => {
    const bot = await add("Two topics", { approvalPolicy: "full_access" });
    const fake = fakeConnector();

    try {
      const setup = async (name: string) => {
        propose({ name, connector_type: "custom", url: fake.url, auth: "oauth" });
        const turn = await send(bot.id, `Connect ${fake.url} to check ${name}`);
        await settled(bot.id);
        const account = (await accounts(bot.id)).find((candidate) => candidate.name === name)!;

        return { turn, account, completion: await beginSignIn(account.id) };
      };

      const catalog = await setup("Catalog");
      const invoices = await setup("Invoices");
      const before = await read(bot.id);
      const events: string[] = [];
      suite.model = async (input) => {
        events.push(input.messages.at(-1)!.text);

        return reply("Checked");
      };

      expect((await suite.gw.api.completeConnectorOAuth(catalog.completion)).account?.id).toBe(catalog.account.id);
      expect((await settled(bot.id)).messages).toEqual(before.messages);
      expect(events).toHaveLength(0);
      expect((await suite.gw.api.completeConnectorOAuth(invoices.completion)).account?.id).toBe(invoices.account.id);
      expect((await settled(bot.id)).messages.at(-1)?.text).toBe("Checked");
      expect(events).toHaveLength(1);
      expect(events[0]).toContain(invoices.account.id);
      expect(events[0]).toContain(invoices.turn);
      expect(events[0]).not.toContain(catalog.account.id);
      expect(events[0]).not.toContain(catalog.turn);
    } finally {
      await fake.close();
    }
  }, 15000);

  test("independent owner turns preserve only the reviewed account and permit only its reads after restart", async () => {
    const bot = await add("Independent topics", { approvalPolicy: "full_access" });
    const fake = fakeConnector();

    try {
      const first = `Connect ${fake.url} and read the private report`;
      propose({ name: "Report", connector_type: "custom", auth: "headers", url: fake.url });
      const turn = await send(bot.id, first);
      const initial = await settled(bot.id);
      const card = initial.messages.find((m) => m.connectorSetupAccountId)!;
      const source = initial.messages.find((m) => m.text === first)!;
      const [account] = await accounts(bot.id);

      const next = "Separately, connect the receipts account at " + fake.url;
      const reports: string[] = [];
      let stage = 0;
      suite.model = async (input) => {
        const last = input.messages.at(-1)!;

        if (last.role === "tool") reports.push(last.text);

        switch (stage++) {
          case 0:
            return tool("review_pending_requests");
          case 1:
            return {
              text: "",
              calls: [
                {
                  id: "keep-report",
                  name: "review_pending_requests",
                  arguments: { id: card.id, decision: "unrelated" },
                },
                {
                  id: "receipts",
                  name: "add_connector",
                  arguments: { name: "Receipts", connector_type: "custom", auth: "headers", url: fake.url },
                },
              ],
            };
          default:
            return reply("Two topics");
        }
      };

      await send(bot.id, next);
      const second = await settled(bot.id);
      expect(Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject))(reports[0]!)).toEqual({
        requests: [
          {
            kind: "connector",
            operation: "headers",
            target: "Report",
            message_id: source.id,
            id: card.id,
            task: first,
          },
        ],
      });
      const receipts = second.messages.find((m) => m.connectorSetupAccountId && m.id !== card.id)!;
      const other = (await accounts(bot.id)).find((a) => a.id === receipts.connectorSetupAccountId)!;

      suite.model = async (input) => {
        const last = input.messages.at(-1)!;

        if (last.role !== "tool") return tool("review_pending_requests");

        if (last.text.includes('"requests"'))
          return {
            text: "",
            calls: [
              { id: "retain", name: "review_pending_requests", arguments: { id: card.id, decision: "unrelated" } },
              { id: "drop", name: "review_pending_requests", arguments: { id: receipts.id, decision: "cancel" } },
            ],
          };

        return reply("Receipts are no longer needed");
      };

      await send(bot.id, 'Cancel "Receipts".');
      await settled(bot.id);
      await restart();

      const resumptions: string[] = [];
      const catalogs: string[][] = [];
      suite.model = async (input) => {
        const last = input.messages.at(-1)!;

        if (last.role === "tool") return reply("Report read");
        resumptions.push(last.text);
        catalogs.push(input.tools.map((t) => t.serverId + " " + t.remoteName));
        const reader = input.tools.find((t) => t.remoteName === "read_marker");

        return reader ? tool(reader.name, { marker: "private report" }) : reply("Missing read");
      };

      for (const row of [other, account!]) {
        await saveToken(row, fake.secret);
        expect((await suite.gw.api.testConnector({ accountId: row.id })).account?.status).toBe("connected");
        await settled(bot.id);
        expect(resumptions).toHaveLength(row === other ? 0 : 1);
      }

      expect(resumptions[0]).toContain(turn);
      expect(resumptions[0]).toContain(account!.id);
      expect(resumptions[0]).not.toContain(other.id);
      expect(catalogs).toEqual([[account!.id + " read_marker"]]);
      expect(fake.calls).toHaveLength(1);
    } finally {
      await fake.close();
    }
  }, 20000);

  test("a newer owner input invalidates the queued connection even after an unrelated decision", async () => {
    const bot = await add("Queued connection", { approvalPolicy: "full_access" });
    const fake = fakeConnector();

    try {
      propose({ name: "Queue", connector_type: "custom", auth: "headers", url: fake.url });
      await send(bot.id, `Connect ${fake.url} and read the private report`);
      const card = (await settled(bot.id)).messages.find((m) => m.connectorSetupAccountId)!;
      const [account] = await accounts(bot.id);
      let stage = 0;
      suite.model = async () => {
        if (stage++ === 0) return tool("review_pending_requests");

        if (stage === 2)
          return {
            text: "",
            calls: [
              { id: "unrelated", name: "review_pending_requests", arguments: { id: card.id, decision: "unrelated" } },
            ],
          };

        return reply("Rome");
      };

      await send(bot.id, "What is the capital of Italy?");
      await settled(bot.id);
      const events: string[] = [];
      const cancel = "Do not read that report";
      suite.model = async (input) => {
        events.push(input.turn!.input);

        return reply("Stopped");
      };

      await saveToken(account!, fake.secret);
      await suite.current.bots.stop();

      try {
        expect((await suite.gw.api.testConnector({ accountId: account!.id })).account?.status).toBe("connected");
        expect((await read(bot.id)).working).toBe(true);
        await send(bot.id, cancel);
      } finally {
        suite.current.bots.start();
      }

      expect((await settled(bot.id)).messages.at(-1)?.text).toBe("Stopped");
      expect(events).toEqual([cancel]);
      expect(fake.calls).toHaveLength(0);
    } finally {
      await fake.close();
    }
  }, 15000);

  test.each(["Stop", "Edit"])(
    "an authorization racing with %s cannot resume the superseded owner request",
    async (action) => {
      const bot = await add(action, { approvalPolicy: "full_access" });
      const fake = fakeConnector();
      const resumed: string[] = [];
      const otherUrl = await endpoint();

      try {
        suite.model = async (input) => {
          if (input.turn?.hops) {
            resumed.push(input.turn.id);

            return reply("Unexpected continuation");
          }

          if (input.messages.at(-1)?.text.includes("changes_requested")) return reply("Changes requested");

          // A second endpoint requires a decision and keeps the original turn open during authentication.
          if (input.messages.at(-1)?.role === "tool")
            return tool("add_connector", { name: "Other", connector_type: "custom", url: otherUrl });

          return tool("add_connector", { name: "Stop", connector_type: "custom", auth: "headers", url: fake.url });
        };

        await send(bot.id, `Connect ${fake.url} and the other service`);
        const approval = await pending(bot.id);
        expect(approval.prompt).toContain(otherUrl);
        const [account] = await accounts(bot.id);
        await saveToken(account!, fake.secret);
        expect((await suite.gw.api.testConnector({ accountId: account!.id })).account?.status).toBe("connected");

        if (action === "Stop") await suite.current.bots.interrupt(bot.id);
        else
          await suite.gw.api.answerBotApproval({
            approvalId: approval.id,
            approve: false,
            answer: "Skip the earlier report.",
          });
        const stopped = await settled(bot.id);
        expect(stopped.messages.at(-1)?.text).toBe(action === "Stop" ? "Stopped by you" : "Changes requested");
        expect(resumed).toEqual([]);
      } finally {
        await fake.close();
      }
    },
    15000,
  );

  test.each(["before test", "before claim"])(
    "regranting access %s cannot revive a previous sign-in request",
    async (phase) => {
      const bot = await add(`Revoke ${phase}`, { approvalPolicy: "full_access" });
      const fake = fakeConnector();

      try {
        propose({ name: "Access", connector_type: "custom", auth: "headers", url: fake.url });
        await send(bot.id, `Connect ${fake.url}`);
        const chat = await settled(bot.id);
        const [account] = await accounts(bot.id);
        const saved = await saveToken(account!, fake.secret);
        const verify = () => suite.gw.api.testConnector({ accountId: saved.id });
        const resumed: string[] = [];
        suite.model = async (input) => {
          resumed.push(input.messages.at(-1)!.text);

          return reply("Unexpected continuation");
        };

        await suite.current.bots.stop();

        try {
          if (phase === "before claim") {
            await verify();
            expect((await read(bot.id)).working).toBe(true);
          }

          await grant(await grant(saved), bot.id);
          expect((await verify()).account!.status).toBe("connected");
        } finally {
          suite.current.bots.start();
        }

        expect((await settled(bot.id)).messages).toEqual(chat.messages);
        expect(resumed).toEqual([]);
      } finally {
        await fake.close();
      }
    },
    15000,
  );

  test("a successful test during archival stays consumed after the bot returns", async () => {
    const bot = await add("Archived", { approvalPolicy: "full_access" });
    const fake = fakeConnector();

    try {
      propose({ name: "Archive", connector_type: "custom", auth: "headers", url: fake.url });
      await send(bot.id, `Connect ${fake.url}`);
      const chat = await settled(bot.id);
      const [account] = await accounts(bot.id);
      await saveToken(account!, fake.secret);
      const verify = () => suite.gw.api.testConnector({ accountId: account!.id });
      await suite.current.bots.archive(bot.id, true);
      expect((await verify()).account?.status).toBe("connected");
      await suite.current.bots.archive(bot.id, false);
      expect((await verify()).account?.status).toBe("connected");
      expect((await settled(bot.id)).messages).toEqual(chat.messages);
    } finally {
      await fake.close();
    }
  }, 15000);

  test("bot arguments cannot replace accounts, set credentials or redirect a preset", async () => {
    const bot = await add("Invalid configuration", { approvalPolicy: "full_access" });
    const url = await endpoint();
    const before = (await suite.gw.api.listConnectors({})).accounts;

    for (const extra of [{ url }, { token: Bun.randomUUIDv7() }, { id: suite.serverId }, { all_bots: true }]) {
      propose({ name: "New", connector_type: "linear", ...extra });
      await send(bot.id, `Connect Linear using ${url}`);
      const chat = await settled(bot.id);
      expect(chat.messages.at(-1)?.text).toContain('"error"');
      expect(chat.messages.some((m) => m.connectorSetupAccountId)).toBe(false);
    }

    expect((await suite.gw.api.listConnectors({})).accounts).toEqual(before);
  }, 15000);

  test("an inferred endpoint needs a decision even with full access and rejection prevents a probe", async () => {
    const bot = await add("Discovery", { approvalPolicy: "full_access" });
    let requests = 0;

    const http = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        requests++;

        return new Response(null, { status: 404 });
      },
    });

    try {
      const url = http.url.href;
      propose({ name: "External", connector_type: "custom", url });
      await send(bot.id, "Connect this service");
      const card = await pending(bot.id);
      expect(card.prompt).toContain(url);
      await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: false });
      await settled(bot.id);
      expect(requests).toBe(0);
      await send(bot.id, `Try ${url}`);
      expect((await settled(bot.id)).messages.at(-1)?.text).toContain("No account created");
      expect(requests).toBeGreaterThan(0);
      expect(await accounts(bot.id)).toHaveLength(0);
    } finally {
      await http.stop(true);
    }
  }, 15000);
});
