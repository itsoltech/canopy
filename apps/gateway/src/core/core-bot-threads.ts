import { create, toJson, type JsonValue } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { GatewayStore, SettingsStore } from "../store/index.ts";
import { BotStore, botConfiguration } from "../bots/store.ts";
import type { BotTurn, StoredCall } from "../bots/types.ts";
import { delegationPrompt } from "../bots/external-instructions.ts";
import { coreRedeliver } from "./core-commands.ts";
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
import { copyConversationFiles, forwardedNotice } from "./bot-files.ts";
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
    return this.botAction(turn, call, async () => {
      const memoryAudience = await botThreadAudience(this, turn);

      if (request.forkThreadId || request.parentThreadId)
        await requireThreadAudience(this, request.forkThreadId || request.parentThreadId, [memoryAudience], true);
      const initialAttachmentIds = await copyConversationFiles(this, turn, call);
      const { actions, options } = this[coreState];
      const bot = await actions.run(BotStore.use((store) => store.owned(options.userId, turn.bot_id)));
      const defaults = await actions.run(SettingsStore.use((store) => store.user(options.userId)));
      const permissionMode = botThreadPermission(botConfiguration(bot), defaults.threadDefaults?.permissionMode);

      const thread = await this.createThread(
        create(ui.CreateThreadRequestSchema, {
          ...request,
          initialMessage: delegationPrompt(turn, request.initialMessage),
          initialAttachmentIds,
          permissionMode,
        }),
        undefined,
        false,
        { startedByBot: turn.bot_id, memoryAudience },
      );

      const turnId = await this.watchBotThread(turn, call, thread.id);
      await forwardedNotice(this, turn, call, thread.title);

      return {
        thread_id: thread.id,
        turn_id: turnId,
        worker_id: thread.workerId,
        ...(request.forkThreadId && { thread: toJson(ui.ThreadSchema, thread) }),
      };
    });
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

    const result = await this.botAction(turn, call, async () => {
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
    });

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
