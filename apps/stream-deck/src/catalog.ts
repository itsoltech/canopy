import type { icons } from "@canopy/ui/icons";
import type { DeckCommand, DeckSnapshot } from "@canopy/ui/stream-deck";

export const uuid = "tech.itsol.canopy";
export const name = "Canopy";
export const author = "IT SOL Sp. z o.o.";

type Key =
  | Exclude<DeckCommand, "snapshot" | "metrics" | "limits" | "usage">
  | keyof DeckSnapshot["limits"]
  | "tokens"
  | "cost";

interface KeyInfo {
  label: string;
  choice: string;
  icon: keyof typeof icons | "tree";
  color: string;
  command: DeckCommand;
}

const mint = "#83ebba";
const blue = "#83caff";
const gold = "#ffca6c";
export const red = "#ff8e86";

export const keys = {
  show: { label: "Canopy", choice: "Show Canopy", icon: "tree", color: mint, command: "show" },
  new: { label: "New thread", choice: "New thread", icon: "pencil-square", color: mint, command: "new" },
  commands: { label: "Commands", choice: "Commands", icon: "command-line", color: blue, command: "commands" },
  decisions: { label: "Decisions", choice: "Decisions", icon: "queue-list", color: gold, command: "decisions" },
  activity: { label: "Activity", choice: "Activity", icon: "calendar-days", color: mint, command: "activity" },
  automations: { label: "Automations", choice: "Automations", icon: "bolt", color: gold, command: "automations" },
  working: { label: "Working", choice: "Working", icon: "cpu-chip", color: blue, command: "working" },
  approval: { label: "Approvals", choice: "Approvals", icon: "shield-check", color: gold, command: "approval" },
  answer: { label: "Questions", choice: "Questions", icon: "chat-bubble-left-right", color: gold, command: "answer" },
  completed: { label: "Unread", choice: "Unread results", icon: "check-circle", color: mint, command: "completed" },
  failed: { label: "Failed", choice: "Failures", icon: "exclamation-triangle", color: red, command: "failed" },
  workers: { label: "Online", choice: "Workers online", icon: "server", color: mint, command: "workers" },
  claude: { label: "Claude", choice: "Claude", icon: "signal", color: mint, command: "limits" },
  codex: { label: "Codex", choice: "Codex", icon: "signal", color: mint, command: "limits" },
  grok: { label: "Grok", choice: "Grok", icon: "signal", color: mint, command: "limits" },
  antigravity: { label: "Antigravity", choice: "Antigravity", icon: "signal", color: mint, command: "limits" },
  tokens: { label: "Tokens", choice: "Tokens", icon: "square-2-stack", color: blue, command: "usage" },
  cost: { label: "Cost", choice: "Cost in USD", icon: "table-cells", color: mint, command: "usage" },
} as const satisfies Record<Key, KeyInfo>;

interface Group {
  id: string;
  name: string;
  tooltip: string;
  choices: readonly [Key, ...Key[]];
}

export const groups: readonly Group[] = [
  {
    id: "open",
    name: "Open Canopy",
    tooltip: "Bring Canopy forward or open a view.",
    choices: ["show", "new", "commands", "decisions", "activity", "automations"],
  },
  {
    id: "work",
    name: "Track work",
    tooltip: "Count threads and bots in this state. Press to open the next one.",
    choices: ["working", "approval", "answer", "completed", "failed"],
  },
  {
    id: "workers",
    name: "Check workers",
    tooltip: "See how many workers are online. Press to open worker settings.",
    choices: ["workers"],
  },
  {
    id: "limit",
    name: "Check provider limit",
    tooltip: "See the percentage left on the Canopy sidebar indicator. Press to open provider limits.",
    choices: ["codex", "claude", "grok", "antigravity"],
  },
  {
    id: "usage",
    name: "Check today’s usage",
    tooltip: "Track tokens or cost since midnight UTC. Press to open the usage report.",
    choices: ["tokens", "cost"],
  },
];

export type DeckKey = keyof typeof keys;

export function choice(action: string, setting: string | undefined) {
  const group = groups.find(({ id }) => action === `${uuid}.${id}`);

  return group?.choices.find((key) => key === setting) ?? group?.choices[0];
}
