<script lang="ts">
  import "./nav-rail.css";
  import { CANOPY_VERSION, releaseChannel } from "@canopy/domain/release/version";
  import { sidebarIdentity } from "@canopy/ui/sidebar-art";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import { keybindings } from "#lib/features/commands/keybindings.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import NavRailItem from "./NavRailItem.svelte";
  import NavRailTools from "./NavRailTools.svelte";
  import { viewMemory } from "./view-memory.svelte.ts";
  import { viewStatus } from "./view-status.ts";
  import { optionalRailViews, railViewIds, views, type ViewId } from "./views.ts";

  /**
   * The desktop rail can expand to show names. Below the macOS title strip the toggle, views and tools scroll
   * together, so in a short window the tools never cover a view.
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
  const gateway = useGatewayCapabilities();
  const viewsId = $props.id();
  const showLabelToggle = $derived(!drawer && devicePreferences.values.showNavigationLabelToggle === "on");

  const visibleViews = $derived(
    railViewIds.filter((id) => {
      if (id === "explore") return settings.tipsEnabled && devicePreferences.view.showExplore;

      if (id === "autoresearch" && !gateway?.confirms(views.autoresearch.home)) return false;

      if (id === "today") return devicePreferences.view.showTodayView && settings.moduleEnabled("threads");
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

  /** Explore always opens the library, even after visiting a specific task. */
  function hrefOf(id: ViewId) {
    if (!enabled(id)) return "/settings/general";

    return id === routeView || id === "explore" ? views[id].home : viewMemory.href(id);
  }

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
    !drawer && "border-r border-divider bg-panel [--rail-row-height:var(--control-chrome)]",
    drawer && labelled ? "w-full" : "w-(--rail-width)",
  ]}
  data-drawer={drawer || undefined}
  style:--rail-channel-gradient={channelGradient ?? "none"}
>
  {#if !drawer}<div class="nav-rail-head hidden h-12 shrink-0" data-window-drag></div>{/if}
  <div
    class={[
      "nav-rail-scroll flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain pt-(--rail-padding)",
      labelled ? "px-(--rail-padding)" : "items-center",
    ]}
  >
    {#if showLabelToggle}
      <NavRailItem
        icon={labelled ? "chevron-left" : "chevron-right"}
        title={labelled ? "Hide labels" : "Show labels"}
        {labelled}
        aria-expanded={labelled}
        aria-controls={viewsId}
        tooltipOptions={{ placement: "right", region: true }}
        onclick={() => devicePreferences.set("navigationLabels", labelled ? "icons" : "labels")}
      />
    {/if}
    <nav
      id={viewsId}
      aria-label="Views"
      class={[
        "flex shrink-0 flex-col gap-(--rail-gap) pb-(--rail-padding)",
        showLabelToggle && "pt-(--rail-padding) pointer-coarse:pt-3",
        !labelled && "items-center pointer-coarse:gap-3",
      ]}
    >
      {#each visibleViews as id (id)}
        <NavRailItem
          title={views[id].label}
          icon={views[id].icon}
          href={hrefOf(id)}
          current={id === view ? (routeView ? "page" : "true") : undefined}
          tooltipOptions={{ placement: "right", hotkey: keybindings.get(views[id].binding)[0] }}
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
        !labelled && "mx-(--rail-padding) items-center",
        drawer && labelled ? "flex-wrap" : "flex-col",
      ]}
    >
      <NavRailTools
        labelled={labelled && !drawer}
        placement={drawer && labelled ? "top-start" : "right-end"}
        {onOpenUsage}
      />
    </div>
  </div>
</div>
