import { AGENT_BROWSER_HANDOFF_CAPABILITY, BROWSER_ONLY_CAPABILITY } from "@canopy/domain/release/protocol";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AgentTool, PermissionMode, Provider } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Effect, Schema } from "effect";
import { MessengerStore } from "../../apps/gateway/src/messengers/store.ts";
import type { BotModel, ModelInput } from "../../apps/gateway/src/bots/types.ts";
import { lastInput, reply, tool } from "./support/bots.ts";
import { eventually, type ScriptedTestGateway, type ScriptedWorker } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const decode = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

describe("bot automation on another worker", () => {
  let gw: ScriptedTestGateway;
  let mac: ScriptedWorker;
  let macId: string;
  let macWorkspace: string;
  let otherWorkspace: string;
  let model: BotModel;

  const add = async (name: string, approvalPolicy = "full_auto", threadPermission = "full_auto") =>
    (
      await gw.api.createBot({
        clientRequestId: Bun.randomUUIDv7(),
        configuration: {
          name,
          shape: "round",
          color: "#22aaff",
          workerId: gw.workerId,
          provider: Provider.CODEX,
          providerInstance: "native",
          model: "gpt-6.1-sol",
          approvalPolicy,
          threadPermission,
        },
      })
    ).bot!;

  const read = (botId: string) => gw.core.bots.run((s) => s.conversation(gw.userId, botId));

  const send = (botId: string, text: string) =>
    gw.api.sendBotMessage({ botId, text, clientRequestId: Bun.randomUUIDv7() });

  const desktop = () => ({
    worker_id: macId,
    project_id: "scratch",
    workspace_id: macWorkspace,
    required_agent_tool: "desktop",
    provider: "codex",
    provider_instance: "native",
    prompt: "Check the app with Agent Desktop and report the result.",
  });

  async function invoke(botId: string, name: string, args: JsonObject = {}) {
    const prompt = Bun.randomUUIDv7();
    const marker = `${prompt}\n`;

    model = async (input) => {
      if (lastInput(input) !== prompt) return reply("Received");
      const last = input.messages.at(-1)!;

      return last.role === "tool" ? reply(marker + last.text) : tool(name, args);
    };

    await send(botId, prompt);

    const result = await eventually(
      async () => (await read(botId)).messages.find((m) => m.senderId === botId && m.text.startsWith(marker)),
      Boolean,
    );

    if (!result) throw new Error(`No response to ${name}`);

    return decode(result.text.slice(marker.length));
  }

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({ botModel: (input) => model(input) });
    const target = await gw.addWorker("Office Mac");
    macId = target.workerId;
    mac = await gw.connect(macId, target.credential, "darwin", {
      hello: { capabilities: ["agent_tools_v1", AGENT_BROWSER_HANDOFF_CAPABILITY, BROWSER_ONLY_CAPABILITY] },
    });
    mac.holdTurns = true;
    mac.link.send({
      case: "agentToolsReport",
      value: {
        tools: [
          { tool: AgentTool.BROWSER, installed: true, ready: true, version: "0.43.0" },
          {
            tool: AgentTool.DESKTOP,
            installed: true,
            ready: true,
            version: "1.3.1",
            path: "/private/fixture",
            detail: "private diagnostic",
          },
          { tool: AgentTool.DEVICE, installed: true, ready: false, version: "0.21.37" },
        ],
      },
    });

    const overview = await eventually(
      () => gw.api.getOverview({}),
      (o) => o.workers.some((w) => w.id === macId && w.agentTools.length === 3 && w.appliedVersion > 0n),
    );

    expect(overview.workers.find((w) => w.id === macId)?.agentTools).toHaveLength(3);
    const scratch = overview.projects.find((p) => p.kind === "scratch")!;
    macWorkspace = scratch.workspaces.find((w) => w.workerId === macId)!.id;
    otherWorkspace = scratch.workspaces.find((w) => w.workerId === gw.workerId)!.id;

    for (const tool of [AgentTool.DESKTOP, AgentTool.DEVICE])
      await gw.api.setAgentToolEnabled({ workerId: macId, tool, enabled: true });
    gw.core.bots.start();
  }, 15_000);

  afterAll(async () => {
    await gw?.close();
  });

  test("delegates the owner's existing tab to Desktop on the selected Mac and returns its report", async () => {
    const bot = await add("App review");
    const task = "Check my calendar in the signed-in Brave tab on my Mac.";
    const report = "The calendar tab requires sign-in.";
    const results: string[] = [];
    let owner: ModelInput | undefined;

    model = async (input) => {
      if (lastInput(input).includes(report)) return reply(report);
      owner ??= input;
      const last = input.messages.at(-1)!;

      if (last.role === "tool") results.push(last.text);

      if (!results.length) return tool("list_workers");

      if (results.length === 1) return tool("list_projects");

      if (results.length === 2) return tool("start_thread", { ...desktop(), prompt: task });

      return reply("Waiting for the report");
    };

    await gw.api.setAgentToolEnabled({ workerId: macId, tool: AgentTool.BROWSER, enabled: true });
    await send(bot.id, task);

    const chat = await eventually(
      () => read(bot.id),
      (state) => !state.working,
    );

    expect(chat.working).toBe(false);
    expect(owner?.instructions).toContain('required_agent_tool="desktop"');
    expect(owner?.instructions).toContain('required_agent_tool="browser"');
    expect(owner?.tools.find((t) => t.name === "list_workers")?.description).toContain("existing browser window");
    expect(owner?.tools.find((t) => t.name === "start_thread")?.description).toContain("personal browser tab");
    expect(results).toHaveLength(3);
    const [workers, projects, receipt] = results.map((text) => decode(text));

    expect(workers).toContainEqual(
      expect.objectContaining({
        id: macId,
        os: "darwin",
        agent_tools: { desktop: "ready", browser: "ready", device: "discovery" },
      }),
    );
    expect(results[0]).not.toContain("private diagnostic");
    expect(results[0]).not.toContain("/private/fixture");
    expect(projects).toContainEqual(
      expect.objectContaining({
        kind: "scratch",
        workspaces: expect.arrayContaining([expect.objectContaining({ id: macWorkspace, workerId: macId })]),
      }),
    );

    expect(receipt).toMatchObject({ worker_id: macId });

    const { thread_id: threadId, turn_id: turnId } = Schema.decodeUnknownSync(
      Schema.Struct({ thread_id: Schema.String, turn_id: Schema.String }),
    )(receipt);

    expect(await eventually(async () => mac.started.has(turnId), Boolean)).toBe(true);
    const start = mac.commands.find((c) => c.case === "startTurn" && c.value.turnId === turnId);

    if (start?.case !== "startTurn") throw new Error("Missing Desktop delegation");
    expect(start.value.thread).toMatchObject({
      threadId,
      browserOnly: false,
      localMcpTools: [AgentTool.BROWSER, AgentTool.DESKTOP, AgentTool.DEVICE],
      permissionMode: PermissionMode.FULL_AUTO,
    });
    expect(start.value.input?.text).toContain(task);
    expect(start.value.input?.text).toContain("Use Agent Desktop");
    expect(start.value.input?.text).toContain("Never substitute Canopy Browser");
    expect(start.value.input?.text).not.toContain("browser_handoff=true");
    expect(gw.worker.created.some((t) => t.threadId === threadId)).toBe(false);

    const authorized = await mac.callTool({
      threadId,
      turnId,
      tool: "authorize_local_automation",
      args: { tool: AgentTool.DESKTOP, name: "desktop_snapshot", arguments: JSON.stringify({ app: "Brave" }) },
      expiresAt: new Date(Date.now() + 5000),
    });

    expect(authorized.content).toBe("allowed");

    mac.finish(threadId, turnId, report);

    const received = await eventually(
      async () => (await read(bot.id)).messages.some((m) => m.senderId === bot.id && m.text === report),
      Boolean,
    );

    expect(received).toBe(true);
    await gw.api.setAgentToolEnabled({ workerId: macId, tool: AgentTool.BROWSER, enabled: false });
  }, 15_000);

  test("rejects a different computer and a grant revoked while waiting for approval", async () => {
    const bot = await add("Approval", "always");
    const before = (await gw.api.listThreads({})).threads.length;
    expect(await invoke(bot.id, "start_thread", { ...desktop(), workspace_id: otherWorkspace })).toMatchObject({
      error: expect.stringContaining("different worker"),
    });

    model = async (input) => {
      const last = input.messages.at(-1)!;

      return last.role === "tool" ? reply(last.text) : tool("start_thread", desktop());
    };

    await send(bot.id, "Check the app on my Mac");

    const card = await eventually(
      async () => (await read(bot.id)).approvals.find((a) => a.status === "pending"),
      Boolean,
    );

    expect(card?.prompt).toContain(macId);
    const grant = { workerId: macId, tool: AgentTool.DESKTOP };
    await gw.api.setAgentToolEnabled({ workerId: macId, tool: AgentTool.BROWSER, enabled: true });
    await gw.api.setAgentToolEnabled({ ...grant, enabled: false });

    try {
      await gw.api.answerBotApproval({ approvalId: card!.id, approve: true });

      const denial = await eventually(
        async () =>
          (await read(bot.id)).messages.some(
            (m) =>
              m.senderId === bot.id &&
              m.text.includes("Agent Desktop is unavailable on the selected worker (disabled)"),
          ),
        Boolean,
      );

      expect(denial).toBe(true);
      expect(await invoke(bot.id, "list_workers")).toContainEqual(
        expect.objectContaining({
          id: macId,
          agent_tools: expect.objectContaining({ desktop: "disabled", browser: "ready" }),
        }),
      );
      expect((await gw.api.listThreads({})).threads).toHaveLength(before);
    } finally {
      await gw.api.setAgentToolEnabled({ ...grant, enabled: true });
      await gw.api.setAgentToolEnabled({ workerId: macId, tool: AgentTool.BROWSER, enabled: false });
    }
  }, 15_000);

  test("a cached ready report cannot start work on a disconnected project worker", async () => {
    const bot = await add("Browser check");
    const { workerId, credential } = await gw.addWorker("Browser host");

    const browser = await gw.connect(workerId, credential, "linux", {
      hello: { capabilities: ["agent_tools_v1", AGENT_BROWSER_HANDOFF_CAPABILITY, BROWSER_ONLY_CAPABILITY] },
    });

    const project = (await gw.api.createProject({ name: "Browser app" })).project!;
    const workspace = (await gw.api.createWorkspace({ projectId: project.id, workerId, rootPath: "/app" })).workspace!;
    browser.link.send({
      case: "agentToolsReport",
      value: { tools: [{ tool: AgentTool.BROWSER, installed: true, ready: true, version: "0.43.0" }] },
    });
    expect(
      await eventually(
        async () =>
          (await gw.api.getOverview({})).workers.some(
            (w) => w.id === workerId && w.agentTools.some((t) => t.tool?.ready),
          ),
        Boolean,
      ),
    ).toBe(true);
    await gw.api.setAgentToolEnabled({ workerId, tool: AgentTool.BROWSER, enabled: true });
    expect(await invoke(bot.id, "list_workers")).toContainEqual(
      expect.objectContaining({ id: workerId, agent_tools: expect.objectContaining({ browser: "ready" }) }),
    );
    browser.link.close();
    expect(await eventually(async () => !gw.core.online.has(workerId), Boolean)).toBe(true);
    expect(
      await invoke(bot.id, "start_thread", {
        project_id: project.id,
        workspace_id: workspace.id,
        worker_id: workerId,
        required_agent_tool: "browser",
        provider: "codex",
        provider_instance: "native",
        prompt: "Check the app in Agent Browser.",
      }),
    ).toMatchObject({ error: expect.stringContaining("offline") });
    expect((await gw.api.listThreads({ projectId: project.id })).threads).toHaveLength(0);
  }, 15_000);

  test("respects the bot's project scope and thread permissions", async () => {
    const limited = await add("Limited");
    await gw.api.updateBot({
      botId: limited.id,
      configuration: limited.configuration,
      projectScope: { allProjects: false, projectIds: [] },
    });
    expect(await invoke(limited.id, "list_workers")).toContainEqual(
      expect.objectContaining({ id: macId, agent_tools: expect.objectContaining({ desktop: "no_workspace" }) }),
    );
    expect(await invoke(limited.id, "start_thread", desktop())).toMatchObject({
      error: expect.stringContaining("outside the bot’s access"),
    });
    const reader = await add("Reader", "full_access", "read_only");
    expect(await invoke(reader.id, "start_thread", desktop())).toMatchObject({
      error: expect.stringContaining("Read-only"),
    });
  }, 15_000);

  test("Slack sees a turn restriction even when the owner's Browser is ready on the same worker", async () => {
    const bot = await add("Preview", "full_access");
    const owner = gw.userId;
    const now = new Date();
    const results: string[] = [];
    let instructions = "";

    await gw.api.setAgentToolEnabled({ workerId: macId, tool: AgentTool.BROWSER, enabled: true });

    try {
      expect(await invoke(bot.id, "list_workers")).toContainEqual(
        expect.objectContaining({ id: macId, agent_tools: expect.objectContaining({ browser: "ready" }) }),
      );
      model = async (input) => {
        instructions = input.instructions;
        const last = input.messages.at(-1)!;

        if (last.role !== "tool") return tool("list_workers");
        results.push(last.text);

        return reply("Checked");
      };

      await gw.runtime.runPromise(
        MessengerStore.use((store) =>
          Effect.gen(function* () {
            const account = yield* store.saveAccount(owner, {
              name: "Preview",
              externalId: "TPREVIEW",
              appToken: "xapp-fixture",
              botToken: "xoxb-fixture",
            });

            yield* store.saveRoute(owner, {
              accountId: account.id,
              botId: bot.id,
              channelIds: ["CPREVIEW"],
              userIds: ["UTEST"],
              directMessages: false,
              mentions: true,
              observe: false,
              delivery: "notify",
              instructions: "",
            });
            const lease = yield* store.claimAccount(owner, account.id, "preview", now);

            if (!lease) throw new Error("Missing Slack lease");
            yield* store.ingest(
              owner,
              {
                id: "preview",
                accountId: account.id,
                channelId: "CPREVIEW",
                authorId: "UTEST",
                threadId: "100.1",
                messageId: "100.1",
                timestamp: "100.1",
                text: "Check preview access",
                mention: true,
                direct: false,
              },
              lease,
              now,
            );
            yield* store.dispatch(owner, new Date(now.getTime() + 4000));
          }),
        ),
      );
      await gw.core.bots.tick();
      const result = await eventually(async () => results[0], Boolean);
      expect(result).toBeDefined();
      expect(decode(result!)).toContainEqual(
        expect.objectContaining({ id: macId, automation_blocked: "owner_permissions_required" }),
      );
      expect(result).not.toContain("agent_tools");
      expect(result).not.toContain("private diagnostic");
      expect(instructions).not.toContain('required_agent_tool="desktop"');
      expect(await eventually(async () => gw.core.bots.idle, Boolean)).toBe(true);
    } finally {
      await gw.api.setAgentToolEnabled({ workerId: macId, tool: AgentTool.BROWSER, enabled: false });
    }
  }, 15_000);

  test("a private owner turn distinguishes disabled Threads from missing automation grants", async () => {
    const bot = await add("Without threads");

    const modules = async (enabled: string[]) =>
      gw.api.updateUserSettings({
        expectedVersion: (await gw.api.getSettings({})).user!.version,
        modules: { enabled },
      });

    await modules(["bots"]);

    try {
      const workers = await invoke(bot.id, "list_workers");
      expect(workers).toContainEqual(expect.objectContaining({ id: macId, automation_blocked: "threads_unavailable" }));
      expect(JSON.stringify(workers)).not.toContain("agent_tools");
    } finally {
      await modules(["threads", "bots"]);
    }
  }, 15_000);

  test("a message from another bot cannot discover grants or probe a target through start_thread", async () => {
    const caller = await add("Caller");
    const recipient = await add("Recipient", "full_access");
    const results: string[] = [];
    model = async (input) => {
      if (input.configuration.name === "Caller")
        return lastInput(input) === "Delegate" && input.messages.at(-1)?.role !== "tool"
          ? tool("send_bot_message", { bot_id: recipient.id, text: "Check the app" })
          : reply("Sent");

      const last = input.messages.at(-1)!;

      if (last.role !== "tool") return tool("list_workers");
      results.push(last.text);

      return results.length === 1 ? tool("start_thread", desktop()) : reply("Finished");
    };

    await send(caller.id, "Delegate");
    expect(
      await eventually(
        async () => results.length,
        (n) => n === 2,
      ),
    ).toBe(2);
    expect(results[0]).toContain(macId);
    expect(results[0]).toContain("owner_permissions_required");
    expect(results[0]).not.toContain("agent_tools");
    expect(results[1]).toContain("requires owner permissions");
    expect(await eventually(async () => gw.core.bots.idle, Boolean)).toBe(true);
  }, 15_000);
});
