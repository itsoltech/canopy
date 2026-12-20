import { batchStore } from "./store-batch.ts";
import { currentOwnerAccess, lostContext, markOwnerContext } from "../messengers/run-context-grant.ts";
import { operationRecovery } from "./store-operations.ts";
import { uuidSet } from "./storage.ts";
import { Context, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { StoreHooks, type ConfigJournal } from "../store/hooks.ts";
import type { bots } from "@canopy/contracts";
import type { AgentBusArgs, AttachmentLimits } from "@canopy/domain";
import type { BotTurn, StoredCall, ThreadFileTransfer } from "./types.ts";
import { setUserBotMessageReaction } from "./store-reactions.ts";
import { botMemoryAccess } from "./memory.ts";
import { botAccess } from "./store-access.ts";
import { botConfig } from "./store-config.ts";
import { botQueue } from "./store-queue.ts";
import { botMethods, botSelfUpdate } from "./store-bots.ts";
import { botConversation, botMcp } from "./store-conversation.ts";
import { personalVault } from "./store-vault.ts";
import { receiptPlan } from "./store-receipts.ts";
import { botConnectorSetup } from "./store-connectors.ts";
import { botVoiceStore } from "./store-voice.ts";
import { botApprovals, botTurns } from "./store-turns.ts";
import { botDeliveries, botWakeups } from "./store-wakeups.ts";
import { botHarnessStore } from "./store-harness.ts";
import { botRules } from "./store-rules.ts";
import { listDelegatedThreads } from "./store-delegation.ts";
import { botThreadApprovals } from "./thread-approvals.ts";
import { botExchange } from "./store-exchange.ts";
import { botDrafts } from "./drafts.ts";
import { queryMethods } from "../diagnostics/query-context.ts";
import { slackTurnContext } from "../messengers/channel-context-read.ts";
import { conversationContext } from "../messengers/store-outbound.ts";
import { botPoll } from "./poll.ts";
import { settleChatSteer } from "./store-chat-steer.ts";
import { checkThreadFileRecipient, messageDelegatingBot } from "./thread-messages.ts";
import type { CallSource } from "../store/agent-bus-types.ts";
import { botExecutions } from "./bot-execution.ts";
import { botParked } from "./parked.ts";
import { refuseBotCommand, settleRemovedWorker } from "./store-harness.ts";
import { refreshBotHistory } from "./harness-admission.ts";
import { recheckTrigger, triggerDispatchable, workerBotLink } from "./trigger-current.ts";
import { triggerStore } from "./triggers.ts";
import { matchTriggerEvents } from "./trigger-matcher.ts";
import { flushTriggerBatches } from "./trigger-flush.ts";
import { changeThreadSubscription } from "./thread-subscriptions.ts";

export {
  botConfiguration,
  botView,
  MAX_BOTS_PER_USER,
  remoteUrl,
  requiredString,
  type WakeupRow,
} from "./store-views.ts";

function makeStore(sql: SqlClient.SqlClient, key: Buffer, journal: ConfigJournal) {
  const access = botAccess(sql, key);
  const { routines, ...methods } = botQueue(sql, access);
  const config = botConfig(sql, access, methods.enqueue);
  const queue = { ...queryMethods("bots.queue", methods), routines: queryMethods("bots.queue", routines) };
  const core = { ...access, ...config, ...queue };
  const triggers = queryMethods("bots.queue", triggerStore(sql, core));
  const turns = botTurns(sql, core);

  return {
    setUserMessageReaction: (owner: string, request: bots.SetBotMessageReactionRequest) =>
      setUserBotMessageReaction(sql, access, owner, request),
    admitModelContext: (turn: import("./types.ts").BotTurn) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* access.fenced(turn);

          if (!(yield* currentOwnerAccess(sql, turn.id))) return yield* Effect.fail(lostContext());
          yield* markOwnerContext(sql, turn.id);
        }),
      ),
    memoryAccess: (owner: string, turn: import("./types.ts").BotTurn) => botMemoryAccess(sql, owner, turn),
    slackTurnContext: (owner: string, turn: import("./types.ts").BotTurn, includeBackground = true) =>
      slackTurnContext(sql, owner, turn, includeBackground),
    operationRecovery: (owner: string, turn: BotTurn, projection: "history" | "login") =>
      operationRecovery(sql, owner, turn, projection),
    conversationContext: (turn: import("./types.ts").BotTurn) => conversationContext(sql, turn),
    originEnabled: core.originEnabled,
    checkThreadFileRecipient: (owner: string, source: CallSource) => checkThreadFileRecipient(sql, owner, source),
    messageDelegatingBot: (
      owner: string,
      source: CallSource,
      args: AgentBusArgs["message_delegating_bot"],
      limits?: AttachmentLimits,
      transfer?: ThreadFileTransfer,
    ) => messageDelegatingBot(sql, core, owner, source, args, limits, transfer),
    interruptedTurns: (owner: string, ids: string[]) =>
      sql<{ id: string }>`SELECT t.id FROM bot_turns t JOIN bots b ON b.id=t.bot_id
      WHERE b.owner_user_id=${owner} AND t.id IN (${uuidSet(sql, ids)}) AND t.status='interrupted'`.pipe(
        Effect.map((rows) => new Set(rows.map((t) => t.id))),
      ),
    poll: (owner: string, now: Date, canClaim?: boolean) => botPoll(sql, owner, now, canClaim),
    executions: (owner: string) => botExecutions(sql, owner),
    handoffContext: access.handoffs.context,
    handoffFallback: access.handoffs.fallback,
    latestHandoff: access.handoffs.latest,
    owned: core.owned,
    active: core.active,
    save: core.save,
    enqueue: core.enqueue,
    submitInput: core.submitInput,
    rejectChatSteer: (input: import("./types.ts").BotSteerDelivery) =>
      settleChatSteer(sql, input.botId, input.turnId, input.inputId, false),
    finish: core.finish,
    changed: core.changed,
    fenced: core.fenced,
    servers: core.servers,
    resolvedServer: core.resolvedServer,
    ...queue.routines,
    ...botMethods(sql, journal, core),
    ...botSelfUpdate(sql, core),
    ...botConversation(sql, core),
    ...botExchange(sql, core),
    ...botDrafts(sql, core),
    ...botMcp(sql, core),
    ...botConnectorSetup(sql, core),
    ...batchStore(sql, core),
    ...personalVault(sql, core, key),
    receiptPlan: (owner: string, turn: BotTurn, call: StoredCall, outcome?: string) =>
      receiptPlan(sql, core, owner, turn, call, outcome),
    ...turns,
    ...botVoiceStore(sql, core),
    ...botApprovals(sql, core),
    ...botParked(sql, core),
    refreshBotHistory: (turn: import("./types.ts").BotTurn) => refreshBotHistory(sql, access, turn),
    recheckTrigger: (owner: string, turn: import("./types.ts").BotTurn, now: Date) =>
      recheckTrigger(sql, owner, turn, now),
    triggerDispatchable: (commandId: string, now: Date) => triggerDispatchable(sql, commandId, now),
    workerBotLink: (workerId: string) => workerBotLink(sql, workerId),
    refuseBotCommand: (id: string, workerId: string, epoch: bigint) => refuseBotCommand(sql, id, workerId, epoch),
    settleRemovedWorker: (turnId: string, workerId: string) => settleRemovedWorker(sql, turnId, workerId),
    ...triggers,
    changeThreadSubscription: (owner: string, turn: BotTurn, call: StoredCall, threadId: string, subscribe: boolean) =>
      turns.action(turn, call, changeThreadSubscription(sql, triggers, owner, turn, call, threadId, subscribe), owner),
    // Scheduled background work: due routines, then parked cards whose decision window closed.
    deliverRoutines: (user: string, now: Date) =>
      queue.routines
        .deliverRoutines(user, now)
        .pipe(
          Effect.andThen(botParked(sql, core).expireParked(user)),
          Effect.andThen(matchTriggerEvents(sql, user, now)),
          Effect.andThen(flushTriggerBatches(sql, core, user, now)),
        ),
    ...botRules(sql, core),
    listDelegatedThreads: (owner: string, botId: string) => listDelegatedThreads(sql, owner, botId),
    ...botThreadApprovals(sql),
    ...botWakeups(sql, core),
    ...botDeliveries(sql, core),
    ...queryMethods("bots.harness", botHarnessStore(sql, core)),
  };
}

export class BotStore extends Context.Service<BotStore, ReturnType<typeof makeStore>>()("canopy/gateway/BotStore") {
  static readonly layer = (key: Buffer) =>
    Layer.effect(
      BotStore,
      Effect.gen(function* () {
        const hooks = yield* StoreHooks;

        return queryMethods("bots.store", makeStore(yield* SqlClient.SqlClient, key, hooks.config));
      }),
    );
}
