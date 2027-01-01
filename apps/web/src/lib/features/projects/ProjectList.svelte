<script lang="ts">
  import "#lib/features/navigation/sidebar-rows.css";
  import { goto } from "$app/navigation";
  import type { ProjectChoice } from "@canopy/domain/projects";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import ProjectAvatar from "#lib/shared/ui/ProjectAvatar.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import { listedProjects, localProjectId, matchesProject, projectHref, projectPlaces } from "./project-list.ts";

  /**
   * The projects of every linked computer, filtered by `query`. Each row names where the project has workspaces and
   * opens its page; a linked computer's own project has no page here and its row does not link. `sidebar` rows are
   * the Projects sidebar's; `page` rows fill the narrow Projects page.
   */
  let {
    variant,
    query = "",
    current,
  }: { variant: "sidebar" | "page"; query?: string; current?: string | undefined } = $props();

  const overview = useOverview();
  const settings = useSettings();
  const all = $derived(listedProjects(overview.projectChoices));
  const projects = $derived(query.trim() ? all.filter((project) => matchesProject(project, query)) : all);

  function projectAction(action: string, href: string | undefined) {
    if (action !== "project.open") return false;

    if (href) void goto(href);

    return true;
  }
</script>

{#snippet sidebarRow(project: ProjectChoice, href: string | undefined, away: string | undefined)}
  {@const active = Boolean(current && project.projectIds.includes(current))}
  {@const rowClass = [
    "sidebar-row sidebar-row-padding flex min-h-11 items-center gap-2.5 rounded-lg py-1.5 pointer-coarse:min-h-12",
    active ? "bg-zinc-950/6 dark:bg-white/8" : href && "hover:bg-zinc-950/4 dark:hover:bg-white/4",
    away && "opacity-50",
  ]}
  {#snippet body()}
    <ProjectAvatar
      name={project.name}
      color={project.color}
      imageBase64={project.imageBase64}
      class="size-6 rounded-md text-[0.625rem]/none"
    />
    <span class="grid min-w-0 flex-1">
      <span class="truncate text-base/5.5 font-medium text-zinc-900 sm:text-sm/5 dark:text-zinc-100"
        >{project.name}</span
      >
      <span class="truncate text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">
        {away ?? projectPlaces(project, overview)}
      </span>
    </span>
  {/snippet}
  {#if href}
    <a {href} aria-current={active ? "page" : undefined} class={[rowClass, "focus-ring"]}>{@render body()}</a>
  {:else}
    <div class={rowClass}>{@render body()}</div>
  {/if}
{/snippet}

{#if variant === "sidebar"}
  <ul role="list" class="grid gap-px">
    {#each projects as project (project.id)}
      {@const id = localProjectId(project)}
      {@const href = id && projectHref(id)}
      {@const away = overview.projectAway(project)}
      <li>
        <PluginPoint
          target="projects.listRow"
          model={{ title: project.name, canOpen: Boolean(href), offline: Boolean(away) }}
          instance={project.id}
          preserveOriginal={Boolean(href)}
          onaction={(action) => projectAction(action, href)}
        >
          {@render sidebarRow(project, href, away)}
        </PluginPoint>
      </li>
    {:else}
      <li class="sidebar-row-padding py-2 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">
        {all.length ? `No projects match “${query.trim()}”.` : "No projects yet."}
      </li>
    {/each}
  </ul>
{:else}
  {#each projects as project (project.id)}
    {@const id = localProjectId(project)}
    {@const href = id && projectHref(id)}
    {@const away = overview.projectAway(project)}
    <PluginPoint
      target="projects.listRow"
      model={{ title: project.name, canOpen: Boolean(href), offline: Boolean(away) }}
      instance={project.id}
      preserveOriginal={Boolean(href)}
      onaction={(action) => projectAction(action, href)}
    >
      <SettingsRow
        title={project.name}
        description={away ?? projectPlaces(project, overview)}
        class={away ? "opacity-50" : undefined}
        {href}
      >
        {#snippet leading()}<ProjectAvatar
            name={project.name}
            color={project.color}
            imageBase64={project.imageBase64}
          />{/snippet}
      </SettingsRow>
    </PluginPoint>
  {:else}
    {#if all.length}
      <SettingsRow title="No matching projects" description={`No project name matches “${query.trim()}”.`} />
    {:else if settings.tipsEnabled}
      <SettingsRow
        title="No projects yet"
        description="Choose a project directory, such as one with invoices. Bots can work without a project."
      >
        {#snippet control()}<ButtonLink size="sm" href="/explore?task=invoices">View example</ButtonLink>{/snippet}
      </SettingsRow>
    {:else}
      <SettingsRow title="No projects yet" />
    {/if}
  {/each}
{/if}
