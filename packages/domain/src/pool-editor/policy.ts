import type { ui } from "@canopy/contracts";

export function policyErrors(draft: ui.WorkerPoolPolicy) {
  function range(value: number, min: number, max: number) {
    if (Number.isInteger(value) && value >= min && value <= max) return undefined;

    return `Enter a whole number from ${min.toLocaleString()} to ${max.toLocaleString()}.`;
  }

  const maxError = range(draft.maxRunning, 1, 100);
  const readyError = range(draft.minReady, 0, maxError ? 100 : draft.maxRunning);
  const idleError = range(draft.idleMinutes, 1, 1440);
  const retentionError = range(draft.retentionDays, 1, 14);

  const budgetError =
    Number.isFinite(draft.monthlyUsd) && draft.monthlyUsd >= 0 ? undefined : "Enter 0 or a positive amount.";

  return { maxError, readyError, idleError, retentionError, budgetError };
}
