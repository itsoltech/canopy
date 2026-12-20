import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { AgentTool, PermissionMode, Provider, computerLink, ui } from "@canopy/contracts";
import { qualifyId, splitId } from "@canopy/domain/computers";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { Schema } from "effect";
import { linkedMessage } from "../../apps/gateway/src/computers/remote.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import type { BotModel } from "../../apps/gateway/src/bots/types.ts";
import { linkedComputers } from "./support/computers.ts";
import { enableDesktop } from "./support/desktop-automation.ts";
import { lastInput, reply, tool } from "./support/bots.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const id = () => Bun.randomUUIDv7();
const receiptSchema = Schema.Struct({ thread_id: Schema.String, turn_id: Schema.String });
const receipt = Schema.decodeUnknownSync(receiptSchema);
const readReceipt = Schema.decodeSync(Schema.fromJsonString(receiptSchema));
const denied = { isError: true, content: expect.stringContaining("Automation action refused") };

async function link(gw: ScriptedTestGateway) {
  const links = linkedComputers({
    store: new ComputerStore(gw.runtime, gw.userId, gw.secretsKey),
    host: "127.0.0.1",
    serve: remoteServe(uiHandlers(gw.core), gw.core),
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
    a = await startScriptedSqliteTestGateway({ role: "desktop", botModel: (input) => model(input) });
    b = await startScriptedSqliteTestGateway({
      role: "desktop",
      worker: { hello: { host: { os: "darwin" }, capabilities: ["agent_tools_v1"] } },
    });
    a.worker.holdTurns = true;
    b.worker.holdTurns = true;
    await enableDesktop(b);
    const home = await link(a);
    const other = await link(b);
    node = other.hello().nodeId;
    const invitation = await a.api.createComputerPairing({});
    await b.api.linkComputer({ address: home.addresses[0]!, code: invitation.code });
    expect(await eventually(async () => home.canCall(node) && other.canCall(home.hello().nodeId), Boolean)).toBe(true);
    project = (await b.api.createProject({ name: "Desktop" })).project!.id;
    workspace = (await b.api.createWorkspace({ projectId: project, workerId: b.workerId, rootPath: "/repo" }))
      .workspace!.id;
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
    placement: "automatic" | { project_id: string; workspace_id: string } = {
      project_id: remote(project),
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

        if (placement === "automatic") return tool("use_desktop", { ...task, worker_id: remote(b.workerId) });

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

      expect(card?.ruleOptions[0]).toMatchObject({ kind: "desktop", targetId: remote(b.workerId) });
      await a.api.answerBotApproval({
        approvalId: card!.id,
        approve: true,
        ruleOptionId: desktop === "remember" ? card!.ruleOptions[0]!.id : "",
      });
    }

    const response = await eventually(async () => result, Boolean);
    expect(response).toContain("turn_id");

    const job = await running(
      readReceipt(response),
      placement === "automatic" || splitId(placement.workspace_id).node ? b : a,
    );

    return { ...job, botTurnId: turnId };
  }

  test("use_desktop selects the linked worker’s scratch workspace without a project lookup by the bot", async () => {
    const { threadId, turnId } = await delegate(true, "automatic");
    expect((await b.api.getThread({ threadId })).thread).toMatchObject({
      ...(await scratch(b)),
      workerId: b.workerId,
    });
    expect(await snapshot(threadId, turnId)).toMatchObject({ isError: false, content: "allowed" });
    const [task] = await previews(true);
    expect(task).toMatchObject({ threadId: remote(threadId), turnId: remote(turnId) });
    await a.api.interruptThread({ threadId: task!.threadId, expectedTurnId: task!.turnId });
    expect(
      await eventually(
        async () =>
          b.worker.commands.some(
            (c) => c.case === "interruptTurn" && c.value.threadId === threadId && c.value.turnId === turnId,
          ),
        Boolean,
      ),
    ).toBe(true);
    b.worker.finish(threadId, turnId, "Done");
  }, 20000);

  test("a private computer task outside project access returns only its exact linked Desktop result", async () => {
    const configuration = (await a.core.bots.get(botId)).configuration!;

    const scope = (allProjects: boolean) =>
      a.api.updateBot({ botId, configuration, projectScope: { allProjects, projectIds: [] } });

    await scope(false);

    try {
      const { threadId, turnId, botTurnId } = await delegate(true, "automatic");
      const placement = await scratch(b);
      expect((await b.api.getThread({ threadId })).thread).toMatchObject({ ...placement, workerId: b.workerId });
      expect(await snapshot(threadId, turnId)).toMatchObject({ isError: false, content: "allowed" });
      expect(await b.worker.callTool({ threadId, turnId, tool: "list_agents", args: {} })).toMatchObject({
        isError: true,
        content: expect.stringContaining("desktop task"),
      });
      const approval = (await chat()).approvals.find((c) => c.turnId === botTurnId)!;
      const home = a.core.computers!.hello().nodeId;

      const args = {
        event: turnId,
        project_id: placement.projectId,
        desktop_thread: threadId,
        desktop_workspace: placement.workspaceId,
        desktop_worker: b.workerId,
        text: "This callback is not the task result",
        status: "completed",
      };

      for (const field of ["event", "project_id", "desktop_thread", "desktop_workspace", "desktop_worker"]) {
        expect(
          await b.core.linkedAgents.call(home, "report", actor(), approval.id, { ...args, [field]: id() }),
        ).toEqual({ delivered: false });
      }

      expect(await b.core.linkedAgents.call(home, "question", actor(), approval.id, args)).toEqual({
        delivered: false,
      });
      const report = "The selected window shows 47 items.";
      model = async (input) => reply(lastInput(input).includes(report) ? report : "Received");
      b.worker.finish(threadId, turnId, report);
      expect(
        await eventually(async () => {
          await b.core.linkedAgents.tick();

          return (await chat()).messages.some((m) => m.senderId === botId && m.text === report);
        }, Boolean),
      ).toBe(true);

      const blocked: string[] = [];
      model = async (input) => {
        const last = input.messages.at(-1)!;

        if (last.role !== "tool") return tool("read_thread", { thread_id: remote(threadId) });
        blocked.push(last.text);

        if (blocked.length === 1)
          return tool("start_thread", {
            project_id: "scratch",
            workspace_id: remote(placement.workspaceId),
            required_agent_tool: "desktop",
            worker_id: remote(b.workerId),
            provider: "codex",
            provider_instance: "native",
            prompt: "Inspect the same window",
          });

        return reply("Finished");
      };

      await a.api.sendBotMessage({ botId, text: "Read that thread", clientRequestId: id() });
      expect(
        await eventually(
          async () => blocked.length,
          (count) => count === 2,
        ),
      ).toBe(2);

      for (const error of blocked) expect(error).toContain("outside the bot’s access");
    } finally {
      await scope(true);
    }
  }, 20000);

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
});
