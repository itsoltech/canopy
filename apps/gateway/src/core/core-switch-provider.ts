import { checkAcpSwitchInstance } from "../store/provider-switch-admission.ts";
import { createHash } from "node:crypto";
import { create, toBinary } from "@bufbuild/protobuf";
import { MentionKind, ui } from "@canopy/contracts";
import { permissionGuidance, harnessOf, supportsThreadPermission } from "@canopy/domain/harnesses";
import { permissionModeOf } from "../store/index.ts";
import {
  limitContinuation,
  queuedProviderSwitch,
  sameSource,
  switchTarget,
  type ProviderSwitchIntent,
} from "../store/provider-switch-intent.ts";
import { coreAttachments } from "./core-attachments.ts";
import { coreBroadcastThread, coreRun } from "./core-broadcast.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreEnqueueTurn } from "./core-enqueue-turn.ts";
import { harnessUpdateRequired } from "../worker-link/harness-commands.ts";
import { coreInstance } from "./core-providers.ts";
import { prepareMessage } from "./core-send-message.ts";
import type { GatewayCore } from "./core.ts";
import { messageReceipt, type MessageResponse } from "./message-receipt.ts";
import { checkReplySuggestion } from "./reply-suggestions.ts";
import { coreCheckFullAccess } from "./full-access.ts";
import { THREAD_PROVIDER_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import {
  assertProjectAgentToolPolicy,
  hasProjectRoleMention,
  requireProjectAgentRoles,
} from "./thread-project-agent-roles.ts";
import { threadAgentToolPolicy } from "../store/thread-agent-role.ts";

async function checkSwitchWorker(
  core: GatewayCore,
  workerId: string | null,
  request: ui.SwitchThreadProviderRequest,
  profileId: string,
) {
  const connection = core.link.connections.get(workerId ?? "");

  if (!connection?.isOpen || !connection.hello.capabilities.includes(THREAD_PROVIDER_SWITCH_CAPABILITY))
    throw new InvalidError("Connect and update this thread's worker to switch agents.");

  const update =
    harnessUpdateRequired(request.provider, connection.hello.capabilities) ??
    harnessUpdateRequired(request.expectedProvider, connection.hello.capabilities);

  if (update) throw new InvalidError(update);

  if (harnessOf(request.provider) === "acp")
    await core[coreState].actions.run(checkAcpSwitchInstance(core[coreState].options.userId, workerId, profileId));
  const instance = await coreInstance(core, request.provider, profileId);
  const placement = instance.workers.find((worker) => worker.workerId === workerId);

  if (!placement?.enabled || !placement.available || !placement.synced)
    throw new InvalidError(placement?.detail || "This provider instance is unavailable on this worker.");

  if (!connection.sandboxConfigReport?.providers.some((p) => p.provider === request.provider && p.available))
    throw new InvalidError("This harness is unavailable on this worker.");
}

export async function switchThreadProvider(
  core: GatewayCore,
  request: ui.SwitchThreadProviderRequest,
  ownerInput: boolean,
) {
  const message = request.message;
  const provider = harnessOf(request.provider);
  const sourceProvider = harnessOf(request.expectedProvider);

  if (
    !message?.threadId ||
    !message.clientRequestId ||
    !provider ||
    !sourceProvider ||
    !request.expectedProviderThreadId
  )
    throw new InvalidError("Choose an available agent and refresh the thread before sending.");

  const normalized = create(ui.SwitchThreadProviderRequestSchema, {
    ...request,
    providerProfileId: request.providerProfileId || "native",
    expectedProviderProfileId: request.expectedProviderProfileId || "native",
    message: {
      ...message,
      mentions: message.mentions.map((mention) => ({ ...mention })),
      delivery: ui.MessageDelivery.QUEUE,
    },
  });

  // Forwarding a file to its home can allocate a fresh attachment ID on replay.
  // Compare the owned file content, filename and position of its badges in the request.
  const canonical = normalized.message!;
  const fileIndices = new Map(canonical.attachmentIds.map((id, index) => [id, String(index)]));

  for (const mention of canonical.mentions) {
    if (mention.kind === MentionKind.ATTACHMENT) mention.name = fileIndices.get(mention.name) ?? mention.name;
  }

  canonical.attachmentIds = await Promise.all(
    canonical.attachmentIds.map(async (id) => {
      const file = await coreAttachments(core, (s) => s.owned(core[coreState].options.userId, id));

      return JSON.stringify([file.sha256, file.name, file.mime_type, file.kind]);
    }),
  );

  const requestDigest = createHash("sha256")
    .update(toBinary(ui.SwitchThreadProviderRequestSchema, normalized))
    .digest("hex");

  const intent: ProviderSwitchIntent = {
    requestDigest,
    provider,
    profileId: request.providerProfileId || "native",
    sourceProvider,
    sourceProfileId: request.expectedProviderProfileId || "native",
    sourceSessionId: request.expectedProviderThreadId,
    sourceBindingId: request.expectedProviderBindingId,
    continueTurnId: request.continueTurnId,
  };

  return messageReceipt(core, message, {
    requestDigest,
    prepare: async (): Promise<{ replay?: MessageResponse }> => ({}),
    admit: async () => {
      const { actions, options } = core[coreState];
      const thread = await coreRun(core, (s) => s.thread(message.threadId));

      if (thread.owner_user_id !== options.userId) throw new InvalidError("Thread not found.");

      if (thread.settings.browserOnly) throw new InvalidError("Browser-only sessions cannot switch providers.");

      if (!sameSource(thread, intent)) throw new InvalidError("The thread's agent changed. Refresh it and try again.");

      if (provider === sourceProvider && intent.profileId === intent.sourceProfileId)
        throw new InvalidError("Choose a different provider instance.");

      if (await actions.run(queuedProviderSwitch(thread.id)))
        throw new InvalidError("A provider change is already queued for this thread.");
      await checkSwitchWorker(core, thread.worker_id, request, intent.profileId);
      assertProjectAgentToolPolicy(core, thread.worker_id, request.provider, threadAgentToolPolicy(thread));

      const target = switchTarget(thread, intent, message.model, message.effort, message.serviceTier ?? "");
      const mode = permissionModeOf(thread.settings.permissionMode || "ASK");

      if (!supportsThreadPermission(request.provider, mode))
        throw new InvalidError(permissionGuidance(request.provider));
      coreCheckFullAccess(core, thread.worker_id, mode);
      const resumed = intent.continueTurnId && (await actions.run(limitContinuation(thread.id, intent.continueTurnId)));

      if (
        resumed &&
        (message.text.trim() || message.attachmentIds.length || message.mentions.length || message.quotes.length)
      )
        throw new InvalidError(
          "Continue with the interrupted task first, then send additional instructions separately.",
        );

      const input = resumed
        ? create(ui.SendMessageRequestSchema, { ...message, text: "Continue the interrupted task." })
        : message;

      const prepared = await prepareMessage(core, input, undefined, target, requestDigest);

      if (prepared.replay) return prepared.replay;

      if (prepared.goal !== undefined) throw new InvalidError("Send the provider change before setting a goal.");
      await checkReplySuggestion(core, message);

      if (hasProjectRoleMention(message.mentions)) await requireProjectAgentRoles(core, thread.project_id);
      const text = resumed ? resumed.text || input.text : message.text;
      const composed = resumed || prepared.input;

      const turn = await coreEnqueueTurn(core, {
        threadId: thread.id,
        text,
        userId: options.userId,
        clientRequestId: message.clientRequestId,
        model: message.model,
        effort: message.effort,
        serviceTier: message.serviceTier ?? "",
        permissionMode: prepared.permissionMode,
        providerSwitch: intent,
        input:
          resumed ||
          !ownerInput ||
          message.replySuggestionItemId ||
          !text.trim() ||
          composed?.shellCommand !== undefined
            ? (composed ?? { text })
            : { ...composed, text: composed?.text ?? text, message: text, humanAuthored: true },
      });

      await coreBroadcastThread(core, thread.id);

      return { turn };
    },
  });
}
