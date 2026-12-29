import { SPAWN_PERMISSION_MODES } from "@canopy/domain";
import { PermissionMode, type ProfileModels, type ThreadSpec } from "@canopy/contracts";
import { busPermissionMode } from "../store/agent-bus-types.ts";
import {
  turnEffort,
  inheritedServiceTier,
  serviceTierProblem,
  permissionModeName,
  type ThreadRow,
  type TurnRow,
} from "../store/index.ts";
import { permissionGuidance, supportsThreadPermission } from "@canopy/domain/harnesses";
import { permissionModeOf } from "../store/ui-mappers.ts";
import { findModel, modelProblem } from "../store/models.ts";
import { providerHistoryBudget } from "../store/provider-history.ts";
import { workerPrompt } from "../store/playful-prompt.ts";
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

function queuedModelSettings(current: ThreadRow, spec: ThreadSpec, turn: TurnRow, models?: ProfileModels) {
  if (turn.trigger === "agent_bus" && turn.input.answerModels) {
    const profile = current.provider_profile_id || "native";

    for (const choice of turn.input.answerModels) {
      if (choice.provider !== current.provider || choice.profile !== profile) continue;

      if (modelProblem(models, spec.provider, profile, choice.model, choice.effort)) continue;

      if (serviceTierProblem(models, choice.model, choice.tier)) continue;

      return { model: choice.model, effort: choice.effort, serviceTier: choice.tier };
    }
  }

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

  return { model, effort, serviceTier };
}

export function queuedTurnSettings(current: ThreadRow, spec: ThreadSpec, turn: TurnRow, models?: ProfileModels) {
  const { model, effort, serviceTier } = queuedModelSettings(current, spec, turn, models);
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
          : permissionGuidance(spec.provider)))
      : undefined;

  const reviewMissing = turn.trigger === "advisor_review" && !turn.input.advisorReview;

  const reviewBlocked =
    turn.input.advisorReportOnly &&
    (Boolean(spec.sandboxProfile) || !supportsThreadPermission(spec.provider, PermissionMode.READ_ONLY));

  const problem = reviewMissing
    ? "Canopy could not recover the advisor’s findings. Ask the agent to review the earlier task again."
    : reviewBlocked
      ? "This agent cannot run a read-only follow-up. The advisor’s findings appear in the conversation."
      : (sandboxProblem ?? selectedProblem ?? serviceTierProblem(models, model, serviceTier));

  const code = reviewMissing
    ? "ADVISOR_REVIEW_UNAVAILABLE"
    : reviewBlocked
      ? "ADVISOR_READ_ONLY_UNAVAILABLE"
      : sandboxProblem
        ? "SANDBOX_PROFILE_UNAVAILABLE"
        : selectedProblem
          ? "PROVIDER_SELECTION_UNAVAILABLE"
          : "SERVICE_TIER_UNAVAILABLE";

  return { model, effort, serviceTier, threadPermissionMode, permissionMode, problem, code };
}

export function turnStartContext(turn: TurnRow, models: ProfileModels | undefined, model: string) {
  const budget = providerHistoryBudget(
    (models && findModel(models, model)?.contextWindowTokens) || undefined,
    workerPrompt(turn.input),
  );

  return claimProviderContext(turn.thread_id, turn.id, budget);
}
