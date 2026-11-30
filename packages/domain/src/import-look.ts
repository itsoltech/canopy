import type { StatusLook } from "./status-look.ts";
import type { ui } from "@canopy/contracts";
import { acpAgentBrand } from "./acp-agents.ts";

/** Items that would change the same destination in the library or thread defaults. */
export function exclusiveImportChoice(item: ui.ImportLibraryCandidate): string | undefined {
  if (item.kind === "skill" || item.kind === "command") return `skill:${item.name}`;

  if (item.kind === "setting") return `setting:${item.name}`;

  return undefined;
}

/** Suggested new items start selected once per destination. */
export function suggestedImportKeys(items: readonly ui.ImportLibraryCandidate[]): string[] {
  const used = new Set<string>();

  return items.flatMap((item) => {
    if (!item.suggested || item.status !== "new") return [];
    const choice = exclusiveImportChoice(item);

    if (choice && used.has(choice)) return [];

    if (choice) used.add(choice);

    return [item.key];
  });
}

/** Words and tones of CLI imports (docs/import.md, docs/copy.md), shared by the web app and the phone app. */

const RUNS = new Map<string, StatusLook>([
  ["running", { label: "Importing", tone: "sky", active: true }],
  ["paused", { label: "Paused", tone: "amber" }],
  ["completed", { label: "Done", tone: "emerald" }],
  ["failed", { label: "Failed", tone: "rose" }],
  ["cancelled", { label: "Cancelled", tone: "neutral" }],
  ["undone", { label: "Removed", tone: "neutral" }],
]);

const ITEMS = new Map([
  ["pending", "Waiting"],
  ["importing", "Importing"],
  ["done", "Imported"],
  ["failed", "Failed"],
  ["cancelled", "Cancelled"],
  ["undone", "Removed"],
  ["kept", "Kept: changed since"],
]);

export const IMPORT_DIRECTORIES_CAPABILITY = "cli_import_directories_v1";

export const importAgentClis = ["claude", "codex", "grok", "antigravity", "pi", "oh-my-pi", "t3"] as const;

export type ImportAgentCli = (typeof importAgentClis)[number];

const CLIS = new Map([
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["grok", "Grok"],
  ["antigravity", "Antigravity"],
  ["pi", "Pi"],
  ["oh-my-pi", "Oh My Pi"],
  ["t3", "T3 Code"],
]);

/** An import run's status (`ui.ImportRun.status`). */
export function importRunLook(status: string): StatusLook {
  return RUNS.get(status) ?? { label: status, tone: "neutral" };
}

/** A thread's or setting's status within a run. */
export function importItemLabel(status: string): string {
  return ITEMS.get(status) ?? status;
}

export function agentCliName(agentCli: string): string {
  return CLIS.get(agentCli) ?? acpAgentBrand(agentCli)?.name ?? agentCli;
}

export function continueImportLabel(receipt: ui.ThreadImport | undefined): string {
  return receipt?.agentCli === "t3"
    ? `Continue in a new ${agentCliName(receipt.sourceAgent || "codex")} thread`
    : "Continue in a new thread";
}

/** Match the gateway's terminal states; failed restores remain done and can be removed again. */
export function importRunActions(run: ui.ImportRun) {
  const settingsDone = run.library.filter((item) => item.status === "done").length;
  const failed = run.failed + run.library.filter((item) => item.status === "failed").length;

  return {
    active: run.status === "running" || run.status === "paused",
    retry: run.status === "paused" || (["completed", "failed"].includes(run.status) && failed > 0),
    removable: run.status === "undone" ? settingsDone > 0 : run.done > 0 || settingsDone > 0,
    settingsDone,
    failed,
  };
}
