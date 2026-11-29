import type { bots } from "@canopy/contracts";
import { BOT_APPROVAL_OPTIONS } from "@canopy/domain/bot-chat";

/** Describe gateway policy with the same labels the owner sees in bot settings. */
export function botApprovalContext(config: bots.BotConfiguration): string {
  const approval =
    BOT_APPROVAL_OPTIONS.find((option) => option.value === config.approvalPolicy) ?? BOT_APPROVAL_OPTIONS[0]!;

  return [
    `Canopy Permissions → Ask for approval: ${approval.label}. ${approval.description}`,
    "Canopy's gateway enforces these approvals and Allowed actions. Threads started by this bot controls coding thread permissions separately.",
    "When the owner has supplied the decision and scope for an action, use the relevant tool and let Canopy enforce its approval policy. If a required detail is still ambiguous, ask for the specific missing detail.",
    "Use the outcome of a delegated step to continue the owner's task. If a call fails, check which action failed and verify its state with read-only tools when needed. Report a user rejection only when the tool or approval records one. Honor the decision and continue authorized steps that do not depend on the blocked action.",
    "If a native approval policy blocks a Canopy tool, report a worker configuration problem. Native harness approval settings are internal.",
  ].join("\n");
}
