import { automationKind } from "./automation-approval.ts";
import { prepareDirectTool } from "./desktop-tool.ts";
import { runDatabase } from "../database-runner.ts";
import { automationTask } from "./external-instructions.ts";
import { SqlClient } from "effect/sql";
import { reviewOwnerAction, reviewsOwnerCommand } from "./owner-action.ts";
import { SLACK_POST_ACTION, slackPostChannel } from "../connectors/slack-post-tool.ts";
import { slackPostFileRows } from "../connectors/slack-post-files.ts";
import { isHarness, providerOf } from "@canopy/domain/harnesses";
import { interactionViews } from "./tools/answer-interaction.ts";
import { wantsThreadPage } from "./tools/read-thread-page.ts";
import { isMemoryTool } from "@canopy/domain/memory-tools";
import { botMemoryCall } from "./memory.ts";
import { create } from "@bufbuild/protobuf";
import { bots, Provider, ui } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { isEntityId, nodeRef, splitId } from "@canopy/domain/computers";
import { Effect, Predicate } from "effect";
import { GatewayStore, Invalid, NotFound } from "../store/store.ts";
import { platformError } from "./errors.ts";
import { BotStore } from "./store.ts";
import { approvalPrompt, nextReplyHop, statusPhrase } from "./policy.ts";
import { threadSharingNotice } from "./approval-fields.ts";
import { fileApprovalPrompt, forwardingApproval, forwardingIds, localForwardTarget } from "./forwarding.ts";
import type { BotPlatformHost } from "./ports.ts";
import type { BotTurn, PreparedBotTool, StoredCall, ToolSpec } from "./types.ts";
import { areaTool } from "./tools/index.ts";
import { context, validate, type ToolResult } from "./tools/shared.ts";
import { automationMode } from "../worktrees/index.ts";
import { botThreadPermission } from "./thread-permission.ts";
import { botThreadConnectionEnabled, BOT_THREADS_DISCONNECTED } from "../store/module-access.ts";
import { threadToolNames, usesThreadConnection } from "./thread-tools.ts";
import { SettingsStore } from "../store/settings.ts";
import { usesBotProjectScope } from "./project-targets.ts";
import { resolveBotThreadPlacement, prepareBotPool, prepareDesktop } from "./start-thread-placement.ts";

/** Legacy tools: an unknown provider name keeps meaning Codex, as before. */
const legacyProvider = (name: string) => providerOf(name) || Provider.CODEX;

/** Resolve display labels through the same owner-scoped paths as the action. */
export async function describeBotTool(host: BotPlatformHost, tool: ToolSpec, args: JsonObject): Promise<string> {
  if (tool.source !== "platform") return statusPhrase(tool, args);
  const fields = tool.parameters["properties"];
  args = Object.fromEntries(
    Object.entries(localBotMessageArgs(host, tool.name, args)).filter(
      ([key]) => !key.endsWith("_name") && Predicate.isObject(fields) && Object.hasOwn(fields, key),
    ),
  );

  if (
    (usesThreadConnection(tool.name) || args["thread_id"] || args["project_id"]) &&
    !(await runDatabase(host.runtime, botThreadConnectionEnabled(host.userId)))
  )
    return statusPhrase(tool);
  const ref = Object.values(args).find((v) => Predicate.isString(v) && splitId(v).node);
  // The peer label is optional context for the action description.
  const node = Predicate.isString(ref) ? await host.linkedAgents.peer(ref).catch(() => "") : "";
  const machine = node ? ` on ${await host.linkedAgents.machine(node)}` : "";
  const phrase = (value: JsonObject) => statusPhrase(tool, value) + machine;

  try {
    const projectId = args["project_id"];
    const workerId = args["worker_id"];
    const threadId = args["thread_id"];
    const botId = args["bot_id"];

    const overview =
      Predicate.isString(projectId) || Predicate.isString(workerId)
        ? await host.linkedAgents.overview(Predicate.isString(projectId) ? "bot-thread" : undefined)
        : undefined;

    const projectName = overview?.projects.find((p) => p.id === projectId)?.name;
    const workerName = overview?.workers.find((w) => w.id === workerId)?.name;

    args = {
      ...args,
      ...(Predicate.isString(projectId) && { project_name: projectName ?? `a project (${projectId})` }),
      ...(Predicate.isString(workerId) && { worker_name: workerName ?? `a worker (${workerId})` }),
    };

    if (tool.name === "start_thread" && Predicate.isString(projectId)) {
      return phrase(args);
    }

    if (Predicate.isString(threadId))
      return phrase({ ...args, thread_name: (await host.linkedAgents.thread(threadId, "bot-thread")).title });

    if (tool.name === "send_bot_message" && Predicate.isString(botId)) {
      const bot = splitId(botId).node
        ? (await host.linkedAgents.ui("GetBot", create(bots.GetBotRequestSchema, { botId }), bots.GetBotResponseSchema))
            .bot
        : await host.bots.get(botId);

      const botName = bot?.configuration?.name;

      return phrase({ ...args, bot_name: botName ?? `a bot (${botId})` });
    }
  } catch {
    /* A missing label must not bypass validation of the actual action. */
  }

  return phrase({
    ...args,
    ...(Predicate.isString(args["project_id"]) && {
      project_name: args["project_name"] ?? `a project (${args["project_id"]})`,
    }),
    ...(Predicate.isString(args["bot_id"]) && { bot_name: `a bot (${args["bot_id"]})` }),
  });
}

