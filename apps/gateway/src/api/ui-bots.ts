import { create } from "@bufbuild/protobuf";
import { EmptySchema } from "@bufbuild/protobuf/wkt";
import { bots, ui } from "@canopy/contracts";
import { type GatewayCore } from "../core/core.ts";
import { connectorGuard, credentialGuard, guard } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-service.ts";
import { sendBotInput } from "./discord-access.ts";
import { actorUserId, requireActor } from "./actor.ts";
import { PLAIN } from "./routed-context.ts";
import { Invalid } from "../store/errors.ts";
import { summarizeBotConversation } from "../core/bot-conversation-summary.ts";
import { generateBotMascot } from "../core/bot-mascot-generation.ts";
import { listBotSummaries } from "../core/bot-execution.ts";

export function botsHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  | "createBot"
  | "updateBot"
  | "generateBotMascot"
  | "deleteBot"
  | "getPersonalVault"
  | "updatePersonalVault"
  | "listBots"
  | "archiveBot"
  | "unarchiveBot"
  | "getBot"
  | "getBotProviderInstances"
  | "summarizeBotConversation"
  | "sendBotMessage"
  | "setBotMessageReaction"
  | "getBotDraft"
  | "saveBotDraft"
  | "watchBotConversation"
  | "readBotExchange"
  | "answerBotApproval"
  | "listBotApprovalRules"
  | "listThreadApprovals"
  | "listBotDelegatedThreads"
  | "deleteBotApprovalRule"
  | "interruptBot"
  | "retryBot"
  | "listBotRoutineRuns"
  | "setBotRoutineEnabled"
  | "deleteBotRoutine"
  | "cancelBotReminder"
  | "markBotRead"
  | "saveBotMcpServer"
  | "listBotMcpServers"
  | "deleteBotMcpServer"
  | "testBotMcpServer"
> {
  return {
    createBot: (r) => guard(async () => create(bots.GetBotResponseSchema, { bot: await core.bots.create(r) })),

    updateBot: (r) => guard(async () => create(bots.GetBotResponseSchema, { bot: await core.bots.update(r) })),

    deleteBot: (r) =>
      guard(async () => {
        await core.bots.remove(r.botId);

        return create(bots.DeleteBotResponseSchema);
      }),

    listBots: (r) =>
      guard(async () => create(bots.ListBotsResponseSchema, { bots: await listBotSummaries(core, r.includeArchived) })),

    archiveBot: (r) =>
      guard(async () => create(bots.GetBotResponseSchema, { bot: await core.bots.archive(r.botId, true) })),

    unarchiveBot: (r) =>
      guard(async () => create(bots.GetBotResponseSchema, { bot: await core.bots.archive(r.botId, false) })),

    getBotProviderInstances: (r) =>
      guard(async () => {
        await core.bots.get(r.botId);

        const instances = (await core.listProviderInstances()).map((i) =>
          create(ui.ProviderInstanceSchema, {
            id: i.id,
            harness: i.harness,
            label: i.label,
            kind: i.kind,
            accentColor: i.accentColor,
            models: i.models,
          }),
        );

        return create(ui.ListProviderInstancesResponseSchema, { instances });
      }),

    ...botInputHandlers(core),

    watchBotConversation: (r, context) => core.bots.watch(r.botId, context.signal, r.incremental, r.cursor, r),

    readBotExchange: (r) => guard(async () => await core.bots.exchangeView(r)),

    answerBotApproval: (r, context) =>
      guard(async () =>
        create(bots.AnswerBotApprovalResponseSchema, {
          approval: await core.bots.answer(r, actorUserId(core, context)),
        }),
      ),
    listBotApprovalRules: (r) =>
      guard(async () => create(bots.ListBotApprovalRulesResponseSchema, { rules: await core.bots.rules(r.botId) })),
    ...botThreadHandlers(core),
    deleteBotApprovalRule: (r) =>
      guard(async () => {
        await core.bots.deleteRule(r);

        return create(bots.DeleteBotApprovalRuleResponseSchema);
      }),

    interruptBot: (r) =>
      guard(async () => {
        await core.bots.interrupt(r.botId);

        return create(bots.InterruptBotResponseSchema);
      }),

    retryBot: (r) =>
      guard(async () => {
        await core.bots.retry(r.botId);

        return create(bots.RetryBotResponseSchema);
      }),

    ...botScheduleHandlers(core),

    markBotRead: (r) => guard(async () => create(bots.GetBotResponseSchema, { bot: await core.bots.markRead(r) })),

    saveBotMcpServer: (r) =>
      connectorGuard(async () =>
        create(bots.SaveBotMcpServerResponseSchema, { server: await core.bots.saveServer(r) }),
      ),

    listBotMcpServers: () =>
      connectorGuard(async () => create(bots.ListBotMcpServersResponseSchema, { servers: await core.bots.servers() })),

    deleteBotMcpServer: (r) =>
      connectorGuard(async () => {
        await core.bots.deleteServer(r.serverId);

        return create(bots.DeleteBotMcpServerResponseSchema);
      }),

    testBotMcpServer: (r) =>
      connectorGuard(async () =>
        create(bots.TestBotMcpServerResponseSchema, { tools: await core.bots.testServer(r.serverId) }),
      ),
  };
}

