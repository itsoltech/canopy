import { create } from "@bufbuild/protobuf";
import { bots, type ui } from "@canopy/contracts";
import { computerName } from "./computer-presence.ts";
import { nodeRef, splitId } from "./computers.ts";

type ProjectOption = { value: string; label: string; description: string };

export function botProjectOptions(
  projects: readonly ui.Project[],
  computers: readonly ui.LinkedComputer[],
  botNodeId: string,
): ProjectOption[] {
  const home = nodeRef(botNodeId);
  const names = new Map(computers.map((computer) => [nodeRef(computer.nodeId), computerName(computer)]));
  const options = new Map<string, ProjectOption>();

  function add(value: string, label: string, node: string) {
    options.set(value, {
      value,
      label,
      description: node ? (names.get(node) ?? computerName(undefined)) : "This computer",
    });
  }

  for (const project of projects) {
    if (project.archivedAt) continue;
    const { id, node } = splitId(project.id);

    if (!home) add(project.id, project.name, node ?? nodeRef(project.nodeId));
    else if (node === home) add(id, project.name, home);
    else {
      // The overview merges shared projects into the viewing computer's project. Recover the linked home's ID.
      for (const workspace of project.workspaces)
        if (splitId(workspace.id).node === home && workspace.homeProjectId)
          add(splitId(workspace.homeProjectId).id, project.name, home);
    }
  }

  return [...options.values()].sort(
    (a, b) => a.label.localeCompare(b.label) || a.description.localeCompare(b.description),
  );
}

export function sameBotProjectScope(a: bots.BotProjectScope, b: bots.BotProjectScope | undefined): boolean {
  if (!b || a.allProjects !== b.allProjects) return false;

  if (a.allProjects) return true;
  const ids = new Set(b.projectIds);

  return a.projectIds.length === ids.size && a.projectIds.every((id) => ids.has(id));
}

export function botProjectScopePatch(
  draft: bots.BotProjectScope | undefined,
  initial: bots.BotProjectScope | undefined,
): bots.BotProjectScope | undefined {
  if (draft?.allProjects === undefined || initial?.allProjects === undefined || sameBotProjectScope(draft, initial))
    return undefined;

  return create(bots.BotProjectScopeSchema, {
    allProjects: draft.allProjects,
    projectIds: draft.allProjects ? [] : draft.projectIds,
  });
}