/** A tool's own pre-approval check (see PlatformTool.prepare); throws errors the model can act on. */
export async function prepareBotTool(
  host: BotPlatformHost,
  turn: BotTurn,
  call: StoredCall,
): Promise<PreparedBotTool | undefined> {
  turn = await host.bots.run((s) => s.checkCallOrigin(host.userId, turn, call));

  if (
    call.tool.source === "mcp" &&
    call.tool.remoteName === SLACK_POST_ACTION &&
    call.arguments["attachment_ids"] !== undefined
  ) {
    if (!slackPostChannel(call.arguments)) throw new Invalid("Choose a Slack conversation and valid attachment IDs.");

    const files = await runDatabase(
      host.runtime,
      slackPostFileRows(
        { userId: host.userId, botId: turn.bot_id, turnId: turn.id, botLease: turn.lease_token },
        forwardingIds(call.arguments),
        await host.attachmentLimits(),
      ),
    );

    return fileApprovalPrompt(approvalPrompt(call.tool, call.arguments, statusPhrase(call.tool)), files);
  }

  if (call.tool.source !== "platform") return undefined;

  if (call.tool.name === "use_desktop" || automationKind(call.tool.name)) return prepareDirectTool(host, turn, call);
  call = await availableBotCall(host, {
    ...call,
    arguments: localBotMessageArgs(host, call.tool.name, call.arguments),
  });

  if (call.tool.name === "start_thread") validate(call.tool.parameters, call.arguments);

  const projectScope = usesBotProjectScope(call) ? await host.currentProjectIds(turn) : undefined;
  const requested = call;

  const placement = await resolveBotThreadPlacement(host, turn, call, projectScope);
  call = placement;
  await host.authorizeProjectCall(turn, call, projectScope);

  if (["start_thread", "send_message", "send_bot_message"].includes(call.tool.name)) nextReplyHop(turn.hops);

  if (["start_thread", "send_message"].includes(call.tool.name)) {
    if (call.tool.name === "send_message") validate(call.tool.parameters, call.arguments);
    const ids = forwardingIds(call.arguments);
    localForwardTarget(call.arguments, ids);
    const access = await host.authorizeThreadCall(turn, call, "prepare");

    if (placement.desktopComputer) return prepareDesktop(host, turn, call, placement.desktopComputer, ids);

    const thread = access && "restrictedThread" in access ? access.restrictedThread : undefined;
    const separateAudience = access && "projectControl" in access;
    const privateStatus = "Messaging a thread";
    const title = thread?.title.replace(/\s+/g, " ").trim();
    const phrase = thread || separateAudience ? privateStatus : await describeBotTool(host, call.tool, call.arguments);

    if (placement.pool) return prepareBotPool(host, turn, call, placement.pool, phrase, ids);

    const prompt = thread
      ? [
          title ? `Needs approval · Messaging “${title}”` : "Needs approval · Messaging a thread",
          `Sharing: ${threadSharingNotice}`,
          `Thread ID: ${thread.id}`,
          `Delivery: ${call.arguments["delivery"] === "steer" ? "Send to active turn" : "Queue"}`,
          `Message: ${context(host, turn, call).string("text")}`,
        ].join("\n")
      : approvalPrompt(call.tool, call.arguments, phrase);

    const forwarding = await forwardingApproval(host, turn, ids, prompt);

    if (thread) return { prompt: forwarding?.prompt ?? prompt, restrictedThreadId: thread.id };

    if (separateAudience) return { ...forwarding, prompt: forwarding?.prompt ?? prompt, statusPhrase: privateStatus };

    if (call !== requested)
      return { prompt: forwarding?.prompt ?? prompt, statusPhrase: phrase, approvalArguments: call.arguments };

    return forwarding;
  }

  const registered = areaTool.get(call.tool.name);

  if (registered?.prepare) validate(registered.spec.parameters, call.arguments);
  await host.authorizeThreadCall(turn, call, "prepare");

  const prepared = await registered?.prepare?.(context(host, turn, call));

  if (!reviewsOwnerCommand(call)) return prepared;

  const review = await host.actions.run(SqlClient.SqlClient.use((sql) => reviewOwnerAction(sql, turn, call)));

  return {
    ...prepared,
    ...("prompt" in review && { prompt: review.prompt }),
    approvalExempt: review.allowed,
    needsOwnerDecision: !review.allowed,
  };
}

