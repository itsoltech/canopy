<script lang="ts">
  import { untrack } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import { NAV_RAIL_WIDTH } from "@canopy/domain";
  import Drawer from "#lib/shared/ui/Drawer.svelte";
  import NavRail from "./NavRail.svelte";
  import type { ShellView } from "./shell-view.svelte.ts";
  import SidebarColumn from "./SidebarColumn.svelte";
  import type { SidebarLayout } from "./sidebar-layout.svelte.ts";
  import ViewSidebar from "./ViewSidebar.svelte";

  /**
   * The rail and the view's sidebar. From `lg` they are columns: the rail always, the sidebar for views that have one.
   * Below it both live in the drawer side by side; for a view without a sidebar the drawer holds only the views, as
   * labelled rows, and no sidebar extensions mount. Only one copy mounts at a time: mounting both made every list in
   * the sidebar (threads, archived pages, …) load twice. The page's `--rail-width` is 0 below `lg`; inside the drawer
   * the rail sets its own, so the sidebar header beside it clears the macOS window controls by the same amount.
   */
  let {
    shell,
    sidebar,
    wide,
    menuOpen = $bindable(false),
    currentThreadId,
    currentProjectId,
    onOpenUsage,
    onOpenActivity,
  }: {
    shell: ShellView;
    sidebar: SidebarLayout;
    wide: boolean;
    menuOpen?: boolean;
    currentThreadId?: string | undefined;
    currentProjectId?: string | undefined;
    onOpenUsage: () => void;
    onOpenActivity: () => void;
  } = $props();

  // Choosing a view in the drawer keeps it open until it closes or the user acts in the sidebar.
  $effect(() => {
    if (!menuOpen) untrack(() => shell.releaseDrawer());
  });

  const releaseOnUse: Attachment<HTMLElement> = (node) => {
    const release = () => shell.releaseDrawer();
    node.addEventListener("pointerdown", release, true);
    node.addEventListener("keydown", release, true);

    return () => {
      node.removeEventListener("pointerdown", release, true);
      node.removeEventListener("keydown", release, true);
    };
  };
</script>

{#if wide}
  <div class="flex shrink-0 max-lg:hidden">
    <NavRail view={shell.view} routeView={shell.routeView} {onOpenUsage} {onOpenActivity} />
  </div>
  {#if shell.hasSidebar}
    <SidebarColumn {sidebar}>
      <ViewSidebar view={shell.view} {currentThreadId} {currentProjectId} />
    </SidebarColumn>
  {/if}
{/if}
<Drawer bind:open={menuOpen} label="Navigation" wide={shell.hasSidebar}>
  {#if !wide && shell.hasSidebar}
    <div class="flex h-full min-h-0" style:--rail-width={`${NAV_RAIL_WIDTH}px`}>
      <NavRail
        view={shell.view}
        routeView={shell.routeView}
        drawer
        onchoose={(view) => shell.holdDrawer(view)}
        {onOpenUsage}
        {onOpenActivity}
      />
      <div class="min-w-0 flex-1 border-l border-divider" {@attach releaseOnUse}>
        <ViewSidebar view={shell.view} {currentThreadId} {currentProjectId} />
      </div>
    </div>
  {:else if !wide}
    <NavRail
      view={shell.view}
      routeView={shell.routeView}
      drawer
      labelled
      onchoose={(view) => shell.holdDrawer(view)}
      {onOpenUsage}
      {onOpenActivity}
    />
  {/if}
</Drawer>
