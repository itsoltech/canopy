<script lang="ts">
  import "./nav-rail.css";
  import { CANOPY_VERSION, releaseChannel } from "@canopy/domain/release/version";
  import { sidebarIdentity } from "@canopy/ui/sidebar-art";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import { keybindings } from "#lib/features/commands/keybindings.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import NavRailItem from "./NavRailItem.svelte";
  import NavRailTools from "./NavRailTools.svelte";
  import { viewMemory } from "./view-memory.svelte.ts";
  import { viewStatus } from "./view-status.ts";
  import { optionalRailViews, viewIds, views, type ViewId } from "./views.ts";

  /**
   * The navigation rail: on windowed macOS a window title strip on top clears the traffic lights; elsewhere the visible
   * views start directly with compact top padding, followed by the tools at the bottom. Below any top strip the views
   * and tools scroll together, so in a short window the tools never cover a view.
   * `routeView`: the view of the current route; `view`: the one highlighted (the remembered view on routes without
   * one). In the drawer it stands beside the sidebar and `onchoose` lets the shell keep the drawer open; for a view
   * without a sidebar it fills the drawer alone, `labelled`, its views as rows with their names.
   */
  let {
    view,
    routeView,
    drawer = false,
    labelled = false,
    onchoose,
    onOpenUsage,
  }: {
    view: ViewId;
    routeView: ViewId | undefined;
    drawer?: boolean;
    labelled?: boolean;
    onchoose?: ((view: ViewId) => void) | undefined;
    onOpenUsage: () => void;
  } = $props();

  const overview = useOverview();
  const settings = useSettings();

  const visibleViews = $derived(
    viewIds.filter((id) => {
      const choice = optionalRailViews.find(({ view }) => view.id === id);

      return !choice || devicePreferences.values[choice.preference] === "on";
    }),
  );

  const channelGradient = sidebarIdentity[releaseChannel(CANOPY_VERSION)].gradient;

  // Unread bot messages and running executions mark the Bots item.
  $effect(() => (settings.loaded && settings.moduleEnabled("bots") ? botList.use() : undefined));

  const enabled = (id: ViewId) => {
    const module = views[id].module;

    return !module || !settings.loaded || settings.moduleEnabled(module);
  };

  /** A turned-off module leads to the setting that turns it on; choosing the active view again goes to its home. */
  const hrefOf = (id: ViewId) =>
    !enabled(id) ? "/settings/general" : id === routeView ? views[id].home : viewMemory.href(id);

  /** A click the router follows here; one with a modifier or another button opens elsewhere and leaves the drawer be. */
  const followed = (event: MouseEvent) =>
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey;
</script>

<div
  class={[
    "nav-rail density-chrome flex h-full shrink-0 flex-col",
    !drawer && "border-r border-divider bg-panel",
    labelled ? "w-full" : "w-(--rail-width)",
  ]}
  data-drawer={drawer || undefined}
  style:--rail-channel-gradient={channelGradient ?? "none"}
>
  {#if !drawer}<div class="nav-rail-head hidden h-12 shrink-0" data-window-drag></div>{/if}
  <div
    class={[
      "nav-rail-scroll flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pt-(--rail-padding)",
      labelled ? "px-2" : "items-center",
    ]}
  >
    <nav
      aria-label="Views"
      class={[
        "flex shrink-0 flex-col gap-(--rail-gap) pb-(--rail-padding)",
        !labelled && "items-center pointer-coarse:gap-3",
      ]}
    >
      {#each visibleViews as id (id)}
        <NavRailItem
          definition={views[id]}
          href={hrefOf(id)}
          current={id === view ? (routeView ? "page" : "true") : undefined}
          hotkey={keybindings.get(views[id].binding)[0]}
          disabled={!enabled(id)}
          {labelled}
          status={viewStatus(overview, id, enabled(id))}
          onclick={onchoose &&
            ((event) => {
              if (followed(event)) onchoose(id);
            })}
        />
      {/each}
    </nav>
    <div
      class={[
        "relative mt-auto flex shrink-0 gap-(--rail-gap) self-stretch border-t border-divider py-(--rail-padding) pointer-coarse:gap-3",
        labelled ? "flex-wrap" : "mx-(--rail-padding) flex-col items-center",
      ]}
    >
      <NavRailTools placement={labelled ? "top-start" : "right-end"} {onOpenUsage} />
    </div>
  </div>
</div>