/** A reference copied from a peer can still name a thread on the bot's own home. */
export function localBotMessageArgs(host: BotPlatformHost, name: string, args: JsonObject): JsonObject {
  const target = args["thread_id"];

  if (name !== "send_message" || !Predicate.isString(target) || !isEntityId(target)) return args;
  const attachments = args["attachment_ids"];

  // Keep the existing forwarding check for qualified targets, including moved threads.
  if (Array.isArray(attachments) && attachments.length) return args;

  const nodeId = host.localNodeId();

  if (nodeId === undefined) return args;
  const { id, node } = splitId(target);

  return node === nodeRef(nodeId) ? { ...args, thread_id: id } : args;
}

async function availableBotCall(host: BotPlatformHost, call: StoredCall): Promise<StoredCall> {
  const name = call.tool.name;

  if (!usesThreadConnection(name) || (await runDatabase(host.runtime, botThreadConnectionEnabled(host.userId))))
    return call;

  if (threadToolNames.has(name) || call.arguments["scope"] === "platform") throw new Invalid(BOT_THREADS_DISCONNECTED);

  // A disconnected bot can list and cancel its own reminders through the shared schedule tools.
  const { limit, offset } = call.arguments;

  return {
    ...call,
    arguments: {
      scope: "wakeup",
      ...(name === "cancel_schedule" && { schedule_id: call.arguments["schedule_id"]! }),
      ...(name === "list_schedules" && limit !== undefined && { limit }),
      ...(name === "list_schedules" && offset !== undefined && { offset }),
    },
  };
}

