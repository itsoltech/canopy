<script lang="ts">
  import type { Snippet } from "svelte";
  import { remoteDrafts } from "#lib/features/drafts/remote.svelte.ts";
  import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
  import { keybindings } from "#lib/features/commands/keybindings.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";
  import { useAddProject } from "#lib/features/projects/add/add-project.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { newThreadComposerFocus } from "#lib/features/threads/new-thread-composer-focus.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import SidebarFilters from "./SidebarFilters.svelte";
  import { sidebarQueries } from "./sidebar-search.svelte.ts";
  import SidebarSearch from "./SidebarSearch.svelte";
  import SidebarSort from "./SidebarSort.svelte";
  import SidebarThreads from "./SidebarThreads.svelte";

  /** The Threads view's sidebar: search, sort and filters, project and thread actions, and the thread list. */
  let {
    header,
    currentThreadId,
    currentProjectId,
  }: { header: Snippet; currentThreadId?: string | undefined; currentProjectId?: string | undefined } = $props();

  const overview = useOverview();
  const settings = useSettings();
  const capabilities = useGatewayCapabilities();
  const addProject = useAddProject();
  const query = $derived(sidebarQueries.threads);
  const allowWorkers = $derived(capabilities?.archiveWorkerFilter === true);
  const workerIds = $derived(allowWorkers ? devicePreferences.view.workerIds : []);

  const newThreadHref = $derived(
    currentProjectId && overview.projectChoice(currentProjectId)
      ? `/threads/new?project=${encodeURIComponent(currentProjectId)}`
      : "/threads/new",
  );

  $effect(() => {
    if (!settings.loaded || !webDrafts.ready) return;
    void remoteDrafts.load().catch(() => {});

    return remoteDrafts.subscribe();
  });

  // Warm the threads the search finds; the warm set returns to the list as the sidebar goes.
  $effect(() => {
    const next = query;
    const timer = setTimeout(() => (overview.warmQuery = next), 500);

    return () => clearTimeout(timer);
  });

  $effect(() => () => (overview.warmQuery = ""));

  function focusNewThread(event: MouseEvent & { currentTarget: HTMLAnchorElement }) {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;

    const drawer = event.currentTarget.closest("dialog");
    newThreadComposerFocus.activate(event, window, (focus) => {
      // The narrow sidebar's native dialog returns focus to its opener as navigation closes it.
      return (
        focus.target === document.body ||
        (focus instanceof FocusEvent &&
          !!drawer &&
          !drawer.open &&
          focus.relatedTarget instanceof Node &&
          drawer.contains(focus.relatedTarget))
      );
    });
  }
</script>

<div class="relative isolate shrink-0">
  {@render header()}
  <div class="sidebar-foreground sidebar-inset flex items-center pb-2">
    <SidebarSearch label="Search threads" bind:value={sidebarQueries.threads} />
    <div class="flex shrink-0 items-center">
      <SidebarSort />
      <SidebarFilters {allowWorkers} {workerIds} />
      {#if addProject}<IconButton
          icon="folder-plus"
          label="Add project"
          tooltipOptions={{ hotkey: keybindings.get("new-project")[0] }}
          onclick={() => addProject.show()}
        />{/if}
      <a
        href={newThreadHref}
        class="relative grid size-9 place-items-center rounded-lg text-icon-muted focus-ring hover:bg-zinc-950/5 hover:text-icon-emphasis sm:size-[var(--navigation-control-size,2rem)] dark:hover:bg-white/5 desktop:cursor-default"
        aria-label="New thread"
        data-sveltekit-reset="false"
        onclick={focusNewThread}
        {@attach tooltip("New thread")}
      >
        <Icon name="pencil-square" />
      </a>
    </div>
  </div>
</div>

<nav class="sidebar-foreground sidebar-list min-h-0 flex-1 scroll-stable overflow-y-auto pb-3" aria-label="Threads">
  <PluginPoint target="navigation.sidebar" model={{ section: "threads" }}>
    <SidebarThreads {currentThreadId} {workerIds} {query} />
  </PluginPoint>
</nav>
