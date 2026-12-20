import { providerOf } from "@canopy/domain/harnesses";
import { create, toJson, type JsonValue } from "@bufbuild/protobuf";

import { bots, ui } from "@canopy/contracts";

import { AGENT_BUS, REMOTE_BOTS, splitId } from "@canopy/domain/computers";

import { Predicate, Schema } from "effect";

import type { BotTurn, StoredCall, ToolResult } from "../bots/types.ts";

import { BotStore } from "../bots/store.ts";

import {
  requireLinkedChainCapacity,
  fail,
  isToolArguments,
  record,
  text,
  type Actor,
  type Arguments,
} from "./agents-context.ts";
import { requireLinkedModules } from "./agents-module-access.ts";
import { delegatedInstanceId, requireLinkedAcpSupport } from "./agents-provider.ts";
import type { LinkedAgents } from "./agents.ts";
import { PEER_READ_TIMEOUT_MS } from "./timing.ts";
import { answerLinkedInteraction, canDecideLinkedPermission } from "./bot-permission.ts";
import { requireDesktopLink } from "./bot-desktop.ts";
import { desktopPlacement } from "../bots/desktop-placement.ts";
import { botThreadPermission } from "../bots/thread-permission.ts";
import { automationTask, delegationPrompt } from "../bots/external-instructions.ts";
import { readThreadPage, wantsThreadPage } from "../bots/tools/read-thread-page.ts";
import { SettingsStore } from "../store/settings.ts";
import { projectInBotScope } from "../bots/project-scope.ts";

export interface AgentsBotToolsMethods {
  canDecidePermission(turn: BotTurn, call: StoredCall): Promise<boolean>;
  botTool(turn: BotTurn, call: StoredCall, projectScope?: readonly string[]): Promise<ToolResult>;
}

export const agentsBotToolsMethods: AgentsBotToolsMethods = {
  canDecidePermission: canDecideLinkedPermission,
  async botTool(this: LinkedAgents, turn: BotTurn, call: StoredCall, projectScope?: readonly string[]) {
    // The batch is local. Never redirect its saved targets to another home.
    if (call.tool.name === "archive_threads") return undefined;

    if (!isToolArguments(call.arguments)) return fail("Invalid linked agent arguments");
    const args = call.arguments;
    this.redirect(args);

    if (call.tool.name === "list_threads") {
      return await listBotThreads(
        this,
        args,
        turn,
        await this.gateway.botThreadAudiences(turn, true),
        await this.gateway.triggerThreadReads(turn),
        projectScope,
      );
    }

    if (call.tool.name === "list_bots") {
      return await listLinkedBots(this);
    }

    const ref = ["workspace_id", "thread_id", "bot_id", "worker_id", "request_id"]
      .map((key) => args[key])
      .find((v) => Predicate.isString(v) && splitId(v).node);

    if (!Predicate.isString(ref)) return undefined;
    const node = await this.peer(ref);
    const projectId = await this.sameHome(node, args);
    const ownBot = await this.gateway.bots.get(turn.bot_id);

    const actor: Actor = {
      id: turn.bot_id,
      kind: "bot",
      hops: turn.hops + 1,
      name: ownBot.configuration?.name || "Bot",
      ...(turn.routine_id && { routineId: turn.routine_id, routineTitle: turn.routine_title }),
    };

    requireLinkedChainCapacity(actor.hops, true);

    const action = async (run: () => Promise<JsonValue>) => {
      // Remote effects cannot share a local SQL transaction: two bots messaging each
      // other would otherwise hold their own bot locks while waiting for the peer.
      // Fence and mark first, as with MCP. Recovery never repeats an unknown write.
      await this.scope.run(BotStore.use((s) => s.remoteStarted(turn, call, true, projectScope)));

      return run();
    };

    switch (call.tool.name) {
      case "start_thread": {
        if (args["workspace_mode"] && args["workspace_mode"] !== "checkout")
          return fail(
            "Worktrees on linked computers are not supported yet. Open Canopy on the workspace's home computer to use a worktree.",
          );

        const desktop = desktopPlacement(call);

        if (call.tool.desktopShortcut === true && !desktop) return fail("Invalid desktop task placement.");

        if (args["required_agent_tool"] === "desktop") requireDesktopLink(this, node, !!desktop);

        return action(async () =>
          this.send(node, "spawn", actor, call.id, {
            ...(desktop && { desktop_scratch_id: splitId(desktop.project).id }),
            ...(args["required_agent_tool"] === "desktop" && {
              desktop_worker_id: splitId(text(args, "worker_id")).id,
            }),
            request: await botDefaultThreadRequest(
              this,
              node,
              { ...args, project_id: projectId },
              call.id,
              ownBot,
              turn,
            ),
            instructions: "",
            interactions: "parent",
            notify: true,
          }),
        );
      }

      case "send_message":
        return action(() =>
          this.send(node, "send", { ...actor, stayOnHome: !!projectScope }, call.id, {
            target: splitId(text(args, "thread_id")).id,
            target_kind: "thread",
            prompt: delegationPrompt(turn, text(args, "text")),
            delivery: args["delivery"] ?? "queue",
            notify: true,
          }),
        );
      case "send_bot_message":
        return action(() => sendLinkedBotMessage(this, turn, actor, node, call.id, args));
      case "get_thread":
        return toJson(
          ui.ThreadSchema,
          (
            await this.ui(
              "GetThread",
              create(ui.GetThreadRequestSchema, { threadId: text(args, "thread_id"), botThreadAccess: true }),
              ui.GetThreadResponseSchema,
            )
          ).thread!,
        );
      case "read_thread":
        return readBotThread(this, args);

      case "list_models":
        return toJson(
          ui.ListModelsResponseSchema,
          await this.ui(
            "ListModels",
            create(ui.ListModelsRequestSchema, { workerId: text(args, "worker_id") }),
            ui.ListModelsResponseSchema,
          ),
        );
      case "answer_interaction":
        return answerLinkedInteraction(this, node, actor, turn, call, projectScope);
      default:
        return fail("This bot tool is unavailable on a linked computer");
    }
  },
};

