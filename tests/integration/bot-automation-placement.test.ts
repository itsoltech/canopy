import { AGENT_BROWSER_HANDOFF_CAPABILITY, BROWSER_ONLY_CAPABILITY } from "@canopy/domain/release/protocol";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { AgentTool, PermissionMode, Provider } from "@canopy/contracts";
import type { JsonObject, JsonValue } from "@canopy/domain";
import { GatewayStore } from "@canopy/gateway/store";
import { Effect, Schema } from "effect";
import { MessengerStore } from "../../apps/gateway/src/messengers/store.ts";
import type { BotModel, ModelInput } from "../../apps/gateway/src/bots/types.ts";
import { lastInput, reply, tool } from "./support/bots.ts";
import { desktopSideThread, enableDesktop } from "./support/desktop-automation.ts";
import { eventually, failure, type ScriptedTestGateway, type ScriptedWorker } from "./support/gateway.ts";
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

  const direct = (worker_id = macId) => ({ worker_id, operation: "snapshot", app: "Brave" });
  const snapshots = (worker: ScriptedWorker) => worker.commands.filter((c) => c.case === "runAgentTool");
  const snapshotText = "The visitor count is 47.";

  function respondToDesktop(worker: ScriptedWorker) {
    worker.handlers.set("runAgentTool", (_command, respond) => {
      respond(true, { agentTool: { operation: "snapshot", text: snapshotText } });
    });
  }

  const desktop = () => ({
    worker_id: macId,
    provider: "codex",
    provider_instance: "native",
    project_id: "scratch",
    workspace_id: macWorkspace,
    required_agent_tool: "desktop",
    prompt: "Check the app with Agent Desktop and report the result.",
  });

  async function computerCard(botId: string, turnId: string, workerId: string) {
    const card = await eventually(
      async () => (await read(botId)).approvals.find((a) => a.turnId === turnId && a.status === "pending"),
      Boolean,
    );

    if (!card) throw new Error("Missing computer consent for this turn");
    expect(card.ruleOptions).toHaveLength(1);
    expect(card).toMatchObject({ botId, kind: "approval", ruleOptions: [{ kind: "desktop", targetId: workerId }] });
    expect(card.allowedByRule).toBeUndefined();

    return card;
  }

  async function invoke(
    botId: string,
    name: string,
    args: JsonObject = {},
    decide?: (turnId: string) => Promise<void>,
  ) {
    const prompt = Bun.randomUUIDv7();
    const marker = `${prompt}\n`;

    model = async (input) => {
      if (lastInput(input) !== prompt) return reply("Received");
      const last = input.messages.at(-1)!;

      return last.role === "tool" ? reply(marker + last.text) : tool(name, args);
    };

    const { turnId } = await send(botId, prompt);
    await decide?.(turnId);

    const result = await eventually(
      async () => (await read(botId)).messages.find((m) => m.senderId === botId && m.text.startsWith(marker)),
      Boolean,
    );

    if (!result) throw new Error(`No response to ${name}`);

    return decode(result.text.slice(marker.length));
  }

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({
      botModel: (input) => model(input),
      worker: { hello: { host: { os: "darwin" }, capabilities: ["agent_tools_v1"] } },
    });
    const target = await gw.addWorker("Office Mac");
    macId = target.workerId;
    mac = await gw.connect(macId, target.credential, "darwin", {
      hello: { capabilities: ["agent_tools_v1", AGENT_BROWSER_HANDOFF_CAPABILITY, BROWSER_ONLY_CAPABILITY] },
    });
    mac.holdTurns = true;
    respondToDesktop(mac);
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
    const { turnId: ownerTurn } = await send(bot.id, task);
    const card = await computerCard(bot.id, ownerTurn, macId);
    expect(card.fields).toMatchObject([
      { label: "Computer", value: expect.stringContaining("Office Mac") },
      { label: "Task", value: expect.stringContaining(task) },
      { label: "Access", value: expect.stringContaining("control apps") },
    ]);
    expect(mac.created).toHaveLength(0);
    await gw.api.answerBotApproval({ approvalId: card.id, approve: true });

    const chat = await eventually(
      () => read(bot.id),
      (state) => !state.working,
    );

    expect(chat.working).toBe(false);
    expect(owner?.instructions).toContain("use_desktop");
    expect(owner?.instructions).toContain("use_browser");
    expect(owner?.instructions).toContain("use_device");
    expect(owner?.instructions).toContain('operation="snapshot"');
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
        direct_tools: expect.objectContaining({ desktop: "ready", browser: "worker_update_required" }),
        thread_tools: { desktop: "ready", browser: "ready", device: "discovery" },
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

    const { threadId, turnId } = await activeMacThread(receipt!);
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

    expect(await snapshot({ threadId, turnId }, "Brave")).toMatchObject({ isError: false, content: "allowed" });
    expect((await gw.api.listBotApprovalRules({ botId: bot.id })).rules).toEqual([]);

    mac.finish(threadId, turnId, report);

    const received = await eventually(
      async () => (await read(bot.id)).messages.some((m) => m.senderId === bot.id && m.text === report),
      Boolean,
    );

    expect(received).toBe(true);
    await denyDesktop(bot.id);
    await gw.api.setAgentToolEnabled({ workerId: macId, tool: AgentTool.BROWSER, enabled: false });
  }, 15_000);

  async function denyDirect(botId: string, workerId: string, worker: ScriptedWorker) {
    const before = snapshots(worker).length;

    const declined = await invoke(botId, "use_desktop", direct(workerId), async (turnId) => {
      const card = await computerCard(botId, turnId, workerId);
      expect(snapshots(worker)).toHaveLength(before);
      await gw.api.answerBotApproval({ approvalId: card.id, approve: false });
    });

    expect(declined).toMatchObject({ status: "discarded" });
    expect(snapshots(worker)).toHaveLength(before);
  }

  async function rememberDirect(botId: string) {
    const accepted = await invoke(botId, "use_desktop", direct(), async (turnId) => {
      const card = await computerCard(botId, turnId, macId);
      await gw.api.answerBotApproval({ approvalId: card.id, approve: true, ruleOptionId: card.ruleOptions[0]!.id });
    });

    expect(accepted).toMatchObject({ text: snapshotText });
  }

  async function denyDesktop(botId: string, args = desktop()) {
    const before = (await gw.api.listThreads({})).threads.map((t) => t.id).sort();

    const result = await invoke(botId, "start_thread", args, async (turnId) => {
      const card = await computerCard(botId, turnId, args.worker_id);
      await gw.api.answerBotApproval({ approvalId: card.id, approve: false });
    });

    expect(result).toMatchObject({ status: "discarded" });
    expect((await gw.api.listThreads({})).threads.map((t) => t.id).sort()).toEqual(before);
  }

  const decodeReceipt = Schema.decodeUnknownSync(
    Schema.Struct({ thread_id: Schema.String, turn_id: Schema.String, worker_id: Schema.String }),
  );

  async function activeMacThread(result: JsonValue) {
    const { thread_id: threadId, turn_id: turnId, worker_id: workerId } = decodeReceipt(result);
    expect(workerId).toBe(macId);

    const turn = await eventually(
      () => gw.runtime.runPromise(GatewayStore.use((store) => store.runningTurn(threadId))),
      (row) => row?.id === turnId && mac.started.has(turnId),
    );

    expect(turn?.id).toBe(turnId);
    expect(mac.turnModes.get(turnId)?.turn).toBe(PermissionMode.FULL_AUTO);

    return { threadId, turnId };
  }

  function snapshot(scope: { threadId: string; turnId: string }, app = "Test Editor") {
    return mac.callTool({
      ...scope,
      tool: "authorize_local_automation",
      args: { tool: AgentTool.DESKTOP, name: "desktop_snapshot", arguments: JSON.stringify({ app }) },
      expiresAt: new Date(Date.now() + 5000),
    });
  }

  test("rejects a different computer and a grant revoked while waiting for approval", async () => {
    const bot = await add("Approval", "always");
    const before = (await gw.api.listThreads({})).threads.length;
    expect(await invoke(bot.id, "start_thread", { ...desktop(), workspace_id: otherWorkspace })).toMatchObject({
      error: expect.stringContaining("different worker"),
    });

    expect(await invoke(bot.id, "use_desktop", { ...direct(), workspace_id: otherWorkspace })).toMatchObject({
      error: expect.stringContaining("Use only worker_id"),
    });

    model = async (input) => {
      const last = input.messages.at(-1)!;

      return last.role === "tool" ? reply(last.text) : tool("start_thread", desktop());
    };

    const { turnId } = await send(bot.id, "Check the app on my Mac");
    const card = await computerCard(bot.id, turnId, macId);
    expect(card.ruleOptions[0]!.label).toContain("Office Mac");
    expect(card.prompt).not.toContain(macId);
    const grant = { workerId: macId, tool: AgentTool.DESKTOP };
    await gw.api.setAgentToolEnabled({ workerId: macId, tool: AgentTool.BROWSER, enabled: true });
    await gw.api.setAgentToolEnabled({ ...grant, enabled: false });

    try {
      const stale = await failure(
        gw.api.answerBotApproval({
          approvalId: card.id,
          approve: true,
          ruleOptionId: card.ruleOptions[0]!.id,
        }),
      );

      expect(stale).toContain("Desktop access changed");
      expect((await gw.api.listBotApprovalRules({ botId: bot.id })).rules).toEqual([]);
      await gw.api.answerBotApproval({ approvalId: card.id, approve: true });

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

  test("Desktop needs no workspace or provider, while a Browser thread still needs an online workspace", async () => {
    const bot = await add("Browser check");
    const { workerId, credential } = await gw.addWorker("Browser host");

    const browser = await gw.connect(workerId, credential, "linux", {
      models: [],
      hello: {
        scratchRoot: "",
        capabilities: ["agent_tools_v1", AGENT_BROWSER_HANDOFF_CAPABILITY, BROWSER_ONLY_CAPABILITY],
      },
    });

    respondToDesktop(browser);
    browser.link.send({
      case: "agentToolsReport",
      value: {
        tools: [
          { tool: AgentTool.BROWSER, installed: true, ready: true, version: "0.43.0" },
          { tool: AgentTool.DESKTOP, installed: true, ready: true, version: "1.3.1" },
        ],
      },
    });
    const machine = async () => (await gw.api.getOverview({})).workers.find((w) => w.id === workerId);
    const ready = await eventually(machine, (w) => !!w && w.appliedVersion > 0n && w.agentTools.length === 2);

    if (!ready?.appliedVersion || ready.agentTools.length !== 2) throw new Error("Missing automation worker");
    browser.link.send({ case: "configApplied", value: { version: ready.appliedVersion, applied: true } });
    const target = await eventually(machine, (w) => !!w && !w.providerInstances.some((p) => p.available));
    expect(target?.providerInstances.some((p) => p.available)).toBe(false);
    expect(
      (await gw.api.getOverview({})).projects.flatMap((p) => p.workspaces).some((w) => w.workerId === workerId),
    ).toBe(false);

    for (const tool of [AgentTool.BROWSER, AgentTool.DESKTOP])
      await gw.api.setAgentToolEnabled({ workerId, tool, enabled: true });
    expect(await invoke(bot.id, "list_workers")).toContainEqual(
      expect.objectContaining({
        id: workerId,
        agent_tools: expect.objectContaining({ browser: "no_workspace", desktop: "ready" }),
      }),
    );

    const result = await invoke(bot.id, "use_desktop", direct(workerId), async (turnId) => {
      const card = await computerCard(bot.id, turnId, workerId);
      await gw.api.answerBotApproval({ approvalId: card.id, approve: true });
    });

    expect(result).toMatchObject({ text: snapshotText });
    expect(snapshots(browser)).toMatchObject([
      { value: { tool: AgentTool.DESKTOP, operation: "snapshot", app: "Brave" } },
    ]);
    expect(browser.created).toEqual([]);

    const project = (await gw.api.createProject({ name: "Browser app" })).project!;
    const workspace = (await gw.api.createWorkspace({ projectId: project.id, workerId, rootPath: "/app" })).workspace!;
    expect(await invoke(bot.id, "list_workers")).toContainEqual(
      expect.objectContaining({
        id: workerId,
        agent_tools: expect.objectContaining({ browser: "ready", desktop: "ready" }),
      }),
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

  test("a computer decision permits use_desktop without giving the bot access to scratch", async () => {
    const limited = await add("Limited");
    const botId = limited.id;
    await gw.api.updateBot({
      botId,
      configuration: limited.configuration,
      projectScope: { allProjects: false, projectIds: [] },
    });
    expect(await invoke(botId, "list_workers")).toContainEqual(
      expect.objectContaining({
        id: macId,
        agent_tools: { desktop: "ready", browser: "no_workspace", device: "no_workspace" },
      }),
    );
    const before = snapshots(mac).length;
    const created = mac.created.length;

    await denyDirect(botId, macId, mac);
    expect((await gw.api.listBotApprovalRules({ botId })).rules).toEqual([]);

    await rememberDirect(botId);
    const { rules } = await gw.api.listBotApprovalRules({ botId });
    expect(rules).toMatchObject([{ kind: "desktop", targetId: macId }]);
    expect(await invoke(botId, "use_desktop", direct())).toMatchObject({ text: snapshotText });
    expect((await read(botId)).approvals.at(-1)?.allowedByRule?.id).toBe(rules[0]!.id);
    expect(snapshots(mac)).toHaveLength(before + 2);
    expect(mac.created).toHaveLength(created);
    expect((await gw.api.listBotDelegatedThreads({ botId })).threads).toEqual([]);

    const other = await ownerTask();

    try {
      const denied = { error: expect.stringContaining("outside the bot’s access") };
      expect(await invoke(botId, "list_projects")).toEqual([]);
      expect(await invoke(botId, "read_thread", { thread_id: other.threadId })).toMatchObject(denied);
      expect(
        await invoke(botId, "send_message", { thread_id: other.threadId, text: "Change the report." }),
      ).toMatchObject(denied);
      expect(await invoke(botId, "start_thread", desktop())).toMatchObject(denied);
      expect(
        await invoke(botId, "start_thread", {
          project_id: "scratch",
          workspace_id: macWorkspace,
          provider: "codex",
          provider_instance: "native",
          prompt: "Check a report.",
        }),
      ).toMatchObject(denied);
    } finally {
      mac.finish(other.threadId, other.turnId);
    }
  }, 25_000);

  test("read-only threads cannot control a computer", async () => {
    const reader = await add("Reader", "full_access", "read_only");
    expect(await invoke(reader.id, "start_thread", desktop())).toMatchObject({
      error: expect.stringContaining("Read-only"),
    });
    expect(await invoke(reader.id, "use_desktop", direct())).toMatchObject({
      error: expect.stringContaining("unavailable"),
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
      expect(result).not.toContain("direct_tools");
      expect(result).not.toContain("private diagnostic");
      expect(instructions).not.toContain("use_desktop");
      expect(await eventually(async () => gw.core.bots.idle, Boolean)).toBe(true);
    } finally {
      await gw.api.setAgentToolEnabled({ workerId: macId, tool: AgentTool.BROWSER, enabled: false });
    }
  }, 15_000);

  test("a private owner can approve and use Desktop with Threads disabled", async () => {
    const bot = await add("Without threads");

    const modules = async (enabled: string[]) =>
      gw.api.updateUserSettings({
        expectedVersion: (await gw.api.getSettings({})).user!.version,
        modules: { enabled },
      });

    await modules(["bots"]);

    try {
      const workers = await invoke(bot.id, "list_workers");
      expect(workers).toContainEqual(
        expect.objectContaining({
          id: macId,
          agent_tools: { desktop: "ready", browser: "threads_unavailable", device: "threads_unavailable" },
        }),
      );
      expect(JSON.stringify(workers)).not.toContain("automation_blocked");

      const result = await invoke(bot.id, "use_desktop", direct(), async (turnId) => {
        const card = await computerCard(bot.id, turnId, macId);
        await gw.api.answerBotApproval({ approvalId: card.id, approve: true, botApprovalsOnly: true });
      });

      expect(result).toMatchObject({ text: snapshotText });
    } finally {
      await modules(["threads", "bots"]);
    }
  }, 15_000);

  test("a message from another bot cannot inspect computers, start a desktop thread or use Desktop directly", async () => {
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

      if (results.length === 1) return tool("start_thread", desktop());

      return results.length === 2 ? tool("use_desktop", direct()) : reply("Finished");
    };

    await send(caller.id, "Delegate");
    expect(
      await eventually(
        async () => results.length,
        (n) => n === 3,
      ),
    ).toBe(3);
    expect(results[0]).toContain(macId);
    expect(results[0]).toContain("owner_permissions_required");
    expect(results[0]).not.toContain("agent_tools");
    expect(results[0]).not.toContain("direct_tools");
    expect(results[1]).toContain("requires owner permissions");
    expect(results[2]).toContain("unavailable");
    expect(await eventually(async () => gw.core.bots.idle, Boolean)).toBe(true);
  }, 15_000);

  test("allowing new threads in every project cannot grant computer access", async () => {
    const { id: botId } = await add("Project manager", "always");

    const result = await invoke(
      botId,
      "start_thread",
      {
        project_id: "scratch",
        workspace_id: macWorkspace,
        provider: "codex",
        provider_instance: "native",
        prompt: "Check a report.",
      },
      async (turnId) => {
        const card = await eventually(
          async () => (await read(botId)).approvals.find((a) => a.turnId === turnId && a.status === "pending"),
          Boolean,
        );

        const all = card?.ruleOptions.find((rule) => rule.kind === "start_thread" && !rule.targetId);

        if (!all || !card) throw new Error("Missing all-projects rule");
        await gw.api.answerBotApproval({ approvalId: card.id, approve: true, ruleOptionId: all.id });
      },
    );

    const first = await activeMacThread(result);
    expect((await gw.api.listBotApprovalRules({ botId })).rules).toMatchObject([
      { kind: "start_thread", targetId: "" },
    ]);
    await denyDesktop(botId);
    mac.finish(first.threadId, first.turnId);
  }, 15_000);

  test("choosing a computer in chat continues the task but still requires separate consent", async () => {
    const { id: botId } = await add("Computer choice", "full_access");
    await enableDesktop(gw);
    let guided = false;
    model = async (input) => {
      if (input.messages.at(-1)?.role === "tool") return reply("Received");

      if (input.turn?.client_request_id.startsWith("parked:")) {
        guided = input.instructions.includes("use_desktop") && input.instructions.includes('operation="snapshot"');

        return tool("use_desktop", direct());
      }

      return tool("ask_user", { question: "Which computer?", options: ["Office Mac", "Laptop"] });
    };

    const { turnId } = await send(botId, "Check my browser for the visitor count on analytics.example.");

    const question = await eventually(
      async () => (await read(botId)).approvals.find((a) => a.turnId === turnId && a.parked),
      Boolean,
    );

    expect(question?.kind).toBe("question");
    const count = snapshots(mac).length;
    await gw.api.answerBotApproval({ approvalId: question!.id, approve: true, answer: "Office Mac" });

    const card = await eventually(
      async () => (await read(botId)).approvals.find((a) => a.kind === "approval" && a.status === "pending"),
      Boolean,
    );

    expect(guided).toBe(true);
    expect(card?.ruleOptions[0]).toMatchObject({ kind: "desktop", targetId: macId });
    expect(snapshots(mac)).toHaveLength(count);
    await gw.api.answerBotApproval({ approvalId: card!.id, approve: true });
    expect(await eventually(async () => !(await read(botId)).working, Boolean)).toBe(true);
    expect(snapshots(mac).slice(count)).toMatchObject([{ value: { operation: "snapshot", app: "Brave" } }]);
  }, 20_000);

  test("an ordinary bot task cannot acquire Desktop by spawning a side thread", async () => {
    const { id } = await add("Side task", "full_access");

    const parent = await activeMacThread(
      await invoke(id, "start_thread", {
        project_id: "scratch",
        workspace_id: macWorkspace,
        provider: "codex",
        provider_instance: "native",
        prompt: "Check the report.",
      }),
    );

    const child = await desktopSideThread(gw, parent, mac);

    try {
      expect(await snapshot(child)).toMatchObject({ isError: true, content: expect.stringContaining("refused") });
    } finally {
      for (const { threadId, turnId } of [child, parent]) mac.finish(threadId, turnId);
    }
  }, 15_000);

  async function ownerTask() {
    const scratch = (await gw.api.getOverview({})).projects.find((project) => project.kind === "scratch")!;

    const { thread } = await gw.api.createThread({
      projectId: scratch.id,
      workspaceId: macWorkspace,
      provider: Provider.CODEX,
      providerProfileId: "native",
      permissionMode: PermissionMode.FULL_AUTO,
      clientRequestId: Bun.randomUUIDv7(),
    });

    const threadId = thread!.id;
    const { turn } = await gw.api.sendMessage({ threadId, text: "Owner task", clientRequestId: Bun.randomUUIDv7() });
    const parent = { threadId, turnId: turn!.id };
    expect(await eventually(async () => mac.started.has(parent.turnId), Boolean)).toBe(true);

    return parent;
  }

  test("a child report carries a bot steer back to the owner task", async () => {
    const { id: botId } = await add("Report assistant", "full_access");
    const parent = await ownerTask();
    const child = await desktopSideThread(gw, parent, mac, true);
    const marker = Bun.randomUUIDv7();

    try {
      expect(
        await invoke(botId, "send_message", { thread_id: child.threadId, text: "Check the report", delivery: "steer" }),
      ).toMatchObject({ delivery: "steer", turn_id: child.turnId });
      expect(await snapshot(parent)).toMatchObject({ isError: false, content: "allowed" });
      mac.finish(child.threadId, child.turnId, marker);
      expect(
        await eventually(async () => [...mac.steered.values()].some((text) => text.includes(marker)), Boolean),
      ).toBe(true);
      expect(await snapshot(parent)).toMatchObject({ isError: true, content: expect.stringContaining("refused") });
    } finally {
      mac.finish(parent.threadId, parent.turnId);
    }
  }, 15_000);

  test("owner delegation keeps Desktop until a bot steers the parent turn", async () => {
    const { id: botId } = await add("Assistant", "full_access");
    const parent = await ownerTask();
    const { threadId } = parent;
    const child = await desktopSideThread(gw, parent, mac);

    try {
      expect(await snapshot(child)).toMatchObject({ isError: false, content: "allowed" });
      expect(
        await invoke(botId, "send_message", { thread_id: threadId, text: "Check the report", delivery: "steer" }),
      ).toMatchObject({ delivery: "steer", turn_id: parent.turnId });

      for (const scope of [parent, child])
        expect(await snapshot(scope)).toMatchObject({ isError: true, content: expect.stringContaining("refused") });
    } finally {
      for (const scope of [child, parent]) mac.finish(scope.threadId, scope.turnId);
    }
  }, 15_000);

  test("switching Desktop off and back on invalidates saved computer access", async () => {
    const { id: botId } = await add("Grant revision", "full_access");

    const result = await invoke(botId, "start_thread", desktop(), async (turnId) => {
      const card = await computerCard(botId, turnId, macId);
      await gw.api.answerBotApproval({ approvalId: card.id, approve: true, ruleOptionId: card.ruleOptions[0]!.id });
    });

    const first = await activeMacThread(result);
    expect(await snapshot(first)).toMatchObject({ isError: false, content: "allowed" });
    const grant = { workerId: macId, tool: AgentTool.DESKTOP };
    await gw.api.setAgentToolEnabled({ ...grant, enabled: false });
    await gw.api.setAgentToolEnabled({ ...grant, enabled: true });
    expect((await gw.api.listBotApprovalRules({ botId })).rules).toEqual([]);
    expect(await snapshot(first)).toMatchObject({ isError: true, content: expect.stringContaining("refused") });
    await denyDesktop(botId);
    mac.finish(first.threadId, first.turnId);
  }, 15_000);

  test("remembered computer access is bound to the bot and worker and rechecked during the active turn", async () => {
    const bot = await add("Desk coordinator", "full_access");
    const other = await add("Another coordinator", "full_access");
    const botId = bot.id;
    await enableDesktop(gw);

    await rememberDirect(botId);
    const { rules } = await gw.api.listBotApprovalRules({ botId });
    expect(rules).toMatchObject([{ botId, kind: "desktop", targetId: macId, source: "approval_card" }]);
    const ruleId = rules[0]!.id;

    // Both computers are enabled, in the same project. Changing either party requires another decision.
    await denyDirect(other.id, macId, mac);
    await denyDirect(botId, gw.workerId, gw.worker);
    await denyDesktop(other.id);
    await denyDesktop(botId, { ...desktop(), worker_id: gw.workerId, workspace_id: otherWorkspace });

    const ordinary = await activeMacThread(
      await invoke(botId, "start_thread", {
        project_id: "scratch",
        workspace_id: macWorkspace,
        provider: "codex",
        provider_instance: "native",
        prompt: "Check the report.",
      }),
    );

    expect(await snapshot(ordinary)).toMatchObject({ isError: true, content: expect.stringContaining("refused") });
    const automatic = await activeMacThread(await invoke(botId, "start_thread", desktop()));
    expect((await read(botId)).approvals.at(-1)?.allowedByRule?.id).toBe(ruleId);
    expect(await snapshot(automatic)).toMatchObject({ isError: false, content: "allowed" });
    await gw.api.deleteBotApprovalRule({ botId, ruleId });
    expect((await gw.api.listBotApprovalRules({ botId })).rules).toEqual([]);
    expect(await snapshot(automatic)).toMatchObject({ isError: true, content: expect.stringContaining("refused") });
    expect((await gw.api.getThread({ threadId: automatic.threadId })).thread?.status).toBe("running");
    await denyDesktop(botId);

    for (const { threadId, turnId } of [ordinary, automatic]) mac.finish(threadId, turnId);
  }, 25_000);
});
