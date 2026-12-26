import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { bestMeasurement, maxResearchRounds, type ResearchRun } from "@canopy/domain/autoresearch";
import { researchTurnUsage } from "../store/autoresearch-usage.ts";
import { addTotals } from "../usage/totals.ts";
import type { ResearchState } from "./autoresearch-state.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

// Persist only with the request ID transition. Replaying a reply starts from the same
// pre-turn totals and cannot add this turn twice.
export async function withTurnUsage(core: GatewayCore, state: ResearchState, threadId: string): Promise<ResearchState> {
  const { actions, options } = core[coreState];
  const { run, requestId } = state;

  const { durationMs, mainReported, counters } = await actions.run(
    researchTurnUsage(options.userId, threadId, requestId),
  );

  const totals = create(ui.UsageTotalsSchema);

  for (const counter of counters) addTotals(totals, counter);

  const costUsd = (run.costUsd ?? 0) + totals.effectiveCostUsd;
  const knownCost = totals.reports > totals.unknownEffectiveCostReports && Number.isFinite(costUsd);
  const tokens = (run.tokens ?? 0) + Number(totals.inputTokens + totals.outputTokens);

  return {
    ...state,
    run: {
      ...run,
      agentMs: (run.agentMs ?? 0) + durationMs,
      tokens: Math.min(tokens, Number.MAX_SAFE_INTEGER),
      ...(knownCost && { costUsd }),
      costIncomplete: run.costIncomplete || !mainReported || !knownCost || totals.unknownEffectiveCostReports > 0n,
    },
  };
}

function hardLimit(run: ResearchRun, now: number) {
  const { maxMinutes, budgetUsd } = run.config;

  if (maxMinutes !== undefined && now - run.createdAt >= maxMinutes * 60_000) return "time";

  if (budgetUsd === undefined) return;

  if (run.costIncomplete) return "costUnknown";
  // Repeated decimal charges can sum to just below the budget. Allow one rounding
  // error per addition, up to four turns (proposal, review and their repairs) per round.
  const tolerance = budgetUsd * Number.EPSILON * 4 * (run.round + 1);

  return budgetUsd - (run.costUsd ?? 0) <= tolerance ? "budget" : undefined;
}

function researchGoal(run: ResearchRun) {
  const { config, round } = run;

  if (config.stopOnExhaustion && run.stopReason === "exhausted") return "exhausted";

  if (config.mode === "measure") {
    const best = bestMeasurement(run);
    const value = best?.metrics[config.metric];

    if (
      config.target !== undefined &&
      value !== undefined &&
      (config.direction === "min" ? value <= config.target : value >= config.target)
    )
      return "target";

    if (config.patience !== undefined && round - (best?.index ?? 0) >= config.patience) return "patience";
  }

  return round >= (config.rounds || maxResearchRounds) ? "rounds" : undefined;
}

export function applyLimits(state: ResearchState, now: number): ResearchState {
  const { run } = state;

  if (run.config.scenarioPath || state.sent || (run.status !== "running" && run.status !== "paused")) return state;
  const limit = hardLimit(run, now);

  if (limit) return { ...state, run: { ...run, status: "completed", stopReason: limit } };

  if (run.infrastructure?.pending.length) return state;
  const goal = researchGoal(run);

  if (!goal || (run.phase === "report" && run.stopReason === goal)) return state;

  return { ...state, run: { ...run, phase: "report", stopReason: goal } };
}
