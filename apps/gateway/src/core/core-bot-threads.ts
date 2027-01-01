import { create, equals, toJson, type JsonValue } from "@bufbuild/protobuf";
import { browserSessionSupported } from "./browser-only.ts";
import { Provider, ui } from "@canopy/contracts";
import { isUuid } from "../store/uuid.ts";
import { Effect, Predicate } from "effect";
import { GatewayStore, SettingsStore } from "../store/index.ts";
import { BotStore, botConfiguration } from "../bots/store.ts";
import type { BotTurn, StoredCall } from "../bots/types.ts";
import { delegationPrompt } from "../bots/external-instructions.ts";
import { coreRedeliver } from "./redeliver.ts";
import {
  authorizeBotThreadMessage,
  botThreadAudience,
  botThreadAudiences,
  requireThreadAudience,
} from "./bot-thread-audience.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { corePublishSteer } from "./core-messages.ts";
import type { GatewayCore } from "./core.ts";
import { coreBroadcastThread } from "./core-broadcast.ts";
import { conversationFiles, copyConversationFiles, forwardedNotice } from "./bot-files.ts";
import { forwardingIds } from "../bots/forwarding.ts";
import { planBotThreadCreation } from "./create-thread.ts";
import { threadInAudience } from "../bots/store-thread-audience.ts";
import { requireTaskPool } from "../task-pools.ts";
import { requiredString } from "../bots/json.ts";
import { allocateTaskWorkspace } from "./task-pool-placement.ts";
import { botThreadPermission } from "../bots/thread-permission.ts";

export interface CoreBotThreadsMethods {
  startBotThread(
    turn: BotTurn,
    call: StoredCall,
    request: ui.CreateThreadRequest,
  ): Promise<{ thread_id: string; turn_id: string | undefined; worker_id: string; thread?: JsonValue }>;
  watchBotThread(turn: BotTurn, call: StoredCall, threadId: string): Promise<string | undefined>;
  botThreadQueued(threadId: string): Promise<void>;
  sendBotThreadMessage(
    turn: BotTurn,
    call: StoredCall,
    threadId: string,
    text: string,
    delivery: string,
  ): Promise<{
    thread_id: string;
    turn_id: string;
    steer_id: string;
    delivery: string;
    worker_id?: string;
    completion?: "unavailable";
  }>;
  updateBotThread(
    turn: BotTurn,
    call: StoredCall,
    request: ui.UpdateThreadRequest,
  ): Promise<{ thread_id: string; title: string; model: string; effort: string }>;
}

