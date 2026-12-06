import type { ui } from "@canopy/contracts";
import { settingsSearchWords } from "@canopy/ui/settings";
import type { ProjectChoice } from "@canopy/domain/projects";

/** What the project list reads from the overview to place each project. */
export interface ProjectPlaces {
  worker(id: string): Pick<ui.Worker, "name" | "nodeId"> | undefined;
  readonly computers: { readonly size: number };
  machine(nodeId: string): string | undefined;
}

/** Projects of every linked computer, merged by Git origin like the pickers; the No project choice is not listed. */
export const listedProjects = (choices: readonly ProjectChoice[]): ProjectChoice[] =>
  choices.filter((project) => project.kind !== "scratch");

/** This computer's record of a project: its page opens here; a linked computer's own project has none. */
export const localProjectId = (project: ProjectChoice): string | undefined =>
  project.projectIds.find((id) => !id.includes("~"));

export const projectHref = (projectId: string): string => `/projects/${encodeURIComponent(projectId)}`;

/** Every query word in the project's name or a merged record's name, in any order. */
export function matchesProject(project: ProjectChoice, query: string): boolean {
  const text = [project.name, ...project.aliases].join(" ").toLowerCase();

  return settingsSearchWords(query).every((word) => text.includes(word));
}

/** "This computer · Studio", or the workers' names while no computers are linked. */
export function projectPlaces(project: ProjectChoice, overview: ProjectPlaces): string {
  if (project.workspaces.length === 0) return "No workspaces yet";
  const workers = project.workspaces.map((workspace) => overview.worker(workspace.workerId));

  if (overview.computers.size === 0)
    return [...new Set(workers.map((worker) => worker?.name ?? "Unknown worker"))].join(" · ");

  const nodes = [...new Set(workers.map((worker) => worker?.nodeId ?? ""))].sort(
    (a, b) => Number(Boolean(a)) - Number(Boolean(b)),
  );

  return nodes.map((node) => overview.machine(node) ?? "This computer").join(" · ");
}
