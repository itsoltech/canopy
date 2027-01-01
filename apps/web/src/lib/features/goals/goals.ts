import { supportsNativeGoals } from "@canopy/domain/harnesses";
import { Provider, type ui } from "@canopy/contracts";

/**
 * Goals belong to the harness (Codex goals, Claude Code `/goal`); the platform mirrors their state and
 * lets you set, pause, resume and clear them (docs/goals.md). Labels and rules for the UI.
 */
export type GoalAction = "set" | "pause" | "resume" | "clear";

/** The gateway's limit on an objective. */
export const OBJECTIVE_LIMIT = 4000;

export { goalActions, goalLook, isFinishedGoal, showsGoal } from "@canopy/domain/goals";

export type { GoalActions, GoalLook } from "@canopy/domain/goals";

/** Goals are the harness's: a gateway thread (a chat agent in the gateway) has none. */
export const takesGoals = (thread: ui.Thread): boolean =>
  thread.runtime !== "gateway" && supportsNativeGoals(thread.provider);

/** Only Codex takes a token budget (Claude Code's `/goal` has none; the gateway rejects it). */
export const takesTokenBudget = (provider: Provider): boolean => provider === Provider.CODEX;

/** Budgets offered as one tap when setting a goal; "custom" takes any whole number. */
export const BUDGET_PRESETS = [1_000_000, 5_000_000, 20_000_000] as const;

/** The budget picker's choice: "none", a preset's token count, or "custom" (then the typed number). */
export interface BudgetChoice {
  readonly choice: string;
  readonly custom: number | null;
}

/** Tokens for a budget choice (0 for no limit), undefined when the custom number is not a whole one. */
export function budgetTokens({ choice, custom }: BudgetChoice): number | undefined {
  if (choice === "none") return 0;
  const value = choice === "custom" ? (custom ?? 0) : Number(choice);

  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/** Conditions the goal popover offers to add: the checks an agent can run itself. */
export const GOAL_CONDITIONS = ["tests pass", "the build passes", "lint is clean", "types check"];

const mentions = (objective: string, condition: string): boolean =>
  objective.toLowerCase().includes(condition.toLowerCase());

/** The conditions not in the objective yet. */
export const missingConditions = (objective: string): string[] =>
  GOAL_CONDITIONS.filter((condition) => !mentions(objective, condition));

/** Adds a condition to the objective: "x" → "x and y", trailing punctuation dropped. */
export function addCondition(objective: string, condition: string): string {
  const text = objective.trim().replace(/[.,;]+$/, "");

  if (!text) return condition;

  return mentions(text, condition) ? text : `${text} and ${condition}`;
}
