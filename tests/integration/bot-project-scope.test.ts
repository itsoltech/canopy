import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { bots, Provider, type ui } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";
import type { BotModel } from "../../apps/gateway/src/bots/types.ts";
import { lastInput, reply, tool } from "./support/bots.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const decodeResult = Schema.decodeSync(Schema.fromJsonString(Schema.Json));
const scopeDenied = { error: expect.stringMatching(/outside the bot.s access/i) };

describe("bot project scope through the gateway", () => {
  let gw: ScriptedTestGateway;
  let allowed: ui.Project;
  let excluded: ui.Project;
  let sharedThread: ui.Thread;
  let privateThread: ui.Thread;
  const requested = new Map<string, { name: string; args: JsonObject }>();

  const model: BotModel = async (input) => {
    const prompt = lastInput(input);
    const last = input.messages.at(-1);
    const request = requested.get(prompt);

    if (last?.role === "tool") return reply(`${prompt}\n${last.text}`);

    return request ? tool(request.name, request.args) : reply("No tool requested");
  };

  const add = async (name: string, approvalPolicy = "safe") =>
    (
      await gw.api.createBot({
        clientRequestId: Bun.randomUUIDv7(),
        configuration: {
          name,
          shape: "round",
          color: "#22aaff",
          provider: Provider.CODEX,
          providerInstance: "native",
          model: "gpt-6.1-sol",
          approvalPolicy,
        },
      })
    ).bot!;

  const saveScope = (bot: bots.Bot, projectScope: MessageInitShape<typeof bots.BotProjectScopeSchema>) =>
    gw.api.updateBot({ botId: bot.id, configuration: bot.configuration, projectScope });

  const read = (id: string) => gw.core.bots.run((s) => s.conversation(gw.userId, id));

  const requestTool = async (botId: string, name: string, args: JsonObject = {}) => {
    const prompt = Bun.randomUUIDv7();
    requested.set(prompt, { name, args });
    const { turnId } = await gw.api.sendBotMessage({ botId, text: prompt, clientRequestId: prompt });

    return { prompt, turnId };
  };

  const toolResult = async (botId: string, prompt: string) => {
    const prefix = `${prompt}\n`;

    const result = await eventually(
      async () => (await read(botId)).messages.find((m) => m.senderId === botId && m.text.startsWith(prefix)),
      Boolean,
    );

    requested.delete(prompt);
    expect(result).toBeDefined();

    return decodeResult(result!.text.slice(prefix.length));
  };

  const invoke = async (botId: string, name: string, args?: JsonObject) =>
    toolResult(botId, (await requestTool(botId, name, args)).prompt);

  const projectName = async (id: string) => (await gw.api.getOverview({})).projects.find((p) => p.id === id)?.name;

  async function addThread(project: ui.Project, title: string) {
    const workspace = (
      await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/repo" })
    ).workspace!;

    return (
      await gw.api.createThread({
        projectId: project.id,
        workspaceId: workspace.id,
        provider: Provider.CODEX,
        clientRequestId: Bun.randomUUIDv7(),
        title,
      })
    ).thread!;
  }

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({ botModel: model });
    allowed = (await gw.api.createProject({ name: "Service desk" })).project!;
    excluded = (await gw.api.createProject({ name: "Private project" })).project!;

    sharedThread = await addThread(allowed, "Service desk thread");
    privateThread = await addThread(excluded, "Private thread");
    gw.core.bots.start(10);
  }, 30_000);

  afterAll(async () => {
    await gw?.close();
  });

  test("scope reads default to all and a settings save without a patch preserves selected access", async () => {
    const bot = await add("Settings bot");
    const fresh = (await gw.api.getBot({ botId: bot.id })).bot!;
    expect(fresh.configuration?.projectScope).toMatchObject({ allProjects: true, projectIds: [] });

    const selected = { allProjects: false, projectIds: [allowed.id] };
    expect((await saveScope(bot, selected)).bot?.configuration?.projectScope).toMatchObject(selected);

    const saved = await gw.api.updateBot({
      botId: bot.id,
      configuration: { ...fresh.configuration!, instructions: "Keep replies short." },
    });

    expect(saved.bot?.configuration?.instructions).toBe("Keep replies short.");
    expect(saved.bot?.configuration?.projectScope).toMatchObject(selected);

    for (const malformed of [{}, { allProjects: true, projectIds: [allowed.id] }]) {
      expect(await failure(saveScope(bot, malformed))).toContain("Choose all projects or select from your projects");
    }

    expect((await gw.api.getBot({ botId: bot.id })).bot?.configuration?.projectScope).toMatchObject(selected);
    expect((await saveScope(bot, { allProjects: true })).bot?.configuration?.projectScope).toMatchObject({
      allProjects: true,
      projectIds: [],
    });
  });

  test("selected access filters discovery, direct reads and actions while another bot retains access", async () => {
    const bot = await add("Service desk bot");
    const other = await add("Independent bot");
    const projectEntries = [allowed, excluded].map((p) => expect.objectContaining({ id: p.id }));
    expect(await invoke(bot.id, "list_projects")).toEqual(expect.arrayContaining(projectEntries));
    expect(await invoke(bot.id, "get_thread", { thread_id: privateThread.id })).toMatchObject({ id: privateThread.id });

    await saveScope(bot, { allProjects: false, projectIds: [allowed.id] });
    expect(await invoke(bot.id, "list_projects")).toEqual([expect.objectContaining({ id: allowed.id })]);
    expect(await invoke(bot.id, "list_threads")).toEqual([expect.objectContaining({ id: sharedThread.id })]);
    expect(await invoke(bot.id, "get_thread", { thread_id: sharedThread.id })).toMatchObject({ id: sharedThread.id });
    expect(await invoke(bot.id, "get_thread", { thread_id: privateThread.id })).toMatchObject(scopeDenied);
    expect(await invoke(bot.id, "read_thread", { thread_id: privateThread.id })).toMatchObject(scopeDenied);
    expect(await invoke(bot.id, "archive_threads", { thread_ids: [sharedThread.id, privateThread.id] })).toMatchObject(
      scopeDenied,
    );
    expect((await gw.api.getThread({ threadId: sharedThread.id })).thread?.archivedAt).toBeUndefined();
    expect(await invoke(bot.id, "rename_project", { project_id: excluded.id, name: "Blocked rename" })).toMatchObject(
      scopeDenied,
    );
    expect(await projectName(excluded.id)).toBe(excluded.name);

    await saveScope(bot, { allProjects: false, projectIds: [] });
    expect(await invoke(bot.id, "list_projects")).toEqual([]);
    expect(await invoke(other.id, "list_projects")).toEqual(expect.arrayContaining(projectEntries));
  }, 20_000);

  test("a delegation receipt requires its original bot and current project grant", async () => {
    const bot = await add("Delegating bot", "full_auto");

    const { turnId, prompt } = await requestTool(bot.id, "start_thread", {
      project_id: excluded.id,
      workspace_id: privateThread.workspaceId,
      provider: "codex",
      provider_instance: "native",
      prompt: "Read the task and return a report",
    });

    const delegated = Schema.decodeUnknownSync(Schema.Struct({ thread_id: Schema.String }))(
      await toolResult(bot.id, prompt),
    );

    const page = Schema.decodeUnknownSync(
      Schema.Struct({
        operations: Schema.Array(
          Schema.Struct({
            operation_id: Schema.String,
            thread_id: Schema.String,
            outcome: Schema.String,
          }),
        ),
      }),
    )(await invoke(bot.id, "read_bot_operation", { turn_id: turnId }));

    expect(page.operations).toEqual([
      { operation_id: expect.any(String), thread_id: delegated.thread_id, outcome: "accepted" },
    ]);
    const args = { operation_id: page.operations[0]!.operation_id };
    const other = await add("Second bot", "full_auto");
    const unavailable = { error: "This operation is unavailable in the current conversation." };
    expect(await invoke(other.id, "read_bot_operation", args)).toEqual(unavailable);
    await saveScope(bot, { allProjects: false, projectIds: [allowed.id] });
    expect(await invoke(bot.id, "read_bot_operation", args)).toEqual(unavailable);
  }, 20_000);

  test("a project removed while an action is pending stays protected after approval", async () => {
    const bot = await add("Pending approval bot", "always");

    const { prompt, turnId } = await requestTool(bot.id, "rename_project", {
      project_id: excluded.id,
      name: "Approved rename",
    });

    const pending = await eventually(
      async () => (await read(bot.id)).approvals.find((a) => a.turnId === turnId && a.status === "pending"),
      Boolean,
    );

    expect(pending).toBeDefined();

    await saveScope(bot, { allProjects: false, projectIds: [allowed.id] });
    const answer = await gw.api.answerBotApproval({ approvalId: pending!.id, approve: true });
    expect(answer.approval?.status).toBe("approved");
    expect(await toolResult(bot.id, prompt)).toMatchObject(scopeDenied);
    expect(await projectName(excluded.id)).toBe(excluded.name);
  }, 15_000);
});
