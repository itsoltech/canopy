import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentTool, PermissionMode, Provider, RunAgentToolSchema, computerLink, ui } from "@canopy/contracts";
import { AGENT_BUS, CONFIG_SYNC, REMOTE_THREADS, qualifyId, splitId } from "@canopy/domain/computers";
import { parseJson } from "@canopy/domain/json";
import { REMOTE_DESKTOP_CAPABILITY, REMOTE_DESKTOP_MCP_CAPABILITY } from "@canopy/domain/release/protocol";
import { remoteServe, sharedHost, uiHandlers } from "@canopy/gateway/api";
import { Schema } from "effect";
import { linkedMessage } from "../../apps/gateway/src/computers/remote.ts";
import { runBotAutomation } from "../../apps/gateway/src/core/bot-automation-transport.ts";
import { botThreadConnectionEnabled, moduleDisabledMessage } from "../../apps/gateway/src/store/module-access.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import type { BotModel } from "../../apps/gateway/src/bots/types.ts";
import { linkedComputers } from "./support/computers.ts";
import { expectThreadDesktop } from "./support/thread-desktop.ts";
import {
  automationCommands,
  desktopRevision,
  enableDesktop,
  seedLegacyDesktopRule,
} from "./support/desktop-automation.ts";
import { lastInput, reply, tool } from "./support/bots.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { setModules } from "./support/module-settings.ts";

const id = () => Bun.randomUUIDv7();
const receiptSchema = Schema.Struct({ thread_id: Schema.String, turn_id: Schema.String });
const receipt = Schema.decodeUnknownSync(receiptSchema);
const readReceipt = Schema.decodeSync(Schema.fromJsonString(receiptSchema));
const denied = { isError: true, content: expect.stringContaining("Automation action refused") };

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

async function link(gw: ScriptedTestGateway, capabilities?: string[]) {
  const handlers = uiHandlers(gw.core);

  const links = linkedComputers({
    store: new ComputerStore(gw.runtime, gw.userId, gw.secretsKey),
    host: "127.0.0.1",
    core: gw.core,
    ...(capabilities && { capabilities }),
    serve: remoteServe(handlers, gw.core),
    shared: sharedHost(gw.core, handlers),
  });

  gw.core.computers = links;
  gw.core.network = links.options.network;
  await links.start();

  return links;
}

