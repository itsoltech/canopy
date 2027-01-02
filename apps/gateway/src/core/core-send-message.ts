import { readProfileQuotaReset } from "../store/provider-usage.ts";
import { queuedProviderSwitch, switchTarget } from "../store/provider-switch-intent.ts";
import { TRANSFER_BUSY } from "../store/errors.ts";
import { checkMessageChoices } from "./message-choices.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { toUiSteer, toUiTurn, type ThreadRow } from "../store/index.ts";
import { coreCheckQuoteSources } from "./quotes.ts";
import { checkedQuotes } from "../store/quotes.ts";
import { titleContext } from "./thread-titles.ts";
import { checkedPermissionMode, coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { coreMessageAttachments } from "./core-attachments.ts";
import { coreComposeInput, coreMessageMentions } from "./core-mentions.ts";
import { coreAutoTitle } from "./core-titles.ts";
import { coreRun } from "./core-broadcast.ts";
import { providerOf } from "../store/instance-config.ts";
import { threadSandbox } from "../store/thread-sandbox.ts";
import {
  checkSandboxPlacement,
  sandboxGoalText,
  SANDBOX_GOAL_UNAVAILABLE,
  SANDBOX_MODE_REQUIRED,
  SANDBOX_SHELL_UNAVAILABLE,
} from "./thread-sandbox.ts";
import { coreShellInput } from "./core-shell.ts";
import { coreEnqueueTurn } from "./core-enqueue-turn.ts";
import { coreSendSteer, coreSteers, coreThreadSupportsSteer, type LinkedMessageInput } from "./core-messages.ts";
import { threadDiagnostic } from "./thread-diagnostics.ts";
import { hasProjectRoleMention, requireProjectAgentRoles } from "./thread-project-agent-roles.ts";
import { checkRequestDigest, type AdmissionState, type MessageResponse } from "./message-receipt.ts";
import { ownerMessageInput } from "./owner-message-input.ts";
import { withPlayfulHint } from "../store/playful-prompt.ts";
import { checkReplySuggestion } from "./reply-suggestions.ts";

/** A validated message, admitted later under the thread lock. `thread` is the row it was validated against. */
export type PreparedMessage =
  | { replay: MessageResponse }
  | { replay?: undefined; thread: ThreadRow; goal: string }
  | {
      replay?: undefined;
      thread: ThreadRow;
      goal?: undefined;
      pendingSwitchId?: string;
      checkedState: AdmissionState;
      input: ReturnType<typeof coreComposeInput>;
      permissionMode: string;
      title: Parameters<typeof titleContext>[0];
    };

/**
 * Every check that only reads: the thread's state, attachments, quotes, mentions and the model. It runs before the
 * thread lock, so slow reads never block other writes to the thread (admission checks the row again under it).
 */
export async function prepareMessage(
  core: GatewayCore,
  request: ui.SendMessageRequest,
  linked: LinkedMessageInput | undefined,
  selectedThread?: ThreadRow,
  requestDigest?: string,
): Promise<PreparedMessage> {
  const { threadId, clientRequestId } = request;
  let thread = selectedThread ?? (await coreRun(core, (s) => s.thread(threadId)));

  if (thread.owner_user_id !== core[coreState].options.userId) throw new InvalidError("thread not found");

  if (thread.archived_at) throw new InvalidError("the thread is archived");

  if (thread.preparation_fingerprint) throw new InvalidError("This thread's worktree is not ready.");

  if (thread.rewind_pending_id) throw new InvalidError("This thread is rewinding. Wait for it to finish.");

  if (thread.transfer_pending_id) throw new InvalidError(TRANSFER_BUSY);

  // Imported as history (docs/import.md): no provider session to continue in this thread.
  if (thread.imported?.mode === "history")
    throw new InvalidError("This thread was imported as history. Continue it in a new thread.");

  // The import still writes it or adopts its session (the database refuses such a turn from any path, too).
  if (thread.imported && (await core.imports.importing(threadId)))
    throw new InvalidError("This thread is still being imported. Try again when it's done.");
  const existing = await nativeReplay(core, threadId, clientRequestId, requestDigest);

  if (existing) return { replay: existing };

  const checkedState = admissionState(thread);
  const pending = selectedThread ? undefined : await core[coreState].actions.run(queuedProviderSwitch(threadId));

  if (pending?.provider_switch)
    thread = switchTarget(
      thread,
      pending.provider_switch,
      pending.model ?? "",
      pending.effort ?? "",
      pending.service_tier ?? "",
    );

  const files =
    request.attachmentIds.length > 0
      ? await coreMessageAttachments(core, request.attachmentIds, thread.worker_id ?? "")
      : undefined;

  const quotes = checkedQuotes(request.quotes, (message) => new InvalidError(message), request.text, request.mentions);

  await coreCheckQuoteSources(core, quotes, threadId);

  if (!request.text.trim() && !files && quotes.length === 0) throw new InvalidError("message is empty");

  const shell = linked
    ? undefined
    : coreShellInput(request.text, Boolean(files || quotes.length || request.mentions.length));

  const { mentions, goal } = await coreMessageMentions(
    core,
    { id: thread.id, cwd: thread.cwd ?? "" },
    request.text,
    request.mentions,
    files?.files,
  );

  if (
    thread.settings.browserOnly &&
    (shell ||
      files ||
      linked?.input.shellCommand !== undefined ||
      goal !== undefined ||
      sandboxGoalText(request.text) ||
      request.mentions.length ||
      (request.model && request.model !== thread.settings.model))
  )
    throw new InvalidError("Browser-only sessions accept text only with the selected model.");
  const sandbox = threadSandbox(thread);

  if (sandbox) {
    if (shell || linked?.input.shellCommand !== undefined) throw new InvalidError(SANDBOX_SHELL_UNAVAILABLE);

    if (goal !== undefined || sandboxGoalText(linked?.input.text ?? request.text))
      throw new InvalidError(SANDBOX_GOAL_UNAVAILABLE);

    if (request.permissionMode && checkedPermissionMode(request.permissionMode) !== "FULL_AUTO")
      throw new InvalidError(SANDBOX_MODE_REQUIRED);
    await checkSandboxPlacement(
      core,
      thread.worker_id ?? "",
      providerOf(thread.provider),
      thread.provider_profile_id ?? "",
      sandbox,
    );
  }

  if (goal !== undefined) {
    if (pending) throw new InvalidError("Wait for the provider change before setting a goal.");

    // The platform's /goal: the rest of the message is the objective (docs/goals.md).
    if (files || quotes.length > 0) throw new InvalidError("a /goal message cannot carry attachments or quotes");

    return { thread, goal };
  }

  const permissionMode = await checkMessageChoices(core, thread, request);

  const input =
    linked?.input ??
    shell ??
    coreComposeInput(
      core,
      thread.provider,
      request.text,
      mentions,
      files?.input(threadId, request.text, mentions),
      quotes,
    );

  return {
    thread,
    input: withPlayfulHint(input, request.text, request.playfulMode && !linked),
    permissionMode,
    checkedState,
    ...(pending && { pendingSwitchId: pending.id }),
    title: { text: request.text, mentions, quotes, attachments: input?.attachments },
  };
}

/**
 * Runs under the thread lock: the steer, the queued turn or the goal. Delivery to the worker and the pump are
 * deferred until the admission commits (ActionContext), so the lock never spans a worker or linked round trip.
 */
export async function admitMessage(
  core: GatewayCore,
  request: ui.SendMessageRequest,
  linked: LinkedMessageInput | undefined,
  validated: PreparedMessage,
  state: AdmissionState,
  ownerInput: boolean,
): Promise<MessageResponse> {
  const { clientRequestId } = request;
  let prepared = validated;

  // Archived, rewinding, reconfigured, a pull request (un)linked or an import started since the checks: validate
  // again, now under the lock.
  if (
    !prepared.replay &&
    (admissionKey(state) !==
      admissionKey(prepared.goal === undefined ? prepared.checkedState : admissionState(prepared.thread)) ||
      (prepared.goal === undefined ? prepared.pendingSwitchId : undefined) !== (state.pending_switch_id ?? undefined))
  )
    prepared = await prepareMessage(core, request, linked);
  else if (!prepared.replay) {
    const existing = await nativeReplay(core, prepared.thread.id, clientRequestId);

    if (existing) return existing;
  }

  if (prepared.replay) return prepared.replay;
  await checkReplySuggestion(core, request);
  const { thread } = prepared;
  const threadId = thread.id;

  if (hasProjectRoleMention(request.mentions)) await requireProjectAgentRoles(core, thread.project_id);

  if (prepared.goal !== undefined)
    return {
      goal: await core.setGoal(create(ui.SetGoalRequestSchema, { threadId, action: "set", objective: prepared.goal })),
    };

  const { permissionMode } = prepared;

  const original = request.viaMcp
    ? { ...prepared.input, text: prepared.input?.text ?? request.text, viaMcp: true }
    : prepared.input;

  const input =
    ownerInput && !linked ? ownerMessageInput(original, request.text, !!request.replySuggestionItemId) : original;

  const userId = core[coreState].options.userId;
  const running = await coreRun(core, (s) => s.steerTarget(threadId));

  if (
    !prepared.pendingSwitchId &&
    request.delivery === ui.MessageDelivery.STEER &&
    running &&
    thread.worker_id &&
    !threadSandbox(thread) &&
    (await coreThreadSupportsSteer(core, thread)) &&
    !(await core[coreState].actions.run(
      readProfileQuotaReset(thread, core.usage.now(), running.model || thread.settings.model || ""),
    ))
  ) {
    const created = await coreSteers(core, (s) =>
      s.create({
        threadId,
        turnId: running.id,
        text: request.text,
        userId,
        clientRequestId,
        model: request.model,
        effort: request.effort,
        serviceTier: request.serviceTier ?? "",
        permissionMode,
        ...(linked && { linked }),
        ...(input && { input: { ...input, text: input.text ?? request.text } }),
      }),
    );

    await coreSendSteer(core, created.id);
    threadDiagnostic(core, "message_decision", {
      threadId,
      turnId: running.id,
      steerId: created.id,
      delivery: "steer",
      reason: "running_turn",
    });

    return { steer: toUiSteer(await coreSteers(core, (s) => s.steer(created.id))) };
  }

  const turn = await coreEnqueueTurn(core, {
    threadId,
    text: request.text,
    userId,
    clientRequestId,
    model: request.model,
    effort: request.effort,
    serviceTier: request.serviceTier ?? "",
    permissionMode,
    ...(linked && { linked }),
    ...(prepared.pendingSwitchId
      ? {
          input: {
            ...input,
            text: input?.text ?? request.text,
            providerSelection: {
              bindingId: prepared.pendingSwitchId,
              provider: thread.provider,
              profileId: thread.provider_profile_id || "native",
            },
          },
        }
      : input && { input }),
  });

  await core.pump(threadId);
  threadDiagnostic(core, "message_decision", {
    threadId,
    turnId: turn.id,
    delivery: turn.dispatched ? "new_turn" : "queue",
    reason: running ? "queue_requested" : turn.dispatched ? "no_running_turn" : "thread_not_ready",
  });

  if (turn.ordinal === 1) coreAutoTitle(core, threadId, titleContext(prepared.title));

  return { turn };
}

/** A steer or turn admitted with this request id by any path (also without a receipt). */
async function nativeReplay(
  core: GatewayCore,
  threadId: string,
  clientRequestId: string,
  requestDigest?: string,
): Promise<MessageResponse | undefined> {
  const steer = await coreSteers(core, (s) => s.byClientRequest(threadId, clientRequestId));

  if (steer) {
    checkRequestDigest(undefined, requestDigest);

    return { steer: toUiSteer(steer) };
  }

  const turn = await coreRun(core, (s) => s.turnByClientRequest(threadId, clientRequestId));

  if (turn) checkRequestDigest(turn.provider_switch?.requestDigest, requestDigest);

  return turn && { turn: toUiTurn(turn) };
}

/** What the checks read from the thread row, as the admission lock reads it (message-receipt.ts). */
function admissionState(thread: ThreadRow): AdmissionState {
  return {
    worker_id: thread.worker_id,
    cwd: thread.cwd,
    provider: thread.provider,
    provider_profile_id: thread.provider_profile_id,
    provider_binding_id: thread.provider_binding_id ?? null,
    model: thread.settings.model ?? "",
    sandbox_digest: threadSandbox(thread)?.digest ?? "",
    archived: Boolean(thread.archived_at),
    deleted: Boolean(thread.deleted_at),
    rewind_pending_id: thread.rewind_pending_id ?? null,
    pull_request_revision: String(thread.pull_request_revision ?? 0),
    import_mode: thread.imported?.mode ?? null,
    // The checks refuse a thread still being imported.
    importing: false,
  };
}

/** A change in any of these means the checks must run again. */
function admissionKey(state: AdmissionState): string {
  return JSON.stringify([
    state.worker_id,
    state.cwd,
    state.provider,
    state.provider_profile_id,
    state.provider_binding_id,
    state.model,
    state.sandbox_digest,
    state.archived,
    state.deleted,
    state.rewind_pending_id,
    state.pull_request_revision,
    state.import_mode,
    state.importing,
  ]);
}
