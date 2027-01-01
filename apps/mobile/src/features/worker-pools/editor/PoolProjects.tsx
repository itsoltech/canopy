import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { useOverview } from "../../../state/overview";
import { Notice } from "../../../ui/components";
import { SettingChoice, SettingsRow } from "../../settings/SettingsGroup";
import { PoolGitButton } from "../PoolGitSettings";
import { isPoolProject } from "../pools";

export function usePoolProjects() {
  const { projects, loaded } = useOverview();
  const active = projects.filter(isPoolProject);
  const counts = new Map<string, number>();

  for (const { name } of active) counts.set(name, (counts.get(name) ?? 0) + 1);

  const options = active.map(({ id, name }) => ({
    id,
    name: counts.get(name) === 1 ? name : name + " · " + id.slice(-8),
  }));

  return { active, options, loaded };
}

export function ProjectScope({ pool }: { pool: ui.WorkerPool }) {
  const { options } = usePoolProjects();
  const names = new Map(options.map(({ id, name }) => [id, name]));

  const scope = pool.projectIds.length
    ? pool.projectIds.map((id) => names.get(id) || id).join(", ")
    : "All current and future projects";

  return <SettingsRow title="Projects" description={scope} />;
}

// SSH settings are saved per project, independently of the pool draft.
export function ProjectGitAccess({ pool }: { pool?: ui.WorkerPool }) {
  const { active, options, loaded } = usePoolProjects();
  const [picked, setPicked] = useState("");
  const allowed = options.filter((item) => !pool?.projectIds.length || pool.projectIds.includes(item.id));
  const projectId = allowed.length === 1 ? allowed[0]?.id : picked;
  const project = active.find((item) => item.id === projectId && allowed.some((option) => option.id === item.id));

  if (!loaded) return <Notice>Loading projects…</Notice>;

  if (!allowed.length) return <Notice>Add a project on this gateway to set up SSH.</Notice>;

  const description = pool
    ? "Changes apply to this project across all pools, even if you cancel this wizard."
    : "Changes apply to this project across all pools.";

  const button = project && <PoolGitButton key={project.id} project={project} />;

  if (allowed.length === 1 && project)
    return (
      <SettingsRow title={allowed[0]?.name ?? project.name} description={description}>
        {button}
      </SettingsRow>
    );

  return (
    <>
      <SettingChoice
        compact
        title="Project for SSH settings"
        options={allowed.map((item) => ({ value: item.id, label: item.name, wrapLabel: true }))}
        search={allowed.length > 6 ? "Find a project" : undefined}
        value={project?.id ?? "Choose a project"}
        onChange={setPicked}
      />
      {project && <Notice>{description}</Notice>}
      {button}
    </>
  );
}
