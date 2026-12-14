import { create } from "@bufbuild/protobuf";
import { InteractionKind, InteractionRequestSchema, type AgentToolCall } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain/json";
import type { DesktopConsentContext } from "../store/desktop-consent.ts";
import { coreRun } from "./core-broadcast.ts";
import { corePublishInteraction } from "./core-interactions.ts";
import type { GatewayCore } from "./core.ts";
import { allowFullAccessPermission } from "./live-turn-permissions.ts";

export async function expirePermission(
  core: GatewayCore,
  request: AgentToolCall,
  lease: { permissionId?: string },
): Promise<void> {
  const permissionId = lease.permissionId;

  if (!permissionId) return;
  const expired = await coreRun(core, (store) => store.expireInteraction(permissionId, request.threadId));

  if (expired) await corePublishInteraction(core, expired);
}

/** A fresh interaction binds one action to its thread, turn and previously inspected grant. */
export async function waitForAutomationApproval(
  core: GatewayCore,
  request: AgentToolCall,
  prompt: {
    toolName: string;
    input: JsonObject;
    permissionId: string;
    description?: string;
    desktop?: DesktopConsentContext;
  },
  check: () => Promise<void>,
) {
  const interaction = await coreRun(core, (store) =>
    store.recordInteraction(
      create(InteractionRequestSchema, {
        requestId: prompt.permissionId,
        threadId: request.threadId,
        turnId: request.turnId,
        itemId: request.itemId,
        kind: InteractionKind.PERMISSION,
        toolName: prompt.toolName,
        requestJson: JSON.stringify({
          description: prompt.description ?? "Allow this automation action?",
          input: prompt.input,
          ...(prompt.desktop && { desktopInputScopes: true }),
        }),
        expiresAt: request.expiresAt,
      }),
      undefined,
      prompt.desktop,
    ),
  );

  await check();
  await corePublishInteraction(core, interaction);

  if (interaction.status === "pending") {
    await allowFullAccessPermission(core, interaction, true);
    await core.bus.onInteraction(interaction);
  }

  for (;;) {
    await check();
    await allowFullAccessPermission(core, interaction, true);
    const answer = await coreRun(core, (store) => store.interactionAnswer(interaction.requestId));

    if (answer) {
      if (!answer.answer.allow || answer.answer.cancelled) throw new Error("The automation action was declined");

      return {
        answeredAt: answer.answeredAt,
        scope: answer.answer.desktopInputScope,
        automatic: answer.automatic === true,
      };
    }

    await Bun.sleep(100);
  }
}
