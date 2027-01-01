import { AgentTool, PermissionMode, type ui } from "@canopy/contracts";
import { findTask } from "@canopy/client-state/discovery/catalog";
import { exampleInput, missingMaterial } from "@canopy/client-state/discovery/example-input";
import { matchesTaskConnector, taskToolReady } from "@canopy/client-state/discovery/task-access";
import { useAccessScope, useProjectAccounts } from "../composer/access-accounts";
import type { MobileComposerState } from "../drafts/store";

export function materialHint(draft: MobileComposerState) {
  const { text, mentions, quotes } = draft.value.current;

  if (mentions.length || quotes?.length || draft.files.current.length) return;

  return missingMaterial(text);
}

/** Check the selected computer again after changing the example’s project or computer. Edited instructions are ordinary drafts. */
export function useExampleRequirements(
  taskId: string | undefined,
  worker: ui.Worker | undefined,
  workspace: ui.Workspace | undefined,
  draft: MobileComposerState,
  permission: PermissionMode,
) {
  const example = taskId ? findTask(taskId) : undefined;
  const instruction = example && exampleInput(example)?.instruction;
  const { text } = draft.value.current;

  const task =
    example && (text.startsWith(example.message) || (instruction && text.startsWith(instruction)))
      ? example
      : undefined;

  const scope = useAccessScope(worker, workspace);
  const connector = task && !task.destination ? task.connector : undefined;
  const access = useProjectAccounts(scope, Boolean(connector));

  if (!task || task.destination || !worker) return;

  if (task.project && scope.project?.kind !== "project") return "Choose a project for this example.";

  if (task.tool === "browser" && !taskToolReady(worker, AgentTool.BROWSER))
    return "Choose a computer with Agent Browser.";

  if (task.tool === "desktop" && !taskToolReady(worker, AgentTool.DESKTOP))
    return "Choose a computer with Agent Desktop.";

  if (task.tool && permission === PermissionMode.READ_ONLY)
    return "Read only blocks automation. Choose Ask first to use this tool.";

  if (!connector) return;

  if (scope.linked) return "Choose a computer connected to this gateway to check account access.";

  if (!access.online) return "Reconnect to check account access.";

  if (access.error || access.legacy) return "Open Review access to check your account connection.";

  if (!scope.project) return "Choose an active project to check account access.";

  if (!access.accounts) return "Checking account access…";

  if (!access.accounts.some((account) => matchesTaskConnector(connector, account.connectorType))) {
    return connector === "slack"
      ? "The agent can’t use Slack here. Choose another project or review tool accounts."
      : "The agent can’t use email here. Choose another project or review tool accounts.";
  }
}