async function sendLinkedBotMessage(
  host: LinkedAgents,
  turn: BotTurn,
  actor: Actor,
  node: string,
  callId: string,
  args: Arguments,
) {
  const target = text(args, "bot_id");

  const requiresIsolatedBot = Boolean(await host.gateway.botThreadAudience(turn));

  const result = await host.send(node, "send", { ...actor, requiresIsolatedBot }, callId, {
    target: splitId(target).id,
    target_kind: "bot",
    prompt: text(args, "text"),
    notify: true,
  });

  if (!turn.routine_id)
    await host.query(
      `INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text,exchange_id)
  VALUES ($1,$2,$3,$4,$8,$5,'event',$6,$7) ON CONFLICT(turn_id,message_key) DO NOTHING`,
      [crypto.randomUUID(), turn.bot_id, turn.id, `linked:${callId}`, target, text(args, "text"), callId, turn.bot_id],
    );
  await host.query((d) => `UPDATE bots SET revision=revision+1,updated_at=${d.now} WHERE id=$1`, [turn.bot_id]);

  return { ...record(result), bot_id: target, exchange_id: callId };
}

function botThreadRequest(args: Arguments, callId: string): ui.CreateThreadRequest {
  const provider = providerOf(text(args, "provider"));

  if (!provider) return fail("Choose a provider from the destination worker.");

  return create(ui.CreateThreadRequestSchema, {
    workspaceMode: ui.WorkspaceMode.CHECKOUT,
    projectId: text(args, "project_id"),
    workspaceId: splitId(text(args, "workspace_id")).id,
    provider,
    providerProfileId: text(args, "provider_instance"),
    model: text(args, "model", true),
    effort: text(args, "effort", true),
    title: text(args, "title", true),
    initialMessage: text(args, "prompt"),
    clientRequestId: callId,
  });
}

async function botDefaultThreadRequest(
  host: LinkedAgents,
  node: string,
  args: Arguments,
  callId: string,
  bot: bots.Bot,
  turn: BotTurn,
) {
  const request = botThreadRequest(args, callId);
  await requireLinkedAcpSupport(host, node, request.provider);
  request.providerProfileId = await delegatedInstanceId(
    host,
    node,
    request.provider,
    request.providerProfileId,
    "toGlobal",
  );
  request.initialMessage = delegationPrompt(
    turn,
    automationTask(turn, request.initialMessage, text(args, "required_agent_tool", true)),
  );

  const defaults = await host.scope.run(SettingsStore.use((s) => s.user(host.owner)));
  request.permissionMode = botThreadPermission(bot.configuration!, defaults.threadDefaults?.permissionMode);

  return toJson(ui.CreateThreadRequestSchema, request);
}