function botScheduleHandlers(
  core: GatewayCore,
): Pick<UiHandlers, "listBotRoutineRuns" | "setBotRoutineEnabled" | "deleteBotRoutine" | "cancelBotReminder"> {
  return {
    listBotRoutineRuns: (r, context) =>
      guard(() => core.bots.run((s) => s.listRoutineRuns(actorUserId(core, context), r))),

    setBotRoutineEnabled: (r) =>
      guard(async () => create(bots.BotRoutineResponseSchema, { routine: await core.bots.setRoutineEnabled(r) })),

    deleteBotRoutine: (r) =>
      guard(async () => {
        await core.bots.deleteRoutine(r);

        return create(bots.DeleteBotRoutineResponseSchema);
      }),

    cancelBotReminder: (r) =>
      guard(async () => {
        await core.bots.cancelReminder(r);

        return create(bots.CancelBotReminderResponseSchema);
      }),
  };
}

function botInputHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  | "getPersonalVault"
  | "updatePersonalVault"
  | "getBot"
  | "generateBotMascot"
  | "summarizeBotConversation"
  | "sendBotMessage"
  | "setBotMessageReaction"
  | "getBotDraft"
  | "saveBotDraft"
> {
  return {
    getPersonalVault: (r, context) =>
      credentialGuard(() => core.bots.run((s) => s.getPersonalVault(requireActor(context).userId, r))),
    updatePersonalVault: (r, context) =>
      credentialGuard(() => core.bots.run((s) => s.updatePersonalVault(requireActor(context).userId, r))),
    getBot: (r, context) =>
      guard(async () => {
        if (!r.includePendingApprovals) return create(bots.GetBotResponseSchema, { bot: await core.bots.get(r.botId) });

        if (!PLAIN.test(r.botId)) throw new Invalid("Invalid bot ID");

        return core.bots.run((s) => s.botWithPendingApprovals(actorUserId(core, context), r.botId));
      }),

    generateBotMascot: (r, context) =>
      guard(async () =>
        create(bots.GenerateBotMascotResponseSchema, {
          shape: await generateBotMascot(core, actorUserId(core, context), r, context.signal),
        }),
      ),

    sendBotMessage: (r, context) =>
      guard(async () => create(bots.SendBotMessageResponseSchema, { turnId: await sendBotInput(core, r, context) })),

    summarizeBotConversation: (r, context) =>
      guard(async () =>
        create(bots.SummarizeBotConversationResponseSchema, {
          summary: await summarizeBotConversation(core, r, context.signal),
        }),
      ),

    setBotMessageReaction: (r, context) =>
      guard(async () => {
        const result = await core.bots.run((s) => s.setUserMessageReaction(actorUserId(core, context), r));

        if (result.changed) core.bots.dispatchInput(result.steer);

        return create(EmptySchema);
      }),

    getBotDraft: (r, context) => guard(() => core.bots.run((s) => s.draft(actorUserId(core, context), r.botId))),
    saveBotDraft: (r, context) => guard(() => core.bots.run((s) => s.saveDraft(actorUserId(core, context), r))),
  };
}

function botThreadHandlers(core: GatewayCore): Pick<UiHandlers, "listThreadApprovals" | "listBotDelegatedThreads"> {
  return {
    listBotDelegatedThreads: (r, context) =>
      guard(() => core.bots.run((s) => s.listDelegatedThreads(actorUserId(core, context), r.botId))),
    listThreadApprovals: (r) =>
      guard(async () =>
        create(bots.ListThreadApprovalsResponseSchema, {
          approvals: await core.bots.pendingThreadApprovals(r),
        }),
      ),
  };
}

/** Owner toggles and deletion of event triggers; creation and edits go through the bot's conversation. */
export function botTriggerHandlers(core: GatewayCore): Pick<UiHandlers, "setBotTriggerEnabled" | "deleteBotTrigger"> {
  return {
    setBotTriggerEnabled: (r, context) =>
      guard(async () =>
        create(bots.BotTriggerResponseSchema, {
          trigger: await core.bots.run((s) =>
            s.updateTrigger(actorUserId(core, context), r.botId, r.triggerId, { enabled: r.enabled }),
          ),
        }),
      ),
    deleteBotTrigger: (r, context) =>
      guard(async () => {
        await core.bots.run((s) => s.deleteTrigger(actorUserId(core, context), r.botId, r.triggerId));

        return create(bots.DeleteBotTriggerResponseSchema);
      }),
  };
}
