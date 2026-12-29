import { AdvisorConfigSchema, ui, type AdvisorConfig } from "@canopy/contracts";
import type { QueuedComposerEdit } from "./queued-composer-edit.ts";
import type { PermissionModeKey } from "./labels.ts";
import { requestJson, HttpError, type JsonBody } from "#lib/shared/http.ts";
import { isJsonObject } from "#lib/shared/json.ts";
import { resolvePendingSend } from "@canopy/client-state/pending-send";
import type { ComposerModelSelection } from "@canopy/client-state/composer-choices";
import { decode, encode } from "#lib/shared/wire.ts";
import type { Mention } from "@canopy/contracts";
import { mentionsToWire } from "#lib/features/mentions/wire.ts";
import type { WireQuote } from "#lib/features/quotes/quote.ts";

/** Browser-side calls to the BFF (same origin, JSON). */
const post = (path: string, body: JsonBody) => requestJson("POST", path, body);
const threadPath = (threadId: string) => `/api/threads/${encodeURIComponent(threadId)}`;

/** queue: the next turn; steer: into the running turn (without one the gateway queues it too). */
export type Delivery = "queue" | "steer";

export interface MessageOptions {
  playfulMode?: boolean;
  model?: string;
  effort?: string;
  serviceTier?: string;
  permissionMode?: PermissionModeKey;
  replySuggestionItemId?: string;
  providerSwitch?: Pick<
    ui.SwitchThreadProviderRequest,
    | "provider"
    | "providerProfileId"
    | "expectedProvider"
    | "expectedProviderProfileId"
    | "expectedProviderThreadId"
    | "expectedProviderBindingId"
    | "continueTurnId"
  >;
}

/**
 * A message: `turn` when it became a turn (queued, also a steer without a running turn), `steer` when it
 * joins the running turn. `model` / `effort` / `permissionMode`: this turn only (unset = the thread's defaults; a
 * steer runs in the mode of the turn it joins). `quotes`: passages of the thread it quotes (quote drafts), steer too.
 */
export async function sendMessage(
  threadId: string,
  text: string,
  clientRequestId: string,
  turn: MessageOptions = {},
  delivery: Delivery = "queue",
  attachmentIds: readonly string[] = [],
  mentions: readonly Mention[] = [],
  quotes: readonly WireQuote[] = [],
  onWaiting?: () => void,
  pending?: { signal: AbortSignal; beforeAttempt?: () => Promise<void> },
  draft?: { draftId: string; draftRevision: string },
): Promise<ui.SendMessageResponse> {
  const body = {
    text,
    clientRequestId,
    ...draft,
    ...turn,
    delivery,
    ...(attachmentIds.length > 0 && { attachmentIds }),
    ...(mentions.length > 0 && { mentions: mentionsToWire(mentions) }),
    ...(quotes.length > 0 && { quotes }),
  };

  return resolvePendingSend(
    async () => {
      await pending?.beforeAttempt?.();
      const result = await requestJson("POST", `${threadPath(threadId)}/messages`, body, 40_000, pending?.signal);

      return isJsonObject(result) && result["pending"] === true
        ? undefined
        : decode(ui.SendMessageResponseSchema, result);
    },
    {
      // A lost HTTP response cannot establish whether the BFF/home committed the request.
      uncertain: (error) => !(error instanceof HttpError) || [408, 502, 503, 504].includes(error.status),
      onWaiting,
      signal: pending?.signal,
      maxAttempts: pending ? 1 : undefined,
    },
  );
}

/** The thread's default model, effort and permission mode: unset = unchanged, "" = the profile's default. */
export async function updateThread(
  threadId: string,
  change: {
    model?: string;
    effort?: string;
    serviceTier?: string;
    permissionMode?: PermissionModeKey;
    title?: string;
    sandboxProfileId?: string;
    detachedFromSource?: boolean;
    autoArchiveOnMerge?: boolean;
    resetAutoArchiveOnMerge?: boolean;
    /** Missing = unchanged; an empty model turns the advisor off. */
    advisor?: AdvisorConfig;
  },
): Promise<ui.Thread | undefined> {
  const { advisor, ...rest } = change;
  const body = advisor ? { ...rest, advisor: encode(AdvisorConfigSchema, advisor) } : rest;

  return decode(ui.UpdateThreadResponseSchema, await post(`${threadPath(threadId)}/settings`, body)).thread;
}

/** Applies to the expected running turn; the response arrives after the worker acknowledges it. */
export async function updateTurnPermissions(
  threadId: string,
  turnId: string,
  permissionMode: PermissionModeKey,
): Promise<ui.Turn> {
  const response = decode(
    ui.UpdateTurnPermissionsResponseSchema,
    await post(`${threadPath(threadId)}/permissions`, { turnId, permissionMode }),
  );

  if (!response.turn) throw new Error("Could not confirm the permission change.");

  return response.turn;
}

/** Shared by panel, palette and the future sidebar context menu. The title arrives on the live streams. */
export async function regenerateTitle(threadId: string): Promise<void> {
  await post(`${threadPath(threadId)}/regenerate-title`, {});
}

