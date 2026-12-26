export * from "@canopy/client-state/discovery/catalog";

export function taskHref(id: string, project?: string) {
  const params = new URLSearchParams({ task: id });

  if (project) params.set("project", project);

  return `/explore?${params}`;
}
