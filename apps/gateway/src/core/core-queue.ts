import { requireThreadModule } from "./thread-module-runtime.ts";
import { create } from "@bufbuild/protobuf";
import { PermissionMode, ui } from "@canopy/contracts";
import { Effect } from "effect";
import { placedAttachmentIds, relocateMentions, relocateQuotes } from "@canopy/domain";
import { coreCheckQuoteSources } from "./quotes.ts";
import { checkedQuotes } from "../store/quotes.ts";
import { withPlayfulHint } from "../store/playful-prompt.ts";
import {
  QueueConflict,
  QueueStore,
  permissionModeOf,
  toUiSteer,
  toUiTurn,
  type ThreadRow,
  type TurnRow,
} from "../store/index.ts";
import { coreState, InvalidError, type TurnInputJson } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { hasProjectRoleMention, requireProjectAgentRoles } from "./thread-project-agent-roles.ts";
import { attachmentsInput, coreMessageAttachments } from "./core-attachments.ts";
import { coreComposeInput, coreMessageMentions } from "./core-mentions.ts";
import { mentionsFromJson } from "../store/mentions.ts";
import { coreSendSteer, coreSteers } from "./core-messages.ts";
import { coreBroadcastThread, coreRun } from "./core-broadcast.ts";
import { coreShellInput } from "./core-shell.ts";
import { threadSandbox } from "../store/thread-sandbox.ts";
import {
  sandboxGoalText,
  SANDBOX_GOAL_UNAVAILABLE,
  SANDBOX_MODE_REQUIRED,
  SANDBOX_SHELL_UNAVAILABLE,
} from "./thread-sandbox.ts";
import { toUiQuote } from "../store/quotes.ts";
import { checkMessageChoices } from "./message-choices.ts";
import { matchesQueuedProvider, switchTarget } from "../store/provider-switch-intent.ts";

export async function corePublishQueued(
  hostContext: GatewayCore,
  row: TurnRow,
  choicesChanged = false,
): Promise<ui.Turn> {
  const turn = toUiTurn(row);
  hostContext.hub.publishThread(
    row.thread_id,
    create(ui.ThreadUpdateSchema, { change: { case: "turn", value: turn } }),
  );

  if (row.provider_switch || choicesChanged) await coreBroadcastThread(hostContext, row.thread_id);

  return turn;
}

export function coreQueue<A, E>(
  hostContext: GatewayCore,
  use: (store: QueueStore["Service"]) => Effect.Effect<A, E>,
): Promise<A> {
  return hostContext[coreState].actions.run(QueueStore.use(use));
}

async function queuedChoices(core: GatewayCore, thread: ThreadRow, current: TurnRow, edit: ui.EditQueuedTurnRequest) {
  if (
    edit.model === undefined &&
    edit.effort === undefined &&
    edit.serviceTier === undefined &&
    edit.permissionMode === undefined
  )
    return undefined;
  const model = edit.model ?? current.model ?? "";
  const effort = edit.effort ?? current.effort ?? "";
  const serviceTier = edit.serviceTier ?? current.service_tier ?? "";
  const permissionMode = edit.permissionMode ?? permissionModeOf(current.permission_mode);

  if (threadSandbox(thread) && permissionMode && permissionMode !== PermissionMode.FULL_AUTO)
    throw new InvalidError(SANDBOX_MODE_REQUIRED);

  let target = thread;

  if (current.provider_switch) {
    target = switchTarget(thread, current.provider_switch, model, effort, serviceTier);
  } else if (current.input.providerSelection && !matchesQueuedProvider(thread, current.input.providerSelection)) {
    const bindingId = current.input.providerSelection.bindingId;
    const binding = await coreQueue(core, (q) => q.queued({ ownerUserId: thread.owner_user_id, turnId: bindingId }));

    if (binding.thread_id !== current.thread_id || !binding.provider_switch)
      throw new InvalidError("The provider change for this message is unavailable.");
    target = switchTarget(
      thread,
      binding.provider_switch,
      binding.model ?? "",
      binding.effort ?? "",
      binding.service_tier ?? "",
    );
  }

  return {
    model,
    effort,
    serviceTier,
    permissionMode: await checkMessageChoices(core, target, { model, effort, serviceTier, permissionMode }),
  };
}

export interface CoreQueueMethods {
  reorderQueuedTurns(request: ui.ReorderQueuedTurnsRequest): Promise<ui.Turn[]>;
  editQueuedTurn(request: ui.EditQueuedTurnRequest): Promise<ui.Turn>;
  deleteQueuedTurn(turnId: string): Promise<ui.Turn>;
  restoreQueuedTurn(turnId: string): Promise<ui.Turn>;
  steerQueuedTurn(turnId: string): Promise<{ steer: ui.Steer; turn: ui.Turn }>;
}

