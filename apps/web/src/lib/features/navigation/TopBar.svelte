<script lang="ts">
  import type { Snippet } from "svelte";
  import { usePalette } from "#lib/features/commands/commands.svelte.ts";
  import SearchCommandsButton from "./SearchCommandsButton.svelte";
  import HeaderNavigation from "./HeaderNavigation.svelte";

  /**
   * Page top bar: menu button on small screens (sidebar toggle on desktop), breadcrumb, actions on the right
   * (no border). The search button opens the command palette where there is no Mod+K to press
   * (narrow or touch screens). It is a macOS window title strip in every sidebar state; when the sidebar is
   * hidden, it also leaves room for the traffic lights (routes/layout.css).
   */
  let {
    children,
    actions,
    description,
    workspace,
  }: { children: Snippet; actions?: Snippet; description?: string; workspace?: Snippet } = $props();

  const descriptionId = $props.id();
  const palette = usePalette();
</script>

<div
  class={[
    "app-topbar flex h-(--app-bar-height) shrink-0 items-center gap-(--app-bar-gap) [anchor-name:--toast-header] sm:px-(--app-bar-padding)",
    workspace ? "@container/workspace-bar bg-chrome px-1 max-sm:gap-1" : "px-2",
  ]}
  data-window-titlebar
  data-workspace-header={workspace ? "" : undefined}
>
  <HeaderNavigation />
  <nav
    aria-label="Breadcrumb"
    aria-describedby={description ? descriptionId : undefined}
    class={workspace ? "shrink-0 sm:pr-1" : "min-w-0 flex-1"}
  >
    <ol
      role="list"
      class="flex min-w-0 items-center gap-(--app-bar-gap) text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400 [&_[aria-current=page]]:text-zinc-950 dark:[&_[aria-current=page]]:text-white"
    >
      {@render children()}
    </ol>
    {#if description}<span id={descriptionId} class="sr-only">{description}</span>{/if}
  </nav>
  {#if workspace}
    <div class="h-full min-w-0 flex-1 self-end pt-(--workspace-tab-inset)">
      {@render workspace()}
    </div>
  {/if}
  {#if palette || actions}
    <div class="flex shrink-0 items-center gap-1">
      {#if palette && !workspace}
        <SearchCommandsButton />
      {/if}
      {@render actions?.()}
    </div>
  {/if}
</div>