export async function botPlatform(host: BotPlatformHost, turn: BotTurn, call: StoredCall): Promise<ToolResult> {
  const args = localBotMessageArgs(host, call.tool.name, call.arguments);
  call = { ...call, arguments: args };
  const user = host.userId;

  const action = <A, E>(effect: Effect.Effect<A, E, GatewayStore | BotStore>) =>
    runDatabase(
      host.runtime,
      BotStore.use((s) => s.action(turn, call, effect)),
    );

  try {
    turn = await host.bots.run((s) => s.checkCallOrigin(user, turn, call));
    const { string, optional } = context(host, turn, call);
    call = await availableBotCall(host, call);
    validate(call.tool.parameters, args);

    const projectScope = usesBotProjectScope(call) ? await host.currentProjectIds(turn) : undefined;

    call = await resolveBotThreadPlacement(host, turn, call, projectScope);
    await host.authorizeProjectCall(turn, call, projectScope);

    if (["start_thread", "send_message"].includes(call.tool.name)) localForwardTarget(args, forwardingIds(args));
    const access = await host.authorizeThreadCall(turn, call);
    const questionId = access && "questionId" in access ? access.questionId : undefined;

    if (questionId && call.tool.name === "read_thread") {
      const questions = await host.actions.run(
        GatewayStore.use((store) => store.pendingInteractions(string("thread_id"), [questionId])),
      );

      return {
        interactions: interactionViews(questions),
        turns: [],
        messages: [],
        ...(wantsThreadPage(args) && { page: { next_before: null } }),
      };
    }

    if (isMemoryTool(call.tool.name)) return await botMemoryCall(context(host, turn, call));

    const linked = await host.linkedAgents.botTool(turn, call, projectScope);

    if (linked !== undefined) return linked;

    const registered = areaTool.get(call.tool.name);

    if (registered) {
      validate(registered.spec.parameters, args);

      return await registered.execute(context(host, turn, call));
    }

    switch (call.tool.name) {
      case "list_projects":
        return (await host.overview()).projects.map((p) => ({
          id: p.id,
          name: p.name,
          kind: p.kind,
          workspaces: p.workspaces.map((w) => ({ id: w.id, worker_id: w.workerId, label: w.label })),
        }));
      case "list_workers":
        return (await host.overview()).workers.map((w) => ({ id: w.id, name: w.name, online: w.online }));
      case "list_provider_instances":
        return (await host.listProviderInstances()).map((i) => ({
          id: i.id,
          label: i.label,
          provider: Provider[i.harness],
          kind: i.kind,
        }));
      case "list_models":
        return await listBotModels(host, turn, { string, optional });

      case "list_bots":
        return (await host.bots.list()).map((b) => ({ id: b.id, name: b.configuration?.name }));
      case "update_self":
        return await action(BotStore.use((s) => s.updateSelf(user, turn, call)));
      case "list_threads":
        return (await host.listThreads(string("project_id"))).map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
        }));
      case "get_thread": {
        const t = await host.getThread(string("thread_id"));

        return { id: t.id, title: t.title, status: t.status };
      }

      case "start_thread":
        return await startThread(host, turn, call, context(host, turn, call));

      case "send_message":
        return await host.sendBotThreadMessage(
          turn,
          call,
          string("thread_id"),
          optional("vault_profile_id")
            ? string("text") +
                "\n[canopy] Use agent_browser_vault_fill with profile=" +
                string("vault_profile_id") +
                " for owner review only."
            : string("text"),
          optional("delivery") || "queue",
        );
      case "send_bot_message":
        return await action(BotStore.use((s) => s.sendToBot(user, turn, call)));
      case "schedule_wakeup":
        return await action(BotStore.use((s) => s.wakeup(turn, call)));
      case "cancel_schedule":
        return await action(BotStore.use((s) => s.cancelWakeup(turn.bot_id, string("schedule_id"))));
      case "rename_thread":
        return await host.updateBotThread(
          turn,
          call,
          create(ui.UpdateThreadRequestSchema, { threadId: string("thread_id"), title: string("title", 200) }),
        );
      case "set_thread_model":
        return await host.updateBotThread(
          turn,
          call,
          create(ui.UpdateThreadRequestSchema, {
            threadId: string("thread_id"),
            model: string("model", 200),
            effort: optional("effort"),
          }),
        );
      default:
        return { error: "Unknown platform tool" };
    }
  } catch (error) {
    // Never echo SQL/transport diagnostics, credentials or internal URLs to the model or UI.
    // Validation messages (bad model, offline worker, unknown thread) go back so the bot can correct itself.
    return platformError(error);
  }
}

