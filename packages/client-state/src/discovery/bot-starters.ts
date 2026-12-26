import { nameError } from "../bot-draft.ts";

/** Only the editable instructions and appearance become bot settings. Accounts are suggestions. */
export function botStarterCatalog(defaultAppearance: { shape: string; color: string }) {
  const botStarters = [
    {
      slug: "personal",
      label: "Personal assistant",
      shape: "clover",
      color: "#65a30d",
      instructions:
        "Help me plan my day around deadlines and appointments. Flag conflicts and suggest what can wait. Ask before changing my calendar or contacting anyone.",
      accounts: "Google Workspace or Microsoft 365",
      examples: ["Turn my notes into a plan for today.", "Help me plan a week of 30-minute lunches."],
    },
    {
      slug: "email",
      label: "Email assistant",
      shape: "cloud",
      color: "#3b82f6",
      instructions:
        "Summarize emails and flag deadlines. Draft replies in my tone here in the chat. Ask for missing details. Never send email without my approval.",
      accounts: "Google Workspace or Microsoft 365",
      examples: ["Draft a reply asking for a new delivery date.", "Find the questions I need to answer in this email."],
    },
    {
      slug: "project",
      label: "Project coordinator",
      shape: "square",
      color: "#14b8a6",
      instructions:
        "Turn project updates into next steps. Include owners and due dates when you know them. Flag blockers. Ask before updating issues or posting a message.",
      accounts: "Linear, Atlassian or Slack User",
      examples: ["Turn meeting notes into a list of next steps.", "Draft a launch checklist for a website redesign."],
    },
    {
      slug: "code",
      label: "Code reviewer",
      shape: "hexagon",
      color: "#8b5cf6",
      instructions:
        "Review code changes for bugs and missing tests. Start with the highest risk. Show how to reproduce each issue and cite the relevant lines. Keep feedback here unless I ask you to post it.",
      accounts: "GitHub",
      examples: ["Review this diff for missing tests.", "Find edge cases for converting a local date to UTC."],
    },
    {
      slug: "research",
      label: "Research assistant",
      shape: "diamond",
      color: "#ec4899",
      instructions:
        "Compare the sources I share. Cite evidence for each finding and explain where the sources disagree. Flag claims you cannot verify. Ask before sharing results outside this chat.",
      accounts: "Notion or Atlassian",
      examples: ["Compare the claims in two articles.", "Compare renting and buying a printer for a small office."],
    },
    {
      slug: "custom",
      label: "Custom assistant",
      ...defaultAppearance,
      instructions: "",
      accounts: "Slack User or Notion",
      examples: ["Help me write instructions for your role.", "Ask me how I want you to format your replies."],
    },
  ] as const;

  function botStarter(slug: string | null) {
    return botStarters.find((starter) => starter.slug === slug);
  }

  return { botStarters, botStarter };
}

export type BotStarter = ReturnType<typeof botStarterCatalog>["botStarters"][number];

export function starterName(starter: BotStarter, existingNames: readonly string[]): string {
  if (starter.slug === "custom") return "";
  let name: string = starter.label;
  let suffix = 2;

  while (nameError(name, existingNames)) name = `${starter.label} ${suffix++}`;

  return name;
}
