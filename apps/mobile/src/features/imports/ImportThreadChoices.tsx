import { View } from "react-native";
import type { ui } from "@canopy/contracts";
import { agentCliName } from "@canopy/domain/import-look";
import { useOverview } from "../../state/overview";
import { Button, Notice } from "../../ui/components";
import { Checkbox } from "../../ui/Checkbox";
import { SettingChoice } from "../settings/SettingsGroup";
import type { useImportDraft } from "./useImportDraft";

function suggestedTarget(group: ui.ImportDirectoryGroup) {
  if (group.suggestion?.kind === "per_thread") return "Use each thread’s suggested target";

  if (group.suggestion?.kind === "workspace") return `Project “${group.suggestion.projectName}”`;

  if (!group.exists || group.suggestion?.kind === "missing") return "No project · History only";

  if (group.sourceProjectDirectory && group.suggestion?.kind === "create_project") return "No project (suggested)";

  return "Create project from directory";
}

export function ImportThreadChoices({
  draft,
  workerId,
}: {
  draft: ReturnType<typeof useImportDraft>;
  workerId: string;
}) {
  const { projects } = useOverview();
  const { result, disabled, targets, setTargets, all, excluded, included, toggle, offset, pageSize, setOffset } = draft;

  return (
    <View style={{ gap: 12 }}>
      {result?.groups.map((group) => {
        const missing = !group.exists || group.suggestion?.kind === "missing";

        return (
          <SettingChoice
            key={group.directory}
            title={group.directory || "Unknown directory"}
            value={targets[group.directory] ?? ""}
            disabled={disabled}
            description={
              !missing || !group.directory
                ? `${group.threads.toLocaleString("en")} ${group.threads === 1 ? "thread" : "threads"}`
                : "Directory unavailable · History only"
            }
            onChange={(value) => setTargets({ ...targets, [group.directory]: value })}
            options={[
              {
                value: "",
                label: suggestedTarget(group),
              },
              ...(group.suggestion?.kind === "per_thread"
                ? []
                : [
                    {
                      value: "create_project",
                      label:
                        group.suggestion?.kind === "create_project" && group.suggestion.projectName
                          ? `Create project “${group.suggestion.projectName}”`
                          : "Create project from directory",
                      disabled: missing,
                    },
                  ]),
              ...projects
                .filter((p) => !p.nodeId && p.kind !== "scratch")
                .flatMap((p) =>
                  p.workspaces
                    .filter((w) => w.workerId === workerId)
                    .map((w) => ({
                      value: `workspace:${w.id}`,
                      label: p.name,
                      description: w.rootPath,
                      disabled: missing,
                    })),
                ),
              { value: "no_project", label: "No project" },
              { value: "skip", label: group.directory ? "Skip this directory" : "Skip these threads" },
            ]}
          />
        );
      })}
      {result?.candidates.map((thread) => (
        <Checkbox
          key={thread.sourceKey}
          label={thread.title || "Untitled thread"}
          description={[
            agentCliName(thread.agentCli),
            thread.cwd,
            thread.sourceDirectory,
            thread.reason,
            thread.status === "imported" || thread.status === "in_canopy" ? "Already imported" : "",
            thread.flaggedSecrets ? "Secrets masked" : "",
          ]
            .filter(Boolean)
            .join(" · ")}
          checked={
            ["new", "has_new_turns"].includes(thread.status) &&
            (all ? !excluded.includes(thread.sourceKey) : included.includes(thread.sourceKey))
          }
          disabled={disabled || !["new", "has_new_turns"].includes(thread.status)}
          onChange={(selected) => toggle(thread.sourceKey, selected)}
        />
      ))}
      {result && !result.total && <Notice>No threads match these filters.</Notice>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <Button
          title="Previous page"
          disabled={disabled || !offset}
          onPress={() => setOffset(Math.max(0, offset - pageSize))}
        />
        <Button
          title="Next page"
          disabled={disabled || !result || offset + result.candidates.length >= result.total}
          onPress={() => setOffset(offset + pageSize)}
        />
      </View>
    </View>
  );
}