export const coreBotThreadsMethods: CoreBotThreadsMethods = {
  /** Bot actions use the UI's validation, with creation, worker outbox, watch and result in one transaction. */
  async startBotThread(this: GatewayCore, turn: BotTurn, call: StoredCall, request: ui.CreateThreadRequest) {
    const { actions, options } = this[coreState];

    const vaultGrantId = call.arguments["vault_grant_id"];
    const browserOnly = call.tool.name === "start_thread" && call.arguments["required_agent_tool"] === "browser";

    if (vaultGrantId !== undefined && (!browserOnly || !Predicate.isString(vaultGrantId) || !isUuid(vaultGrantId)))
      throw new InvalidError("Choose a browser login from the vault.");

    if (
      browserOnly &&
      (request.provider !== Provider.CODEX ||
        !request.model ||
        request.fork ||
        request.forkAtTurnId ||
        forwardingIds(call.arguments).length)
    )
      throw new InvalidError("Browser tasks require a new Codex session with a selected model and text input only.");

    const plan = async (input: ui.CreateThreadRequest) => {
      const source = request.forkThreadId || request.parentThreadId;
      let memoryAudience = await botThreadAudience(this, turn);

      if (source) {
        if (
          memoryAudience &&
          !(await botThreadAudiences(this, turn, false)).length &&
          (await actions.run(threadInAudience(options.userId, source, [""])))
        )
          memoryAudience = "";
        await requireThreadAudience(this, source, [memoryAudience], true);
      }

      const bot = await actions.run(BotStore.use((store) => store.owned(options.userId, turn.bot_id)));
      const defaults = await actions.run(SettingsStore.use((store) => store.user(options.userId)));
      const permissionMode = botThreadPermission(botConfiguration(bot), defaults.threadDefaults?.permissionMode);

      const creation = await planBotThreadCreation(
        this,
        create(ui.CreateThreadRequestSchema, {
          ...input,
          clientRequestId: call.id,
          initialAttachmentIds: [],
          initialMessage: delegationPrompt(turn, request.initialMessage),
          permissionMode,
        }),
        { startedByBot: turn.bot_id, memoryAudience, browserOnly, ...(vaultGrantId && { vaultGrantId }) },
        () => copyConversationFiles(this, turn, call),
      );

      if (
        browserOnly &&
        (creation.workerId !== call.arguments["worker_id"] ||
          !browserSessionSupported(this.link.connections.get(creation.workerId)?.hello.capabilities))
      )
        throw new InvalidError("Connect and update the selected worker to start a browser-only session.");

      if (call.arguments["required_agent_tool"] === "desktop" && creation.workerId !== call.arguments["worker_id"])
        throw new InvalidError("The computer changed. Request desktop access again.");

      return { ...creation, memoryAudience, input };
    };

    return actions.workerAction(
      options.userId,
      turn,
      call,
      async () => {
        const ids = forwardingIds(call.arguments);

        if (ids.length) await conversationFiles(this, turn, ids);

        if (call.tool.name === "start_thread" && call.arguments["pool_id"] !== undefined) {
          const allocate = await planBotPool(this, turn, call, request);

          return async () => plan(await allocate());
        }

        const prepared = await plan(request);

        return async () => prepared;
      },
      async (prepare, commit) => {
        const admitted = await prepare();

        return admitted.prepare((start) =>
          commit(async () => {
            if (call.tool.name === "start_thread" && call.arguments["pool_id"] !== undefined)
              await this.workerPools.verifyTask(call.id, admitted.workerId, { kind: "bot", id: turn.bot_id });

            const current = await plan(admitted.input);

            if (
              current.memoryAudience !== admitted.memoryAudience ||
              current.workerId !== admitted.workerId ||
              current.rootPath !== admitted.rootPath ||
              !equals(ui.CreateThreadRequestSchema, current.request, admitted.request)
            )
              throw new InvalidError("The thread placement or permissions changed during preparation.");
            const thread = await start();
            const turnId = await this.watchBotThread(turn, call, thread.id);
            await forwardedNotice(this, turn, call, thread.title);

            return {
              thread_id: thread.id,
              turn_id: turnId,
              worker_id: thread.workerId,
              ...(request.forkThreadId && { thread: toJson(ui.ThreadSchema, thread) }),
            };
          }),
        );
      },
    );
  },

  async watchBotThread(
    this: GatewayCore,
    turn: BotTurn,
    call: StoredCall,
    threadId: string,
  ): Promise<string | undefined> {
    return this[coreState].actions.run(
      BotStore.use((bots) =>
        GatewayStore.use((store) =>
          Effect.gen(function* () {
            const target = (yield* store.turnsOf(threadId))[0];

            if (target) yield* bots.watchThread(turn, call, threadId, target.id);

            return target?.id;
          }),
        ),
      ),
    );
  },

  /** Publishes and dispatches a bot's atomically queued message after its commit. */
  async botThreadQueued(this: GatewayCore, threadId: string): Promise<void> {
    await coreBroadcastThread(this, threadId);
    await this.pump(threadId);
  },

  async sendBotThreadMessage(
    this: GatewayCore,
    turn: BotTurn,
    call: StoredCall,
    threadId: string,
    text: string,
    delivery: string,
  ) {
    if (delivery !== "queue" && delivery !== "steer") throw new InvalidError("delivery must be queue or steer");

    const result = await this[coreState].actions.action(
      turn,
      call,
      async () => {
        const access = await authorizeBotThreadMessage(
          this,
          turn,
          call,
          threadId,
          await botThreadAudiences(this, turn, true),
          "execute",
        );

        const separateAudience = access && "projectControl" in access;
        const thread = await this.getThread(threadId);
        const attachmentIds = await copyConversationFiles(this, turn, call);

        const prompt = separateAudience
          ? `[canopy] Message from a bot in a separate conversation. Continue in this thread. No reply is routed to the sender.\n\n${text}`
          : delegationPrompt(turn, text);

        const sent = await this.sendMessage(
          create(ui.SendMessageRequestSchema, {
            threadId,
            text: prompt,
            attachmentIds,
            clientRequestId: call.id,
            delivery: delivery === "steer" ? ui.MessageDelivery.STEER : ui.MessageDelivery.QUEUE,
          }),
        );

        const target = sent.steer?.turnId || sent.turn?.id;

        if (!target) throw new InvalidError("The message did not start a turn. Send a message without commands.");
        await this[coreState].actions.run(
          BotStore.use((bots) =>
            sent.steer
              ? bots.watchSteer(turn, call, threadId, sent.steer.id, !separateAudience)
              : bots.watchThread(turn, call, threadId, target, !separateAudience),
          ),
        );

        if (!separateAudience) await forwardedNotice(this, turn, call, thread.title);

        return {
          thread_id: threadId,
          turn_id: target,
          steer_id: sent.steer?.id ?? "",
          delivery: sent.steer ? "steer" : "queue",
          ...(separateAudience ? { completion: "unavailable" as const } : { worker_id: thread.workerId }),
        };
      },
      this[coreState].options.userId,
    );

    if (result.delivery === "steer") {
      const worker = "worker_id" in result ? result.worker_id : (await this.getThread(threadId)).workerId;
      await coreRedeliver(this, worker);
      await corePublishSteer(this, result.steer_id);
    } else await this.botThreadQueued(threadId);

    return result;
  },

  async updateBotThread(this: GatewayCore, turn: BotTurn, call: StoredCall, request: ui.UpdateThreadRequest) {
    return this.botAction(turn, call, async () => {
      const thread = await this.updateThread(request);

      return { thread_id: thread.id, title: thread.title, model: thread.model, effort: thread.effort };
    });
  },
};