type Args = Pick<ReturnType<typeof context>, "string" | "optional">;

/** list_models defaults to the bot's worker and instance, preserving native harness aliases. */
async function listBotModels(host: BotPlatformHost, turn: BotTurn, { string, optional }: Args) {
  const requested = optional("provider");

  if (requested && !isHarness(requested)) throw new Invalid("unknown provider");

  if (!optional("worker_id")) {
    const config = (await host.bots.get(turn.bot_id)).configuration!;

    return await host.bots.run((s) =>
      s.harnessModels(
        host.userId,
        requested ? legacyProvider(requested) : config.provider,
        optional("provider_instance") || config.providerInstance,
        config.workerId,
      ),
    );
  }

  if (!(await host.overview()).workers.some((w) => w.id === string("worker_id")))
    throw new NotFound("worker not found");

  const provider = legacyProvider(string("provider"));

  return (await botModels(host, string("worker_id"), provider, string("provider_instance"))).map((m) => ({
    id: m.id,
    name: m.displayName || m.id,
    default: m.isDefault,
    efforts: m.efforts,
    default_effort: m.defaultEffort,
  }));
}

/** start_thread: a thread the bot starts in a workspace, with the instance's default model when none is given. */
async function startThread(host: BotPlatformHost, turn: BotTurn, call: StoredCall, { string, optional }: Args) {
  const owner = host.userId;
  const config = (await host.bots.get(turn.bot_id)).configuration!;
  const defaults = await host.actions.run(SettingsStore.use((s) => s.user(owner)));

  const permission = botThreadPermission(config, defaults.threadDefaults?.permissionMode);

  if (!permission || !isHarness(string("provider"))) throw new Invalid("unknown provider or permission");

  const provider = legacyProvider(string("provider"));

  // Without a model: the instance's default on the workspace's worker (bots must not guess model names).
  let model = optional("model");

  if (!model && !optional("pool_id")) {
    const workerId = (await host.overview()).projects
      .flatMap((p) => p.workspaces)
      .find((w) => w.id === string("workspace_id"))?.workerId;

    if (!workerId) throw new Invalid("workspace not found; use list_projects");
    const models = await botModels(host, workerId, provider, string("provider_instance"));
    model = (models.find((m) => m.isDefault) ?? models[0])?.id ?? "";

    if (!model && provider !== Provider.ANTIGRAVITY && provider !== Provider.ACP)
      throw new Invalid("this provider instance reports no models on that worker; use list_models or another instance");
  }

  return await host.startBotThread(
    turn,
    call,
    await host.inheritedWorkspace(
      create(ui.CreateThreadRequestSchema, {
        projectId: string("project_id"),
        workspaceId: string("workspace_id"),
        provider,
        providerProfileId: string("provider_instance"),
        model: model.slice(0, 200),
        effort: optional("effort"),
        permissionMode: permission,
        initialMessage: automationTask(
          turn,
          string("prompt"),
          optional("required_agent_tool"),
          optional("vault_grant_id"),
          optional("vault_profile_id"),
        ),
        title: optional("title"),
        clientRequestId: call.id,
        workspaceMode: automationMode(optional("workspace_mode")),
        baseRef: optional("base_ref"),
      }),
      host.userId,
      optional("parent_thread_id"),
    ),
  );
}

/** Visible models of one provider instance on a worker, from its last catalog report. */
async function botModels(host: BotPlatformHost, workerId: string, provider: Provider, instance: string) {
  const catalogs = await host.listModels(create(ui.ListModelsRequestSchema, { workerId }));
  const profile = catalogs.flatMap((c) => c.profiles).find((p) => p.provider === provider && p.profileId === instance);

  if (!profile)
    throw new Invalid(
      `provider instance ${instance} is not available on that worker; use list_provider_instances and list_workers`,
    );

  return profile.models.filter((m) => !m.hidden);
}
