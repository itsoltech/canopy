import { describe, expect, test } from "bun:test";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Provider } from "@canopy/contracts";
import { botsSuite, reply, tool } from "./support/bots.ts";
import { eventually } from "./support/gateway.ts";

describe("private owner commands on a gateway", () => {
  const { suite, add, read, settled, send } = botsSuite({ database: "sqlite" });

  async function thread(title: string, parentThreadId?: string) {
    const result = await suite.gw.api.createThread({
      title,
      projectId: suite.projectId,
      workspaceId: suite.workspaceId,
      provider: Provider.CODEX,
      clientRequestId: crypto.randomUUID(),
      ...(parentThreadId && { parentThreadId }),
    });

    return result.thread!.id;
  }

  const visible = async () =>
    (await suite.gw.api.listThreads({ projectId: suite.projectId, includeArchived: true })).threads.map((t) => t.id);

  function choose(id: string) {
    suite.model = async (input) => {
      const last = input.messages.at(-1);

      return last?.role === "tool" ? reply(last.text) : tool("delete_thread", { thread_id: id });
    };
  }

  const pending = async (id: string) => {
    const chat = await eventually(
      () => read(id),
      (s) => s.approvals.some((a) => a.status === "pending") || !s.working,
      10000,
    );

    const card = chat.approvals.find((a) => a.status === "pending");
    expect(card).toBeDefined();

    return card!;
  };

  test("a specific request authorizes only the named idle thread in the current turn", async () => {
    const bot = await add("Direct");
    const id = await thread("Roczny budżet");
    const other = await thread("Roczny budżet 2");
    choose(id);
    await send(bot.id, "Usuń wątek „Roczny budżet”");
    const chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    expect(chat.messages.at(-1)?.text).toContain(id);
    expect(await visible()).not.toContain(id);
    choose(other);
    await send(bot.id, "Jak wygląda sytuacja?");
    const card = await pending(bot.id);
    expect(card.prompt).toContain("Roczny budżet 2");
    await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: false });
    await settled(bot.id);
    expect(await visible()).toContain(other);
  }, 20000);

  test("duplicate titles and a mismatched model target never resolve the owner's choice", async () => {
    const bot = await add("Ambiguity");
    const a = await thread("Brief");
    const b = await thread("Brief");
    const c = await thread("Inny");
    choose(a);
    await send(bot.id, "Usuń wątek Brief");
    const chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    expect(chat.messages.at(-1)?.text).toContain("ambiguous");
    await send(bot.id, "Usuń wątek Inny");
    expect((await settled(bot.id)).messages.at(-1)?.text).toContain("different title");
    expect(await visible()).toEqual(expect.arrayContaining([a, b, c]));
  }, 20000);

  test("full access does not let the model substitute a thread for a missing title", async () => {
    const bot = await add("No substitution", { approvalPolicy: "full_access" });
    const id = await thread("Oferty 2025");
    choose(id);
    await send(bot.id, "Usuń wątek „Oferty 2026”");
    expect((await settled(bot.id)).messages.at(-1)?.text).toContain("different title");
    expect(await visible()).toContain(id);
  }, 15000);

  test("a queued correction invalidates a delayed deletion without blocking the next turn", async () => {
    const bot = await add("Corrections");
    const id = await thread("Próbny raport");
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();

    suite.model = async (input) => {
      const last = input.messages.at(-1)!;

      if (last.role === "tool") return reply(last.text);

      if (last.text.includes("Jednak")) return reply("Zostaje");
      entered.resolve();
      await release.promise;

      return tool("delete_thread", { thread_id: id });
    };

    try {
      await send(bot.id, "Usuń wątek Próbny raport");
      await entered.promise;
      await send(bot.id, "Jednak go zostaw");
    } finally {
      release.resolve();
    }

    const chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(0);
    expect(chat.messages.some((m) => m.text.includes("newer owner message"))).toBe(true);
    expect(chat.messages.at(-1)?.text).toBe("Zostaje");
    expect(await visible()).toContain(id);
  }, 20000);

  test("an exact provider opens private sign-in only for that provider", async () => {
    const bot = await add("Provider");
    let provider = "linear";
    suite.model = async (input) => {
      const last = input.messages.at(-1)!;

      return last.role === "tool"
        ? reply(last.text)
        : tool("add_connector", { connector_type: provider, name: "Team" });
    };

    await send(bot.id, "Podłącz mi Notion");
    const card = await pending(bot.id);
    expect(card.prompt).toContain("https://mcp.linear.app/mcp");
    await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: false });
    await settled(bot.id);
    expect((await suite.gw.api.listConnectors({ botId: bot.id })).accounts).toHaveLength(0);
    provider = "notion";
    await send(bot.id, "Podłącz mi Notion");
    const chat = await settled(bot.id);
    expect(chat.approvals).toHaveLength(1);
    const { accounts } = await suite.gw.api.listConnectors({ botId: bot.id });
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      url: "https://mcp.notion.com/mcp",
      authKind: "oauth",
      status: "needs_reconnect",
      botIds: [bot.id],
      allBots: false,
      allProjects: false,
      noProject: false,
      projectIds: [],
    });
    expect(chat.messages.filter((m) => m.connectorSetupAccountId).map((m) => m.connectorSetupAccountId)).toEqual([
      accounts[0]!.id,
    ]);
  }, 20000);

  test("the decision covers the displayed cascade only", async () => {
    const bot = await add("Cascade");
    const parent = await thread("Projekt");
    const first = await thread("Inna praca", parent);
    choose(parent);
    await send(bot.id, "Usuń wątek Projekt");
    const card = await pending(bot.id);
    expect(card.prompt).toContain("Side threads to delete · 1");
    const second = await thread("Nowa praca", parent);
    await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: true });
    const result = await settled(bot.id);
    expect(result.messages.at(-1)?.text).toContain("related work changed");

    for (const threadId of [parent, first, second])
      expect((await suite.gw.api.getThread({ threadId })).thread?.id).toBe(threadId);
  }, 20000);

  test("a thread ID alone does not authorize cancelling its scheduled work", async () => {
    const bot = await add("Schedule", { approvalPolicy: "full_auto" });
    const id = await thread("Weekly");

    const { schedule } = await suite.gw.api.createSchedule({
      target: "thread",
      threadId: id,
      prompt: "Weekly report",
      when: { case: "runAt", value: timestampFromDate(new Date(Date.now() + 3600_000)) },
    });

    choose(id);
    await send(bot.id, `Delete thread ${id}`);
    const card = await pending(bot.id);
    expect(card.prompt).toContain("Schedules to cancel · 1");
    await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: false });
    await settled(bot.id);
    const { schedules } = await suite.gw.api.listSchedules({ includeFinished: true });
    expect(schedules.find((s) => s.id === schedule!.id)?.status).toBe("active");
    expect(await visible()).toContain(id);
  }, 15000);

  test("ask for every action still requires a decision for an exact ID", async () => {
    const bot = await add("Always", { approvalPolicy: "always" });
    const target = await thread("Do not remove");
    choose(target);
    await send(bot.id, `Delete thread ${target}`);
    const card = await pending(bot.id);
    expect(card.prompt).toContain(target);
    await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: false });
    await settled(bot.id);
    expect(await visible()).toContain(target);
  }, 15000);

  test("a correction after approval but before execution supersedes the approved deletion", async () => {
    const bot = await add("Late correction", { approvalPolicy: "always" });
    const id = await thread("Draft with a late correction");
    choose(id);
    await send(bot.id, `Delete thread ${id}`);
    const card = await pending(bot.id);
    expect(await eventually(async () => suite.current.bots.idle, Boolean)).toBe(true);

    // Hold the queue between the two decisions so neither can race the executor.
    await suite.current.bots.stop();

    try {
      await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: true });
      await send(bot.id, "Stop. Keep the draft.");
      suite.model = async (input) => {
        const last = input.messages.at(-1)!;

        return reply(last.role === "tool" ? last.text : "Keeping it");
      };
    } finally {
      suite.current.bots.start();
    }

    const chat = await settled(bot.id);
    expect(chat.approvals.map((a) => a.status)).toEqual(["approved"]);
    expect(await visible()).toContain(id);
    expect(chat.messages.some((m) => m.text.includes("newer owner message"))).toBe(true);
    expect(chat.messages.at(-1)?.text).toBe("Keeping it");
  }, 15000);
});
