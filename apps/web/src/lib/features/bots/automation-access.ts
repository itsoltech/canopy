import type { ApprovalView } from "@canopy/domain/bot-chat";

const access = {
  browser: {
    title: "Agent Browser access",
    question: "Allow Agent Browser access?",
    confirmation: "Always allow Agent Browser access?",
    warning: "The bot can open sites, read pages and submit forms in its own browser session.",
  },
  device: {
    title: "Device access",
    question: "Allow access to this device?",
    confirmation: "Always allow access to this device?",
    warning: "The bot can see the screen and control apps on this device, including apps you’re signed in to.",
  },
  desktop: {
    title: "Desktop access",
    question: "Allow desktop access?",
    confirmation: "Always allow desktop access?",
    warning: "Desktop access lets the bot see other windows and use accounts you’re signed in to.",
  },
};

// approvalView keeps the gateway’s rule objects. Never infer the tool or its scope from the task text.
export function automationAccess(rule: ApprovalView["allowedByRule"]) {
  if (!rule || !("kind" in rule)) return;
  const { kind } = rule;

  if (kind === "browser" || kind === "device" || kind === "desktop") return { rule, ...access[kind] };
}

export type AutomationAccess = NonNullable<ReturnType<typeof automationAccess>>;
