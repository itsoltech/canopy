import { type ui } from "@canopy/contracts";
import type { GatewayCore } from "./core.ts";
import { coreCheckModel, coreProfileModels } from "./core-models.ts";
import { inheritedServiceTier } from "../store/models.ts";
import type { ThreadRow } from "../store/rows.ts";

import { permissionGuidance, supportsThreadPermission } from "@canopy/domain/harnesses";
import { providerOf } from "../store/instance-config.ts";
import { checkedPermissionMode, InvalidError } from "./core-context.ts";
import { coreCheckFullAccess } from "./full-access.ts";

type MessageChoices = Pick<ui.SendMessageRequest, "model" | "effort" | "serviceTier" | "permissionMode">;

export async function checkMessageChoices(core: GatewayCore, thread: ThreadRow, request: MessageChoices) {
  // The thread's default effort falls back when the turn starts (turnEffort).
  await coreCheckModel(
    core,
    { thread },
    request.model || thread.settings.model || "",
    request.effort,
    await messageServiceTier(core, thread, request),
  );
  const provider = providerOf(thread.provider);

  if (!supportsThreadPermission(provider, request.permissionMode)) throw new InvalidError(permissionGuidance(provider));

  const permissionMode = checkedPermissionMode(request.permissionMode);
  coreCheckFullAccess(core, thread.worker_id, request.permissionMode);

  return permissionMode;
}

/** An omitted override follows the thread while allowing a model without accelerated execution. */
async function messageServiceTier(core: GatewayCore, thread: ThreadRow, request: MessageChoices) {
  if (request.serviceTier) return request.serviceTier;
  const { models } = await coreProfileModels(core, { thread });

  return inheritedServiceTier(
    models,
    request.model || thread.settings.model || "",
    thread.settings.model ?? "",
    thread.settings.serviceTier ?? "",
  );
}