async function readBotThread(hostContext: LinkedAgents, args: Arguments) {
  const snapshot = await hostContext.snapshot(text(args, "thread_id"), "bot-thread");

  const interactions = snapshot.interactions.map((i) => ({
    ...record(toJson(ui.InteractionSchema, i)),
    request: JSON.parse(i.requestJson),
  }));

  if (wantsThreadPage(args)) return { ...readThreadPage(snapshot, args), interactions };

  return {
    turns: snapshot.turns.map((t) => ({ id: t.id, status: t.status })),
    interactions,
    messages: snapshot.items
      .flatMap((i) =>
        i.item?.content.case === "agentMessage" || i.item?.content.case === "userMessage"
          ? [{ role: i.item.content.case === "agentMessage" ? "assistant" : "user", text: i.item.content.value.text }]
          : [],
      )
      .slice(-100),
  };
}

async function listBotThreads(
  hostContext: LinkedAgents,
  args: Arguments,
  turn: BotTurn,
  audiences: readonly string[],
  triggerRun = false,
  projectScope?: readonly string[],
): Promise<JsonValue> {
  await requireLinkedModules(hostContext);
  const project = Predicate.isString(args["project_id"]) ? args["project_id"] : "";

  if ((audiences.length || triggerRun) && splitId(project).node) return [];

  const request = create(ui.ListThreadsRequestSchema, {
    projectId: project,
    botThreadAccess: true,
    includeArchived: args["include_archived"] === true,
  });

  let threads = splitId(project).node
    ? (await hostContext.ui("ListThreads", request, ui.ListThreadsResponseSchema)).threads
    : await hostContext.gateway.listThreads(
        project,
        request.includeArchived,
        false,
        audiences,
        audiences.length ? await hostContext.gateway.sharedDelegatedThreads(turn) : [],
      );

  if (triggerRun) {
    const listable = await hostContext.gateway.triggerListableThreads(threads.map((t) => t.id));

    threads = threads.filter((t) => listable.has(t.id));
  } else if (!project && !audiences.length) {
    // Offline UI mirrors cannot attest the home's current module preference.
    const computers = hostContext.gateway.computers;
    const nodes = computers?.reachable().filter((node) => computers.capabilities(node).includes(AGENT_BUS)) ?? [];

    const others = await Promise.allSettled(
      nodes.map((node) => hostContext.ui("ListThreads", request, ui.ListThreadsResponseSchema, node)),
    );

    for (const response of others) if (response.status === "fulfilled") threads.push(...response.value.threads);
  }

  const query = String(args["query"] ?? "").toLowerCase();

  const statuses =
    args["statuses"] === undefined
      ? undefined
      : Schema.decodeUnknownSync(Schema.Array(Schema.String))(args["statuses"]);

  threads = threads
    .filter(
      (t) =>
        projectInBotScope(projectScope, t.projectId) &&
        (!query || t.title.toLowerCase().includes(query)) &&
        (!statuses?.length || statuses.includes(t.status)),
    )
    .slice(0, Math.min(Number(args["limit"] ?? 100), 500));

  return Promise.all(
    threads.map(async (t) => ({ ...record(toJson(ui.ThreadSchema, t)), machine: await hostContext.machine(t.nodeId) })),
  );
}

async function listLinkedBots(hostContext: LinkedAgents) {
  const own: { id: string; name: string | undefined; machine: string | undefined }[] = (
    await hostContext.gateway.bots.list()
  ).map((b) => ({
    id: b.id,
    name: b.configuration?.name,
    machine: "This computer",
  }));

  const others = await hostContext.gateway.gather<bots.ListBotsResponse>(
    "ListBots",
    create(bots.ListBotsRequestSchema),
    AbortSignal.timeout(PEER_READ_TIMEOUT_MS),
  );

  for (const response of others)
    for (const bot of response.bots) {
      if (!hostContext.gateway.computers?.capabilities(bot.nodeId).includes(REMOTE_BOTS)) continue;
      const peer = await hostContext.gateway.computers.computer(bot.nodeId);
      own.push({ id: bot.id, name: bot.configuration?.name, machine: peer?.displayName || peer?.name });
    }

  return own;
}
