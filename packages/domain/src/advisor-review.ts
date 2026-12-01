import { AdvisorSeverity, AdvisorTrigger, type AdvisorConfig } from "@canopy/contracts";

export function advisorReviewEnabled(advisor: AdvisorConfig | undefined, trigger: AdvisorTrigger): boolean {
  if (!advisor?.model) return false;

  if (trigger === AdvisorTrigger.FINAL_REVIEW) return advisor.reviewFinalAnswer;

  return advisor.automaticReview && (trigger === AdvisorTrigger.PLAN_REVIEW || trigger === AdvisorTrigger.DIFF_REVIEW);
}

/** Older workers returned unclassified, free-form findings for automatic plan and diff reviews. */
export function actionableAdvisorReview(trigger: AdvisorTrigger, severity: AdvisorSeverity): boolean {
  if (severity === AdvisorSeverity.UNSPECIFIED)
    return trigger === AdvisorTrigger.PLAN_REVIEW || trigger === AdvisorTrigger.DIFF_REVIEW;

  return severity === AdvisorSeverity.CONCERN || severity === AdvisorSeverity.BLOCKER;
}

export const finalAdvisorReview = (trigger: AdvisorTrigger) =>
  trigger === AdvisorTrigger.DIFF_REVIEW || trigger === AdvisorTrigger.FINAL_REVIEW;
