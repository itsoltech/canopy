import { useState } from "react";
import type { ImportProject } from "@canopy/contracts";
import { Checkbox } from "../../ui/Checkbox";
import { Button, Notice } from "../../ui/components";
import { SettingsGroup } from "../settings/SettingsGroup";
import type { useImportProjects } from "./useImportProjects";

type Selection = ReturnType<typeof useImportProjects>;

function projectStatus(project: ImportProject, selection: Selection) {
  const saved = selection.saved.get(project.directory);

  if (saved) return saved;
  const existing = selection.existing.get(project.directory);

  if (existing) return `Already in “${existing}”`;

  if (!project.available) return "Directory unavailable on this worker";

  if (selection.failed.has(project.directory)) return "Could not add project";

  return "";
}

export function ImportProjectChoices({
  projects,
  selection,
  importing,
}: {
  projects: readonly ImportProject[];
  selection: Selection;
  importing: boolean;
}) {
  const [visible, setVisible] = useState(25);
  const disabled = selection.busy || selection.disabled || importing;

  return (
    <SettingsGroup
      title="T3 Code projects"
      description="Add projects to this worker, including projects with no threads."
      actions={
        <Button
          title={projects.length === 1 ? "Add project" : "Add projects"}
          disabled={disabled || !selection.count}
          busy={selection.busy}
          onPress={() => void selection.add()}
        />
      }
    >
      {selection.disabled && <Notice>Reconnect to this worker to add projects.</Notice>}
      {!selection.busy && selection.hasFailures && (
        <Notice error>Canopy couldn’t add every project. Check the marked directories on the worker and retry.</Notice>
      )}
      {projects.length > 1 && (
        <Checkbox
          label="Select all projects"
          description={`${selection.count.toLocaleString("en")} selected`}
          checked={selection.allSelected}
          disabled={disabled || !selection.available}
          onChange={selection.selectAll}
        />
      )}
      {projects.slice(0, visible).map((project) => {
        const available =
          project.available && !selection.saved.has(project.directory) && !selection.existing.has(project.directory);

        const status = projectStatus(project, selection);

        return (
          <Checkbox
            key={project.directory}
            label={project.name || project.directory || "Untitled project"}
            description={[project.directory, status].filter(Boolean).join(" · ")}
            checked={available && selection.chosen.has(project.directory)}
            disabled={disabled || !available}
            onChange={(checked) => selection.toggle(project.directory, checked)}
          />
        );
      })}
      {projects.length > visible && <Button title="Show more projects" onPress={() => setVisible(visible + 25)} />}
    </SettingsGroup>
  );
}
