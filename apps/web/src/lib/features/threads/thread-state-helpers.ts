import { TurnEndSource, TurnOutcome, type TurnFinished } from "@canopy/contracts";
import { classifyFailure, safeFailureDetail } from "@canopy/domain";

export const OUTCOME_STATUS = new Map([
  [TurnOutcome.COMPLETED, "completed"],
  [TurnOutcome.INTERRUPTED, "interrupted"],
  [TurnOutcome.FAILED, "failed"],
]);

const END_SOURCE = new Map([
  [TurnEndSource.USER, "user"],
  [TurnEndSource.SYSTEM, "system"],
  [TurnEndSource.PLATFORM, "platform"],
  [TurnEndSource.HARNESS, "harness"],
]);

/** Why a finished turn ended, until the gateway's turn update brings the stored values. */
export function endFields(status: string | undefined, finished: TurnFinished) {
  const source = END_SOURCE.get(finished.source) ?? "";

  switch (status) {
    case "failed":
      return {
        error: safeFailureDetail(finished.reason),
        errorSource: source || "harness",
        errorCode: finished.errorCode,
        errorClass: classifyFailure(finished.reason, finished.errorCode),
      };
    case "interrupted":
      return { interruptReason: finished.reason, interruptSource: source || "user" };
    default:
      return {};
  }
}
