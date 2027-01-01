export type BotApprovalPolicy = "safe" | "always" | "full_auto" | "full_access";

export const isBotApprovalPolicy = (value: string): value is BotApprovalPolicy =>
  value === "safe" || value === "always" || value === "full_auto" || value === "full_access";

/** Shared wording for the web, desktop and native bot settings. */
export const BOT_APPROVAL_OPTIONS: { value: BotApprovalPolicy; label: string; description: string }[] = [
  {
    value: "safe",
    label: "For actions that need care",
    description:
      "Sensitive actions and writes to connected accounts need approval or a rule. Your explicit request to delete one idle thread or add a specific connector can count as approval.",
  },
  {
    value: "always",
    label: "For every action",
    description: "Actions ask first unless a rule allows them. Platform reads run directly.",
  },
  {
    value: "full_auto",
    label: "Only protected actions (full auto)",
    description:
      "Other actions run automatically. Your explicit request to delete one idle thread or add a specific connector can count as approval. Questions still need your answer.",
  },
  {
    value: "full_access",
    label: "Never (full access)",
    description:
      "The bot can post or delete without asking. Questions, pending approvals and actions beyond your request may still need your answer.",
  },
];

export const BOT_PERMISSIONS_DESCRIPTION = "Choose what this bot can reach and when it asks before acting.";

export const BOT_FULL_ACCESS_CONFIRMATION =
  "This bot runs authorized actions without asking, including posts, settings changes and destructive actions. Pending cards and questions still need your answer. Project access and connected account grants still apply.";

export const BOT_THREAD_PERMISSION_DESCRIPTION =
  "New threads use separate permissions and can ask for approval in chat even if this bot has full access.";

export const BOT_THREAD_PERMISSION_OPTIONS = [
  {
    value: "user_default",
    label: "Inherit default",
    description: "Uses your default permissions from Settings → Threads.",
  },
  { value: "ask", label: "Ask first", description: "The agent asks before running tools that need approval." },
  {
    value: "read_only",
    label: "Read only",
    description: "The agent can read but cannot change files or connected accounts.",
  },
  {
    value: "accept_edits",
    label: "Accept edits",
    description: "File edits run directly. Other sensitive tools ask first.",
  },
  {
    value: "full_auto",
    label: "Sandbox",
    description: "Thread tools run without asking, within the agent’s sandbox.",
  },
  {
    value: "full_access",
    label: "Full access",
    description: "Thread tools run without asking or a sandbox, where the computer allows it.",
  },
];

/** The audience and consequences of granting a bot's private-chat tools to outside requests. */
export const BOT_TRUSTED_RUN_PERMISSIONS = {
  label: "Use private chat permissions for outside requests",
  description:
    "Any participant in an allowed messenger conversation or any other bot can request actions on your projects and connected accounts.",
  replies: "Replies can share private results with the original conversation or the requesting bot.",
};