describe("bot Desktop consent across a pinned gateway link", () => {
  let a: ScriptedTestGateway;
  let b: ScriptedTestGateway;
  let node: string;
  let botId: string;
  let workspace: string;
  let project: string;
  let sharedProject: string;
  let model: BotModel;
  const remote = (value: string) => qualifyId(value, node);
  const chat = () => a.core.bots.run((s) => s.conversation(a.userId, botId));
  const actor = () => ({ kind: "bot" as const, id: botId, name: "Desk", hops: 1 });

  async function previews(waitForActive = false) {
    const controller = new AbortController();

    try {
      for await (const view of a.api.watchBotConversation({ botId }, { signal: controller.signal, timeoutMs: 5000 }))
        if (!waitForActive || view.previewTurns.length) return view.previewTurns;

      throw new Error("Missing bot conversation on the originating gateway");
    } finally {
      controller.abort();
    }
  }

  const snapshot = (threadId: string, turnId: string) =>
    b.worker.callTool({
      threadId,
      turnId,
      tool: "authorize_local_automation",
      args: { tool: AgentTool.DESKTOP, name: "desktop_snapshot", arguments: JSON.stringify({ app: "Test Editor" }) },
      expiresAt: new Date(Date.now() + 5000),
    });

  beforeAll(async () => {
    a = await startScriptedSqliteTestGateway({
      role: "desktop",
      worker: { hello: { capabilities: [REMOTE_DESKTOP_CAPABILITY, REMOTE_DESKTOP_MCP_CAPABILITY] } },
      botModel: (input) => model(input),
    });
    b = await startScriptedSqliteTestGateway({
      role: "desktop",
      worker: { hello: { host: { os: "darwin" }, capabilities: ["agent_tools_v1", REMOTE_DESKTOP_MCP_CAPABILITY] } },
    });
    a.worker.holdTurns = true;
    b.worker.holdTurns = true;
    await enableDesktop(b, true);
    const home = await link(a);
    const other = await link(b);
    node = other.hello().nodeId;
    const invitation = await home.createPairing(true);
    await other.pair(home.addresses[0]!, invitation.code, true);
    expect(await eventually(async () => home.canCall(node) && other.canCall(home.hello().nodeId), Boolean)).toBe(true);
    project = (await b.api.createProject({ name: "Desktop" })).project!.id;
    workspace = (await b.api.createWorkspace({ projectId: project, workerId: b.workerId, rootPath: "/repo" }))
      .workspace!.id;

    // Sharing configuration gives the same project a local ID on the bot home.
    const synced = await eventually(
      async () => (await a.core.overview()).projects.find((p) => p.name === "Desktop"),
      Boolean,
    );

    expect(synced).toBeDefined();
    sharedProject = synced!.id;
    botId = (
      await a.api.createBot({
        clientRequestId: id(),
        configuration: {
          name: "Desk",
          shape: "round",
          color: "#5588ff",
          provider: Provider.CODEX,
          providerInstance: "native",
          workerId: a.workerId,
          model: "gpt-6.1-sol",
          threadPermission: "full_auto",
          approvalPolicy: "full_access",
        },
      })
    ).bot!.id;
    a.core.bots.start();
  }, 30000);

  afterAll(async () => {
    await a?.core.bots.stop();
    await a?.core.computers?.close();
    await b?.core.computers?.close();
    await b?.close();
    await a?.close();
  });

  async function running(result: ReturnType<typeof receipt>, home = b) {
    const threadId = splitId(result.thread_id).id;
    const turnId = splitId(result.turn_id).id;
    expect(await eventually(async () => home.worker.started.has(turnId), Boolean)).toBe(true);

    return { threadId, turnId };
  }

  async function scratch(home: ScriptedTestGateway) {
    const bucket = (await home.core.overview()).projects.find((p) => p.kind === "scratch")!;

    return { projectId: bucket.id, workspaceId: bucket.workspaces.find((w) => w.workerId === home.workerId)!.id };
  }

  async function delegate(
    desktop: boolean | "remember" | "saved",
    placement: { project_id: string; workspace_id: string } = {
      project_id: sharedProject,
      workspace_id: remote(workspace),
    },
  ) {
    const prompt = desktop ? "Inspect the editor window" : "Check the project";
    let result = "";
    model = async (input) => {
      if (lastInput(input) !== prompt) return reply("Received");
      const last = input.messages.at(-1)!;

      if (last.role !== "tool") {
        const task = { provider: "codex", provider_instance: "native", prompt };

        return tool("start_thread", {
          ...placement,
          ...task,
          ...(desktop && { required_agent_tool: "desktop", worker_id: remote(b.workerId) }),
        });
      }

      result = last.text;

      return reply("Received");
    };

    const { turnId } = await a.api.sendBotMessage({ botId, text: prompt, clientRequestId: id() });

    if (desktop && desktop !== "saved") {
      const card = await eventually(
        async () => (await chat()).approvals.find((c) => c.turnId === turnId && c.status === "pending"),
        Boolean,
      );

      expect(card?.ruleOptions[0], result).toMatchObject({ kind: "desktop", targetId: remote(b.workerId) });
      await a.api.answerBotApproval({
        approvalId: card!.id,
        approve: true,
        ruleOptionId: desktop === "remember" ? card!.ruleOptions[0]!.id : "",
      });
    }

    const response = await eventually(async () => result, Boolean);
    expect(response).toContain("turn_id");

    const job = await running(readReceipt(response), splitId(placement.workspace_id).node ? b : a);

    return { ...job, botTurnId: turnId };
  }

  const operations = (gw: ScriptedTestGateway) => automationCommands(gw.worker);

  async function linkedFrame(turnId: string) {
    const controller = new AbortController();
    const nodeId = a.core.computers!.hello().nodeId;
    const request = { botId: qualifyId(botId, nodeId), botTurnId: qualifyId(turnId, nodeId) };

    try {
      for await (const event of b.api.watchAgentPreview(request, { signal: controller.signal, timeoutMs: 5000 }))
        return event;

      throw new Error("Missing Desktop preview on the linked computer");
    } finally {
      controller.abort();
    }
  }

  test("a thread uses the linked desktop on its own turn without creating a remote thread", async () => {
    const scope = await ownerTask();
    const grant = { workerId: b.workerId, tool: AgentTool.DESKTOP };
    await b.api.setAgentToolEnabled({ ...grant, allowPhysicalInput: true });

    try {
      await expectThreadDesktop(a, scope, b.worker, remote(b.workerId), "mcp");
    } finally {
      a.worker.finish(scope.threadId, scope.turnId);
      await b.api.setAgentToolEnabled({ ...grant, allowPhysicalInput: false });
    }
  }, 15000);

  test("use_desktop runs on the approved linked worker with Threads off and no project access", async () => {
    const configuration = (await a.core.bots.get(botId)).configuration!;

    const scope = (allProjects: boolean) =>
      a.api.updateBot({ botId, configuration, projectScope: { allProjects, projectIds: [] } });

    const worker_id = remote(b.workerId);
    const app = "Test Editor";
    const window_id = "w-151";
    const target = "@s123:e2";
    const prompt = "Select the search field in the editor";
    const before = operations(b).length;
    const threads = (await b.api.listThreads({})).threads.map((t) => t.id);
    const results: string[] = [];
    let listing = "";
    const resume = Promise.withResolvers<void>();
    b.worker.handlers.set("runAgentTool", (command, respond) => {
      if (command.$typeName !== "canopy.worker.v1.RunAgentTool") throw new Error("Missing Desktop operation");
      const { operation, desktopMcp } = command;

      if (desktopMcp?.name === "desktop_screenshot")
        return respond(true, { agentTool: { operation, mimeType: "image/png", data: png } });
      const text = desktopMcp?.name === "desktop_snapshot" ? `Search field ${target}` : "Field selected";
      respond(true, { agentTool: { operation, text } });
    });
    model = async (input) => {
      if (lastInput(input) !== prompt) return reply("Received");
      const last = input.messages.at(-1)!;

      if (last.role !== "tool") return tool("list_workers");

      if (!listing) {
        listing = last.text;

        return tool("use_desktop", { worker_id, operation: "snapshot", app, window_id });
      }

      results.push(last.text);

      if (results.length === 1 && last.text.includes(target)) {
        await resume.promise;

        return tool("use_desktop", {
          worker_id,
          operation: "mcp",
          name: "desktop_click",
          arguments: { ref_id: target },
        });
      }

      return reply("Finished");
    };

    await scope(false);
    const connected = () => a.runtime.runPromise(botThreadConnectionEnabled(a.userId));

    try {
      await setModules(b, "bots");
      expect(await eventually(connected, (enabled) => !enabled)).toBe(false);
      // Only a separate Desktop session works here. Ordinary thread sessions remain disabled on B.
      expect(
        await failure(
          a.core.linkedAgents.ui(
            "RunAgentTool",
            create(ui.RunAgentToolRequestSchema, {
              workerId: worker_id,
              operation: { tool: AgentTool.DESKTOP, operation: "snapshot", app, session: remote(id()) },
            }),
            ui.RunAgentToolResponseSchema,
            node,
          ),
        ),
      ).toContain(moduleDisabledMessage("threads"));
      await seedLegacyDesktopRule(a, botId, worker_id, "linked");
      const grantRevision = await desktopRevision(b);
      const { turnId } = await a.api.sendBotMessage({ botId, text: prompt, clientRequestId: id() });

      const card = await eventually(
        async () => (await chat()).approvals.find((c) => c.turnId === turnId && c.status === "pending"),
        Boolean,
      );

      expect(parseJson(listing)).toContainEqual(
        expect.objectContaining({ id: worker_id, agent_tools: expect.objectContaining({ desktop: "ready" }) }),
      );
      expect(card, results.join(" ")).toMatchObject({
        threadId: "",
        ruleOptions: [
          { kind: "desktop", targetId: worker_id, toolName: "mcp-v1:linked", desktopGrantRevision: grantRevision },
        ],
      });
      expect(operations(b)).toHaveLength(before);
      await a.api.answerBotApproval({ approvalId: card!.id, approve: true });
      expect(await eventually(async () => results[0], Boolean)).toContain(target);
      // A stale Stop from another computer must not interrupt this reply.
      const home = a.core.computers!.hello().nodeId;
      await b.api.interruptBot({ botId: qualifyId(botId, home), expectedTurnId: qualifyId(id(), home) });
      expect(await previews(true)).toMatchObject([
        {
          threadId: "",
          turnId,
          desktopWorkerId: worker_id,
          desktopApp: app,
          desktopComputer: expect.stringMatching(/.+/),
        },
      ]);
      expect(await linkedFrame(turnId)).toMatchObject({ state: "frame", width: 1, height: 1, mimeType: "image/png" });
      resume.resolve();
      expect(await eventually(async () => results[1], Boolean)).toContain("Field selected");
      const common = { tool: AgentTool.DESKTOP, session: `bot-${turnId}`, operation: "mcp" };
      const actions = operations(b).slice(before);
      expect(actions).toMatchObject([
        { ...common, desktopMcp: { name: "desktop_snapshot", grantRevision } },
        { ...common, desktopMcp: { name: "desktop_screenshot", grantRevision } },
        { ...common, desktopMcp: { name: "desktop_click", grantRevision, allowPhysicalInput: false } },
      ]);
      expect(actions.map((action) => parseJson(action.desktopMcp!.argumentsJson))).toEqual([
        { app, window_id, interactive_only: true },
        { app, window_id },
        { ref_id: target },
      ]);
      expect(operations(a)).toHaveLength(0);
      expect((await eventually(chat, (c) => !c.working)).working).toBe(false);
      expect(await previews()).toEqual([]);
    } finally {
      resume.resolve();
      b.worker.handlers.delete("runAgentTool");
      await setModules(b, "threads", "bots");
      expect(await eventually(connected, Boolean)).toBe(true);
      await scope(true);
    }

    expect((await b.api.listThreads({})).threads.map((t) => t.id)).toEqual(threads);
    expect((await a.api.listBotDelegatedThreads({ botId })).threads).toEqual([]);
  }, 20000);

  test("the linked transport checks both worker access and configuration sharing for every action", async () => {
    const before = operations(b).length;

    const operation = create(RunAgentToolSchema, {
      tool: AgentTool.DESKTOP,
      operation: "snapshot",
      app: "Test Editor",
      session: `bot-${id()}`,
    });

    const run = (revision: string) => runBotAutomation(a.core, remote(b.workerId), operation, undefined, revision);
    const approved = await desktopRevision(b);
    const grant = { workerId: b.workerId, tool: AgentTool.DESKTOP };
    let deliver: (() => void) | undefined;
    b.worker.handlers.set("runAgentTool", (command, respond) => {
      if (command.$typeName !== "canopy.worker.v1.RunAgentTool") throw new Error("Missing Desktop operation");

      if (command.operation === "cancel-desktop") return respond(true);
      deliver = () => respond(true, { agentTool: { operation: "mcp", text: "Stale window contents" } });
    });
    const pending = failure(run(approved));

    try {
      expect(await eventually(async () => !!deliver, Boolean)).toBe(true);
      await b.api.setAgentToolEnabled({ ...grant, enabled: false });
      expect(await failure(run(approved))).toContain("enable this automation tool");
    } finally {
      await b.api.setAgentToolEnabled({ ...grant, enabled: true });
      deliver?.();
      b.worker.handlers.delete("runAgentTool");
    }

    // Neither the in-flight response nor another request may cross the grant change.
    expect(await pending).toContain("Desktop access changed");
    expect(await failure(run(approved))).toContain("Desktop access changed");
    const current = await desktopRevision(b);
    expect(current).not.toBe(approved);
    const share = (enabled: boolean) => a.api.manageComputer({ action: "share_config", nodeId: node, enabled });
    await share(false);

    try {
      expect(await failure(run(current))).toContain("Share configuration");
      let listing = "";
      model = async (input) => {
        const last = input.messages.at(-1)!;

        if (last.role !== "tool") return tool("list_workers");
        listing = last.text;

        return reply("Checked access");
      };

      await a.api.sendBotMessage({ botId, text: "Check computer availability", clientRequestId: id() });
      expect(parseJson(await eventually(async () => listing, Boolean))).toContainEqual(
        expect.objectContaining({
          id: remote(b.workerId),
          agent_tools: expect.objectContaining({ desktop: "share_configuration_required" }),
        }),
      );
      expect(
        operations(b)
          .slice(before)
          .filter((action) => action.operation !== "cancel-desktop"),
      ).toHaveLength(1);
      expect(operations(a)).toHaveLength(0);
    } finally {
      await share(true);
    }
  }, 15000);

  test("revoking and restoring the worker grant does not restore an admitted Desktop turn", async () => {
    const placement = await scratch(b);

    const { threadId, turnId } = await delegate(true, {
      project_id: "scratch",
      workspace_id: remote(placement.workspaceId),
    });

    expect((await b.api.getThread({ threadId })).thread).toMatchObject(placement);
    expect(await snapshot(threadId, turnId)).toMatchObject({ isError: false, content: "allowed" });
    const grant = { workerId: b.workerId, tool: AgentTool.DESKTOP };
    await b.api.setAgentToolEnabled({ ...grant, enabled: false });
    await b.api.setAgentToolEnabled({ ...grant, enabled: true });
    expect(await snapshot(threadId, turnId)).toMatchObject(denied);
    b.worker.finish(threadId, turnId, "Done");
  }, 20000);

  test("the home rechecks a saved rule for each new linked task, leaving an admitted turn running", async () => {
    const first = await delegate("remember");
    const { rules } = await a.api.listBotApprovalRules({ botId });
    expect(rules).toMatchObject([{ kind: "desktop", targetId: remote(b.workerId) }]);
    const ruleId = rules[0]!.id;
    b.worker.finish(first.threadId, first.turnId);
    const second = await delegate("saved");
    expect((await chat()).approvals.find((c) => c.turnId === second.botTurnId)).toMatchObject({
      status: "approved",
      allowedByRule: { id: ruleId },
    });
    await a.api.deleteBotApprovalRule({ botId, ruleId });
    expect(await snapshot(second.threadId, second.turnId)).toMatchObject({ isError: false, content: "allowed" });
    b.worker.finish(second.threadId, second.turnId);
    const third = await delegate(true);
    expect((await chat()).approvals.find((c) => c.turnId === third.botTurnId)?.allowedByRule).toBeUndefined();
    await a.api.interruptThread({ threadId: remote(third.threadId), expectedTurnId: remote(third.turnId) });
    expect(
      await eventually(
        async () =>
          b.worker.commands.some(
            (c) => c.case === "interruptTurn" && c.value.threadId === third.threadId && c.value.turnId === third.turnId,
          ),
        Boolean,
      ),
    ).toBe(true);
    b.worker.finish(third.threadId, third.turnId);
  }, 20000);

  test("the same bot cannot reuse a computer approval in a follow-up on the same thread", async () => {
    const { threadId, turnId } = await delegate(true);
    expect(await previews(true)).toMatchObject([{ threadId: remote(threadId), turnId: remote(turnId) }]);
    expect(await snapshot(threadId, turnId)).toMatchObject({ isError: false, content: "allowed" });
    b.worker.finish(threadId, turnId, "Done");

    const next = await running(
      receipt(
        await a.core.linkedAgents.call(node, "send", actor(), id(), {
          target: threadId,
          target_kind: "thread",
          prompt: "Repeat",
          delivery: "queue",
        }),
      ),
    );

    expect(next.turnId).not.toBe(turnId);
    expect(await previews()).toEqual([]);
    expect(await snapshot(threadId, next.turnId)).toMatchObject(denied);
    b.worker.finish(threadId, next.turnId);
  }, 20000);

  test("a general bot task gets no Desktop and a forged worker claim cannot create a delegation", async () => {
    const { threadId, turnId } = await delegate(false);
    expect(await previews()).toEqual([]);
    expect(await snapshot(threadId, turnId)).toMatchObject(denied);
    b.worker.finish(threadId, turnId);

    const forged = await failure(
      a.core.linkedAgents.call(node, "spawn", actor(), id(), {
        request: {
          projectId: project,
          workspaceId: workspace,
          provider: Provider.CODEX,
          providerProfileId: "native",
          initialMessage: "Check",
          permissionMode: PermissionMode.FULL_AUTO,
        },
        desktop_worker_id: b.workerId,
      }),
    );

    expect(forged).toContain("Cannot verify Desktop approval");
  }, 20000);

  test("a legacy bot send is delivered but forged sender and grant metadata confer no Desktop access", async () => {
    const { threadId, turnId } = await delegate(false);
    b.worker.finish(threadId, turnId);

    const request = create(computerLink.LinkedAgentCallSchema, {
      operation: "send",
      callId: id(),
      actorId: botId,
      actorKind: "bot",
      hops: 1,
      sender: create(ui.AgentSenderSchema, { threadId: id() }),
      argumentsJson: JSON.stringify({
        target: threadId,
        target_kind: "thread",
        prompt: "Legacy message",
        desktop: { workerId: b.workerId, revision: "initial" },
      }),
    });

    for await (const response of a.core.computers!.remote(
      node,
      computerLink.LinkedAgentsService.method.callAgentBus,
      request,
      AbortSignal.timeout(5000),
    )) {
      const next = await running(readReceipt(linkedMessage(computerLink.LinkedAgentResultSchema, response).resultJson));
      expect(await snapshot(threadId, next.turnId)).toMatchObject(denied);
      b.worker.finish(threadId, next.turnId);

      return;
    }

    throw new Error("Missing legacy send receipt");
  }, 20000);

  test("a bot steer cannot borrow the active owner's Desktop permission", async () => {
    const { thread } = await b.api.createThread({
      projectId: project,
      workspaceId: workspace,
      provider: Provider.CODEX,
      providerProfileId: "native",
      permissionMode: PermissionMode.FULL_AUTO,
      clientRequestId: id(),
    });

    const threadId = thread!.id;
    const { turn } = await b.api.sendMessage({ threadId, text: "Owner task", clientRequestId: id() });
    const turnId = turn!.id;
    expect(await eventually(async () => b.worker.started.has(turnId), Boolean)).toBe(true);
    expect(await snapshot(threadId, turnId)).toMatchObject({ isError: false, content: "allowed" });

    const sent = receipt(
      await a.core.linkedAgents.call(node, "send", actor(), id(), {
        target: threadId,
        target_kind: "thread",
        prompt: "New target",
        delivery: "steer",
      }),
    );

    expect(sent.turn_id).toBe(remote(turnId));
    expect(await previews()).toEqual([]);
    expect(await snapshot(threadId, turnId)).toMatchObject(denied);
    b.worker.finish(threadId, turnId);

    const followup = await b.api.sendMessage({ threadId, text: "Independent owner task", clientRequestId: id() });
    const next = await running({ thread_id: threadId, turn_id: followup.turn!.id });
    expect(await snapshot(threadId, next.turnId)).toMatchObject({ isError: false, content: "allowed" });
    b.worker.finish(threadId, next.turnId);
  }, 15000);

  async function ownerTask(home = a) {
    const { thread } = await home.api.createThread({
      ...(await scratch(home)),
      provider: Provider.CODEX,
      providerProfileId: "native",
      permissionMode: PermissionMode.FULL_AUTO,
      clientRequestId: id(),
    });

    const threadId = thread!.id;
    const { turn } = await home.api.sendMessage({ threadId, text: "Owner request", clientRequestId: id() });

    return running({ thread_id: threadId, turn_id: turn!.id }, home);
  }

  test("a later bot task cannot borrow an owner's parent route when asking a question", async () => {
    const parent = await ownerTask(b);
    const home = a.core.computers!.hello().nodeId;
    const placement = await scratch(a);

    const result = await b.worker.callTool({
      ...parent,
      tool: "spawn_thread",
      args: {
        workspace_id: qualifyId(placement.workspaceId, home),
        title: "Child",
        prompt: "Inspect the report",
        provider: "codex/native",
      },
    });

    expect(result.isError, result.content).toBe(false);
    const child = await running(readReceipt(result.resultJson), a);
    b.worker.finish(parent.threadId, parent.turnId);
    a.worker.finish(child.threadId, child.turnId, "Report complete");

    async function callback(kind: string) {
      const callbackTurns = await eventually(
        async () => {
          await a.core.linkedAgents.tick();

          return b.core.linkedAgents.query<{ id: string }>(
            "SELECT id FROM turns WHERE thread_id=$1 AND client_request_id LIKE $2 AND status='running'",
            [parent.threadId, kind + ":%"],
          );
        },
        (rows) => rows.length === 1,
      );

      expect(callbackTurns).toHaveLength(1);

      return running({ thread_id: parent.threadId, turn_id: callbackTurns[0]!.id });
    }

    const report = await callback("report");
    expect(await snapshot(report.threadId, report.turnId)).toMatchObject({ isError: false, content: "allowed" });
    b.worker.finish(report.threadId, report.turnId);
    const source = await delegate(false, { project_id: "scratch", workspace_id: placement.workspaceId });

    const sent = await a.worker.callTool({
      ...source,
      tool: "send_message",
      args: { thread_id: child.threadId, prompt: "Ask the parent", delivery: "queue", notify: false },
    });

    expect(sent.isError, sent.content).toBe(false);
    const next = await running(readReceipt(sent.resultJson), a);

    const asked = await a.worker.callTool({
      ...next,
      tool: "ask_user",
      args: {
        wait: false,
        questions: [
          {
            id: "choice",
            kind: "single_choice",
            header: "Report",
            question: "Which report?",
            options: [{ label: "Today" }, { label: "Yesterday" }],
          },
        ],
      },
    });

    expect(asked.isError, asked.content).toBe(false);
    const question = await callback("question");
    expect(await snapshot(question.threadId, question.turnId)).toMatchObject(denied);
    b.worker.finish(question.threadId, question.turnId);
    a.worker.finish(next.threadId, next.turnId);
    a.worker.finish(source.threadId, source.turnId);
  }, 20000);

  for (const byBot of [true, false]) {
    test(`a thread acting for ${byBot ? "a bot cannot transfer" : "the owner keeps"} Desktop through linked delegation`, async () => {
      const source = byBot
        ? await delegate(false, { project_id: "scratch", workspace_id: (await scratch(a)).workspaceId })
        : await ownerTask();

      const common = { title: "Remote task", prompt: "Check the report", notify: false };
      const expected = byBot ? denied : { isError: false, content: "allowed" };

      async function invoke(tool: string, args: Record<string, string | boolean>) {
        const result = await a.worker.callTool({ ...source, tool, args });
        expect(result.isError, result.content).toBe(false);
        const target = await running(readReceipt(result.resultJson));

        try {
          expect(b.worker.turnModes.get(target.turnId)?.turn).toBe(PermissionMode.FULL_AUTO);
          expect(await snapshot(target.threadId, target.turnId)).toMatchObject(expected);
        } finally {
          b.worker.finish(target.threadId, target.turnId);
        }

        return target;
      }

      try {
        const child = await invoke("spawn_thread", {
          ...common,
          workspace_id: remote(workspace),
          project_id: remote(project),
          provider: "codex/native",
        });

        await invoke("send_message", {
          thread_id: remote(child.threadId),
          prompt: "Follow up",
          delivery: "queue",
          notify: false,
        });
        await invoke("start_thread", { ...common, workspace: remote(workspace), worker: remote(b.workerId) });
      } finally {
        a.worker.finish(source.threadId, source.turnId);
      }
    }, 20000);
  }

  test.each([
    { support: "no Desktop revisions", revisions: false, os: "darwin" },
    { support: "Desktop revisions only on macOS", revisions: true, os: "darwin" },
    { support: "Desktop revisions only on Linux", revisions: true, os: "linux" },
  ])(
    "a linked gateway with $support never upgrades a call to native Desktop",
    async ({ revisions, os }) => {
      const legacy = await startScriptedSqliteTestGateway({
        role: "desktop",
        worker: { hello: { host: { os }, capabilities: ["agent_tools_v1", REMOTE_DESKTOP_MCP_CAPABILITY] } },
      });

      try {
        await enableDesktop(legacy);
        legacy.worker.handlers.set("runAgentTool", (command, respond) => {
          if (command.$typeName !== "canopy.worker.v1.RunAgentTool") throw new Error("Missing Desktop operation");
          respond(true, { agentTool: { operation: command.operation, text: "Ordinary result" } });
        });
        const features: string[] = [REMOTE_THREADS, CONFIG_SYNC, AGENT_BUS];

        if (revisions) features.push("bot_desktop_grant_revision_v1");
        const peer = await link(legacy, features);
        const home = a.core.computers!;
        const invitation = await home.createPairing(true);
        await peer.pair(home.addresses[0]!, invitation.code, true);
        const target = peer.hello().nodeId;
        expect(await eventually(async () => home.canCall(target) && peer.canCall(home.hello().nodeId), Boolean)).toBe(
          true,
        );
        const workerId = qualifyId(legacy.workerId, target);

        const operation = create(RunAgentToolSchema, {
          tool: AgentTool.DESKTOP,
          operation: "snapshot",
          app: "Test Editor",
        });

        expect((await a.api.runAgentTool({ workerId, operation })).result?.text).toBe("Ordinary result");
        const revision = await desktopRevision(legacy);
        operation.session = `bot-${id()}`;
        const snapshot = runBotAutomation(a.core, workerId, operation, undefined, revision);

        if (revisions) {
          expect((await snapshot).text).toBe("Ordinary result");
          expect(operations(legacy)[1]).toMatchObject({ operation: "snapshot", session: operation.session });
          expect(operations(legacy)[1]!.desktopMcp).toBeUndefined();
        } else {
          expect(await failure(snapshot)).toContain("Update both computers to use Agent Desktop in bot chat");
        }

        const catalog = create(RunAgentToolSchema, {
          tool: AgentTool.DESKTOP,
          session: operation.session,
          operation: "catalog",
          desktopMcp: { name: "desktop_tools", argumentsJson: "{}" },
        });

        expect((await runBotAutomation(a.core, workerId, catalog, undefined, revision)).desktopError).toContain(
          "Update",
        );
        expect(operations(legacy)).toHaveLength(revisions ? 2 : 1);

        if (!revisions) return;

        for (const action of ["press", "open"]) {
          const call = { ...operation, operation: action, value: action === "press" ? "Tab" : "" };
          const output = await runBotAutomation(a.core, workerId, call, undefined, revision);

          if (os === "linux") expect(output.desktopError).toContain("Update");
          else expect(output.text).toBe("Ordinary result");
        }

        expect(
          operations(legacy)
            .slice(2)
            .map((cmd) => cmd.operation),
        ).toEqual(os === "linux" ? [] : ["press", "open"]);
      } finally {
        await legacy.core.computers?.close();
        await legacy.close();
      }
    },
    20000,
  );
});