/** A new main thread with the history of `threadId` up to and including the ended turn `turnId` ("Fork from here"). */
export async function forkThread(
  threadId: string,
  turnId: string,
  forkSelection: ComposerModelSelection,
): Promise<ui.Thread | undefined> {
  return decode(ui.CreateThreadResponseSchema, await post(`${threadPath(threadId)}/fork`, { turnId, forkSelection }))
    .thread;
}

/** Opens the thread's directory in the file manager of its worker's computer. */
export async function revealThreadDirectory(threadId: string): Promise<void> {
  await requestJson("POST", `${threadPath(threadId)}/reveal`, {}, 30_000);
}

export async function interruptThread(threadId: string, expectedTurnId?: string): Promise<void> {
  await post(`${threadPath(threadId)}/interrupt`, { expectedTurnId });
}

/** No drafts, retries, telemetry or diagnostic error payloads at this boundary. */
export async function answerThreadSecret(
  requestId: string,
  answer: { value?: string; decline?: boolean; revoke?: boolean },
): Promise<ui.ThreadSecret | undefined> {
  try {
    return decode(
      ui.ThreadSecretResponseSchema,
      await post(`/api/thread-secrets/${encodeURIComponent(requestId)}`, answer),
    ).secret;
  } catch {
    throw new Error("Could not update the secret. Paste it again to retry.");
  }
}

export async function answerInteraction(
  requestId: string,
  answer: {
    allow?: boolean;
    allowForSession?: boolean;
    desktopInputScope?: ui.DesktopInputScope;
    message?: string;
    answerJson?: string;
    answerSelection?: ComposerModelSelection;
    attachments?: Pick<ui.AnswerAttachment, "attachmentId" | "questionIndex" | "start">[];
    cancelled?: boolean;
  },
): Promise<void> {
  await post(`/api/interactions/${encodeURIComponent(requestId)}`, answer);
}

/** Stops a running background task (the `background_task` item's id); the item ends as interrupted. */
export async function stopBackgroundTask(threadId: string, itemId: string): Promise<void> {
  await post(`${threadPath(threadId)}/background-tasks/stop`, { itemId });
}

/** Cancels an active process watchdog of this thread. */
export async function cancelWatchdog(threadId: string, watchdogId: string): Promise<ui.ProcessWatchdog | undefined> {
  return decode(
    ui.CancelWatchdogResponseSchema,
    await post(`${threadPath(threadId)}/watchdogs/${encodeURIComponent(watchdogId)}/cancel`, {}),
  ).watchdog;
}

// ---------- the queue (docs/ui-api.md, "Kolejka"); a message that already started is a 409 with the reason

const queuePath = (threadId: string, turnId?: string) =>
  `${threadPath(threadId)}/queue${turnId ? `/${encodeURIComponent(turnId)}` : ""}`;

/** New order of the queued turns; returns them as the gateway stored them (new ordinals). */
export async function reorderQueue(threadId: string, turnIds: readonly string[]): Promise<ui.Turn[]> {
  return decode(ui.ReorderQueuedTurnsResponseSchema, await post(queuePath(threadId), { turnIds })).turns;
}

/** Update the revision opened in the composer. Plain text edits also work on older linked homes. */
export async function editQueued(threadId: string, turn: ui.Turn, edit: QueuedComposerEdit): Promise<ui.Turn> {
  const { text, mentions, quotes, attachmentIds, ...choices } = edit;

  const filesChanged =
    attachmentIds.length !== turn.attachments.length ||
    attachmentIds.some((id, index) => id !== turn.attachments[index]?.id);

  const saved = decode(
    ui.EditQueuedTurnResponseSchema,
    await post(queuePath(threadId, turn.id), {
      action: "edit",
      text,
      expectedRevision: turn.revision,
      mentionsComplete: true,
      quotesComplete: true,
      quotes: quotes.map((quote) => encode(ui.QuoteSchema, quote)),
      mentions: mentionsToWire(mentions),
      ...(filesChanged && { attachmentIds, attachmentsComplete: true }),
      ...choices,
    }),
  ).turn;

  if (!saved) throw new Error("Could not confirm the save. Reopen the message to check your changes.");

  return saved;
}

export async function deleteQueued(threadId: string, turnId: string): Promise<ui.Turn | undefined> {
  return decode(ui.DeleteQueuedTurnResponseSchema, await post(queuePath(threadId, turnId), { action: "delete" })).turn;
}

/** Undo of a delete: back in the queue at its place. */
export async function restoreQueued(threadId: string, turnId: string): Promise<ui.Turn | undefined> {
  return decode(ui.RestoreQueuedTurnResponseSchema, await post(queuePath(threadId, turnId), { action: "restore" }))
    .turn;
}

/** The queued message into the running turn now (it leaves the queue; back at its place if it cannot join). */
export async function steerQueued(threadId: string, turnId: string): Promise<ui.SteerQueuedTurnResponse> {
  return decode(ui.SteerQueuedTurnResponseSchema, await post(queuePath(threadId, turnId), { action: "steer" }));
}
