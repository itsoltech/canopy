<script lang="ts">
  import "./sidebar-rows.css";
  import { CANOPY_VERSION, releaseChannel } from "@canopy/domain/release/version";
  import BotsSidebar from "#lib/features/bots/components/BotsSidebar.svelte";
  import IssuesSidebar from "#lib/features/connectors/IssuesSidebar.svelte";
  import PullRequestsSidebar from "#lib/features/github/PullRequestsSidebar.svelte";
  import PluginLayers from "#lib/features/plugins/host/PluginLayers.svelte";
  import ProjectsSidebar from "#lib/features/projects/ProjectsSidebar.svelte";
  import SidebarCopyJobs from "#lib/features/projects/SidebarCopyJobs.svelte";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import SidebarBackdrop from "./SidebarBackdrop.svelte";
  import SidebarHeader from "./SidebarHeader.svelte";
  import ThreadsSidebar from "./ThreadsSidebar.svelte";
  import type { ViewId } from "./views.ts";

  /**
   * The sidebar beside the navigation rail: the Canopy header and the current view's own content (search, actions,
   * list). It mounts once, either in the desktop column or in the drawer, and only for views that have a sidebar;
   * until the settings load it shows the header alone.
   */
  let {
    view,
    currentThreadId,
    currentProjectId,
  }: { view: ViewId; currentThreadId?: string | undefined; currentProjectId?: string | undefined } = $props();

  const channel = releaseChannel(CANOPY_VERSION);
  const settings = useSettings();

  const content = $derived(
    settings.loaded &&
      (view === "projects" ||
        view === "issues" ||
        view === "pull-requests" ||
        ((view === "threads" || view === "bots") && settings.moduleEnabled(view))),
  );
</script>

{#snippet header()}
  <SidebarBackdrop {channel} />
  <SidebarHeader {channel} />
{/snippet}

<!-- Compact chrome (docs/ui-scale.md): text one step below the pages beside it. -->
<div class="density-chrome sidebar-scale @container relative flex h-full min-w-0 flex-col">
  <PluginLayers target="navigation.sidebar" position="belowContent" />
  {#if content && view === "threads"}
    <ThreadsSidebar {header} {currentThreadId} {currentProjectId} />
  {:else if content && view === "bots"}
    <BotsSidebar {header} />
  {:else if content && view === "projects"}
    <ProjectsSidebar {header} />
  {:else if content && view === "issues"}
    <IssuesSidebar {header} />
  {:else if content && view === "pull-requests"}
    <PullRequestsSidebar {header} />
  {:else}
    <div class="relative isolate shrink-0">{@render header()}</div>
    <div class="flex-1"></div>
  {/if}
  {#if settings.loaded && settings.moduleEnabled("threads")}<SidebarCopyJobs />{/if}
  <PluginLayers target="navigation.sidebar" position="aboveContent" />
</div>

<style>
  .sidebar-scale:has(> :global([data-plugin-layer-placement])) {
    isolation: isolate;
  }
  .sidebar-scale :global(.sidebar-list) {
    padding-inline: var(--sidebar-row-inset) calc(var(--sidebar-row-inset) / 2);
  }
  .sidebar-scale :global(.sidebar-list::-webkit-scrollbar) {
    width: 6px;
  }
  .sidebar-scale :global(.sidebar-list::-webkit-scrollbar-thumb) {
    border-inline-width: 1px;
  }

  /* Keep muted navigation controls and list captions legible in both themes. */
  .sidebar-scale :global(.sidebar-foreground) {
    --theme-zinc-500: color-mix(in srgb, var(--theme-muted) 80%, var(--theme-ink));
    --sidebar-working-light: var(--theme-sky-800);
  }
  :global(.dark) .sidebar-scale :global(.sidebar-foreground) {
    --theme-zinc-400: var(--theme-zinc-500);
  }
</style>
