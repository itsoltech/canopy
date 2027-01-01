<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import PickerRow from "#lib/shared/ui/PickerRow.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import GitSettings from "./GitSettings.svelte";
  import PoolError from "./PoolError.svelte";
  import { gitError, poolGit } from "./git.ts";

  let { projectIds = [], class: className }: { projectIds?: readonly string[]; class?: ClassValue } = $props();
  const capabilities = useGatewayCapabilities();
  const overview = useOverview();
  const supported = $derived(capabilities?.methods?.includes("PoolGit"));

  const projects = $derived(
    overview.ownProjects.filter(
      (p) => p.kind === "project" && !p.archivedAt && (!projectIds.length || projectIds.includes(p.id)),
    ),
  );

  const byName = $derived(Map.groupBy(projects, (item) => item.name));

  function duplicate(item: ui.Project) {
    return (byName.get(item.name)?.length ?? 0) > 1;
  }

  let selected = $state("");

  const project = $derived.by(() => {
    const item = projects.find((p) => p.id === selected);

    return item && duplicate(item) ? { ...item, name: item.name + " · " + item.id.slice(-8) } : item;
  });

  const activeId = $derived(supported ? project?.id : undefined);
  let settings = $state.raw<ui.PoolGitSettings>();
  let error = $state<ReturnType<typeof gitError>>();
  let attempt = $state(0);

  function choose(item: ui.Project) {
    settings = undefined;
    error = undefined;
    selected = item.id;
  }

  $effect(() => {
    const id = activeId;

    if (!id) return;
    void attempt;
    const controller = new AbortController();
    const { signal } = controller;

    void poolGit(id, { action: "get" }, signal)
      .then((value) => {
        if (!signal.aborted) settings = value;
      })
      .catch((cause) => {
        if (!signal.aborted) error = gitError(cause, "Could not load SSH settings. Check the gateway connection.");
      });

    return () => controller.abort();
  });
</script>

{#if supported}
  <SearchPicker
    label="Choose a project for SSH"
    searchLabel="Search projects"
    placeholder="Search projects…"
    items={projects}
    key={(p) => p.id}
    text={(p) => [p.name, p.workspaces[0]?.rootPath, p.id].join(" ")}
    onselect={choose}
    link={projectIds.length ? undefined : { href: "/projects", label: "Manage projects" }}
  >
    {#snippet trigger(props)}
      <Button {...props} icon="git-branch" class={className} loading={!!project && !settings && !error}
        >Manage project SSH</Button
      >
    {/snippet}
    {#snippet option(item, state)}
      <PickerRow
        status={duplicate(item) ? item.id.slice(-8) : undefined}
        selected={state.selected}
        title={item.name}
        detail={item.workspaces[0]?.rootPath || item.id}
      />
    {/snippet}
    {#snippet empty(query)}{query
        ? "No matching projects."
        : projectIds.length
          ? "No active projects in this pool."
          : "Add a project to set up SSH."}{/snippet}
  </SearchPicker>
  {#if project && settings}
    <GitSettings {project} {settings} onchange={(next) => (settings = next)} onexited={() => (selected = "")} />
  {:else if project && error}
    <Dialog open title="Project SSH settings" description={project.name} onexited={() => (selected = "")}>
      <PoolError
        {...error}
        retry={() => {
          error = undefined;
          attempt++;
        }}
      />
    </Dialog>
  {/if}
{/if}
