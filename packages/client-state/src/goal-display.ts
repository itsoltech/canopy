import { Provider, type ui } from "@canopy/contracts";
import { formatCount } from "@canopy/domain/format";
import { goalLook, goalPending } from "@canopy/domain/goals";
import { plural } from "@canopy/domain/humanize";

/** The pending command takes precedence until the harness confirms it. */
export function goalHeading(goal: ui.Goal) {
  const look = goalLook(goal.status);
  const limit = goal.status === "budget_limited" || goal.status === "usage_limited";
  const label = goalPending(goal) ?? (limit ? look.label : `Goal ${look.label.toLowerCase()}`);

  return { icon: look.icon, tone: look.tone, label };
}

/** Explain a stop before the objective. Other checks belong below it. */
export function goalNotes(goal: ui.Goal, error?: string) {
  const problem = error || goal.error;
  const reason = goal.lastReason !== problem ? goal.lastReason : "";
  const stopped = goal.status === "blocked" || goal.status === "budget_limited" || goal.status === "usage_limited";

  return { problem, reason: stopped ? reason : "", check: stopped ? "" : reason };
}

/** Codex reports continuation turns, Claude reports evaluator checks. */
export function goalStats(goal: ui.Goal, provider: Provider) {
  const { tokenBudget, tokensUsed, iterations } = goal;
  const share = tokenBudget > 0n ? Math.min(1, Number(tokensUsed) / Number(tokenBudget)) : undefined;
  const used = formatCount(tokensUsed);
  const count = share === undefined ? used : `${used} / ${formatCount(tokenBudget)}`;
  const unit = (tokenBudget || tokensUsed) === 1n ? "token" : "tokens";

  return {
    author: goal.createdBy === "provider" ? "Set by the agent" : "Set by you",
    iterations: iterations > 0 ? plural(iterations, provider === Provider.CLAUDE ? "check" : "turn") : "",
    tokens: tokensUsed > 0n || share !== undefined ? `${count} ${unit}` : "",
    share,
  };
}

/** 45 → "45s", 754 → "12m", 3900 → "1h 5m". */
export function formatElapsed(seconds: bigint | number): string {
  const total = Math.max(0, Math.round(Number(seconds)));

  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);

  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);

  return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
}