async function planBotPool(core: GatewayCore, turn: BotTurn, call: StoredCall, request: ui.CreateThreadRequest) {
  const actor = { kind: "bot" as const, id: turn.bot_id };
  const poolId = requiredString(call.arguments, "pool_id", 200);
  const pool = requireTaskPool(await core.workerPools.automationPools(actor), request.projectId, poolId);
  const { workspace, project } = await core.worktrees.ownWorkspace(request.workspaceId);

  if (
    project.id !== request.projectId ||
    project.archivedAt ||
    project.kind !== "project" ||
    request.projectId !== call.arguments["project_id"] ||
    request.workspaceId !== call.arguments["workspace_id"] ||
    pool.provider !== call.arguments["provider"] ||
    pool.provider_instance !== call.arguments["provider_instance"]
  )
    throw new InvalidError("The pool or source project changed. Choose a placement again.");

  return async () => {
    const { placement, model } = await allocateTaskWorkspace(core, pool, workspace, call.id, {
      ...actor,
      ...(call.tool.poolGrant?.branch && { branch: call.tool.poolGrant.branch }),
      recheck: async () => {
        const { actions, options } = core[coreState];

        const receipt = await actions.transaction(() =>
          actions.run(BotStore.use((store) => store.admitWorkerAction(turn, call, options.userId))),
        );

        if (receipt) throw new InvalidError("This worker request already finished.");
      },
    });

    return create(ui.CreateThreadRequestSchema, {
      ...request,
      workspaceId: placement.workspace.id,
      workspaceMode: ui.WorkspaceMode.CHECKOUT,
      model,
    });
  };
}