export const coreQueueMethods: CoreQueueMethods = {
  // ------------------------------------------------------------------ the queue

  /** New order of the queued turns (docs/ui-api.md, "Kolejka"); every client hears each moved turn. */
  async reorderQueuedTurns(this: GatewayCore, request: ui.ReorderQueuedTurnsRequest): Promise<ui.Turn[]> {
    const rows = await coreQueue(this, (q) =>
      q.reorder({ threadId: request.threadId, ownerUserId: this[coreState].options.userId, turnIds: request.turnIds }),
    );

    const turns = rows.map(toUiTurn);

    for (const turn of turns)
      this.hub.publishThread(
        request.threadId,
        create(ui.ThreadUpdateSchema, { change: { case: "turn", value: turn } }),
      );

    return turns;
  },

  /** Compose the replacement prompt; the store binds new uploads and checks the revision before committing it. */
  async editQueuedTurn(this: GatewayCore, request: ui.EditQueuedTurnRequest): Promise<ui.Turn> {
    const ownerUserId = this[coreState].options.userId;
    const current = await coreQueue(this, (q) => q.queued({ turnId: request.turnId, ownerUserId }));

    if (current.revision !== request.expectedRevision) throw QueueConflict.changed();
    const thread = await coreRun(this, (s) => s.thread(current.thread_id));
    const text = request.text;

    if (threadSandbox(thread)) {
      if (text.startsWith("!")) throw new InvalidError(SANDBOX_SHELL_UNAVAILABLE);

      if (sandboxGoalText(text)) throw new InvalidError(SANDBOX_GOAL_UNAVAILABLE);
    }

    const given =
      request.mentionsComplete || request.mentions.length > 0
        ? request.mentions
        : relocateMentions(
            current.input.message ?? current.input.text ?? "",
            mentionsFromJson(current.input.mentions),
            text,
          );

    const previous = current.input.attachments ?? [];
    const fullFiles = request.attachmentsComplete || request.attachmentIds.length > 0;

    const files = request.attachmentIds.length
      ? await coreMessageAttachments(this, request.attachmentIds, thread.worker_id ?? "", previous)
      : undefined;

    const { mentions, goal } = await coreMessageMentions(
      this,
      { id: thread.id, cwd: thread.cwd ?? "" },
      text,
      given,
      files?.files ?? new Map((fullFiles ? [] : previous).map((a) => [a.id, a])),
    );

    if (goal !== undefined) throw new InvalidError("a /goal message does not wait in the queue; send it instead");

    const givenQuotes =
      request.quotesComplete || request.quotes.length
        ? request.quotes
        : relocateQuotes(current.input.message ?? current.input.text ?? "", current.input.quotes ?? [], text).map(
            toUiQuote,
          );

    const quotes = checkedQuotes(givenQuotes, (message) => new InvalidError(message), text, mentions);

    await coreCheckQuoteSources(this, quotes, thread.id);
    // Older clients edit badges without an explicit file list. Their unplaced files stay.
    const wasPlaced = new Set(placedAttachmentIds(mentionsFromJson(current.input.mentions)));
    const placed = new Set(placedAttachmentIds(mentions));
    const retained = fullFiles ? [] : previous.filter((a) => !wasPlaced.has(a.id) || placed.has(a.id));

    const base: TurnInputJson =
      files?.input(thread.id, text, mentions) ??
      (retained.length ? attachmentsInput(retained, text, mentions) : { text });

    if (!text.trim() && !base.attachments?.length && !quotes.length) throw new InvalidError("message is empty");

    const composed =
      coreShellInput(text, Boolean(base.attachments?.length || quotes.length || mentions.length)) ??
      coreComposeInput(
        this,
        current.provider_switch?.provider ?? current.input.providerSelection?.provider ?? thread.provider,
        text,
        mentions,
        base,
        quotes,
      ) ??
      base;

    const input =
      current.input.humanAuthored && !composed.shellCommand
        ? { ...composed, message: text, humanAuthored: true }
        : { ...composed, ownerSubmitted: true };

    if (hasProjectRoleMention(mentions)) await requireProjectAgentRoles(this, thread.project_id);

    const choices = await queuedChoices(this, thread, current, request);

    const row = await coreQueue(this, (q) =>
      q.edit({
        turnId: request.turnId,
        ownerUserId,
        input: withPlayfulHint(input, text, request.playfulMode),
        expectedRevision: request.expectedRevision,
        ...(choices && { choices }),
      }),
    );

    return corePublishQueued(this, row, Boolean(choices));
  },

  async deleteQueuedTurn(this: GatewayCore, turnId: string): Promise<ui.Turn> {
    const { row, expiredStart } = await coreQueue(this, (q) =>
      q.remove({
        turnId,
        ownerUserId: this[coreState].options.userId,
        underMemoryPressure: (workerId) => this.link.connections.get(workerId)?.memoryPressure === true,
      }),
    );

    const turn = await corePublishQueued(this, row);

    if (expiredStart) await this.pump(row.thread_id);

    return turn;
  },

  /** Undo of a delete: the turn is queued at its place again (and starts when it is the head of an idle thread). */
  async restoreQueuedTurn(this: GatewayCore, turnId: string): Promise<ui.Turn> {
    const row = await coreQueue(this, (q) => q.restore({ turnId, ownerUserId: this[coreState].options.userId }));
    const turn = await corePublishQueued(this, row);
    await this.pump(row.thread_id);

    return turn;
  },

  /** A queued message into the running turn now; when it cannot join, its turn is back at its place (SteerStore.queue). */
  async steerQueuedTurn(this: GatewayCore, turnId: string): Promise<{ steer: ui.Steer; turn: ui.Turn }> {
    return this[coreState].actions.transaction(async () => {
      await requireThreadModule(this);

      const { steer, turn } = await coreQueue(this, (q) =>
        q.steer({ turnId, ownerUserId: this[coreState].options.userId }),
      );

      const update = await corePublishQueued(this, turn);
      await coreSendSteer(this, steer.id);

      return { steer: toUiSteer(await coreSteers(this, (s) => s.steer(steer.id))), turn: update };
    });
  },
};
