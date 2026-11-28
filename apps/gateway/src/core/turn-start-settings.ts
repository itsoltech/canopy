import { SPAWN_PERMISSION_MODES } from "@canopy/domain";
import type { ProfileModels, ThreadSpec } from "@canopy/contracts";
import { busPermissionMode } from "../store/agent-bus-types.ts";
import {
  turnEffort,
  inheritedServiceTier,
  serviceTierProblem,
  permissionModeName,
  type ThreadRow,
  type TurnRow,
} from "../store/index.ts";
import { ANTIGRAVITY_PERMISSION_GUIDANCE, supportsThreadPermission } from "@canopy/domain/harnesses";
import { permissionModeOf } from "../store/ui-mappers.ts";
import { findModel, modelProblem } from "../store/models.ts";
import { providerHistoryBudget } from "../store/provider-history.ts";
import { claimProviderContext } from "../store/provider-context-delivery.ts";
import {
  sandboxGoalText,
  SANDBOX_GOAL_UNAVAILABLE,
  SANDBOX_MODE_REQUIRED,
  SANDBOX_SHELL_UNAVAILABLE,
} from "./thread-sandbox.ts";

function sandboxTurnProblem(threadMode: string, turnMode: string, turn: TurnRow) {
  if (threadMode !== "FULL_AUTO" || turnMode !== "FULL_AUTO") return SANDBOX_MODE_REQUIRED;

  if (turn.input.shellCommand !== undefined) return SANDBOX_SHELL_UNAVAILABLE;

  if (turn.trigger === "goal" || sandboxGoalText(turn.input.text ?? "")) return SANDBOX_GOAL_UNAVAILABLE;

  return undefined;
}

export function queuedTurnSettings(current: ThreadRow, spec: ThreadSpec, turn: TurnRow, models?: ProfileModels) {
  const recovery = turn.trigger === "recovery";
  const model = turn.model || spec.model;

  const effort = recovery
    ? (turn.effort ?? "")
    : turnEffort(models, model, turn.effort || current.settings.effort || "");

  const serviceTier =
    recovery || turn.thread_permission_mode
      ? (turn.service_tier ?? "")
      : turn.service_tier ||
        inheritedServiceTier(models, model, current.settings.model ?? "", current.settings.serviceTier ?? "");

  const threadPermissionMode = permissionModeName(spec.permissionMode) || "ASK";
  const requestedMode = turn.permission_mode || threadPermissionMode;
  const ceiling = turn.input.permissionCeiling;

  const permissionMode =
    ceiling &&
    SPAWN_PERMISSION_MODES.indexOf(ceiling) < SPAWN_PERMISSION_MODES.indexOf(busPermissionMode(requestedMode))
      ? ceiling.toUpperCase()
      : requestedMode;

  const sandboxProblem = spec.sandboxProfile
    ? sandboxTurnProblem(threadPermissionMode, permissionMode, turn)
    : undefined;

  const selectedProblem =
    turn.input.providerSelection || turn.provider_switch
      ? (modelProblem(models, spec.provider, spec.providerProfileId, model, effort) ??
        (supportsThreadPermission(spec.provider, permissionModeOf(permissionMode))
          ? undefined
          : ANTIGRAVITY_PERMISSION_GUIDANCE))
      : undefined;

  const problem = sandboxProblem ?? selectedProblem ?? serviceTierProblem(models, model, serviceTier);

  const code = sandboxProblem
    ? "SANDBOX_PROFILE_UNAVAILABLE"
    : selectedProblem
      ? "PROVIDER_SELECTION_UNAVAILABLE"
      : "SERVICE_TIER_UNAVAILABLE";

  return { model, effort, serviceTier, threadPermissionMode, permissionMode, problem, code };
}

export function turnStartContext(turn: TurnRow, models: ProfileModels | undefined, model: string) {
  const budget = providerHistoryBudget(
    (models && findModel(models, model)?.contextWindowTokens) || undefined,
    turn.input.text ?? "",
  );

  return claimProviderContext(turn.thread_id, turn.id, budget);
}
