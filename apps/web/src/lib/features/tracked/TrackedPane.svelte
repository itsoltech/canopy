<script lang="ts">
  import "#lib/features/navigation/sidebar-rows.css";
  import type { Snippet } from "svelte";

  /**
   * The shell of a tracked list, in the sidebar and on the narrow page: three zones of which only the middle one
   * scrolls. The toolbar (search, filter chips) and the status bar keep their height whatever they show, and the
   * status bar is a sibling of the scroll area, so nothing covers rows; a status bar with nothing to say is left
   * out. In the sidebar it renders as siblings of the sidebar's column; on a page it fills the height its parent
   * gives it.
   */
  let {
    variant = "sidebar",
    label,
    header,
    toolbar,
    status,
    children,
  }: {
    variant?: "sidebar" | "page";
    /** The list's name for its landmark (`Pull requests`). */
    label: string;
    /** The sidebar's header, above the toolbar. */
    header?: Snippet | undefined;
    /** `TrackedToolbar`; leave it out while the list can't be read at all. */
    toolbar?: Snippet | undefined;
    /** `ListStatusBar`. */
    status?: Snippet | undefined;
    /** The rows (`TrackedList`), or what stands in for them. */
    children: Snippet;
  } = $props();
</script>

{#if variant === "sidebar"}
  <div class="relative isolate shrink-0">
    {@render header?.()}
    {#if toolbar}<div class="sidebar-foreground sidebar-inset pb-1">{@render toolbar()}</div>{/if}
  </div>
  <nav
    class="sidebar-foreground sidebar-list min-h-0 flex-1 scroll-stable overflow-y-auto pb-3 [--tracked-surface:var(--color-panel)]"
    aria-label={label}
  >
    {@render children()}
  </nav>
  {#if status}
    <div
      class="sidebar-foreground sidebar-inset shrink-0 border-t border-divider has-[[data-list-status-empty]]:hidden"
    >
      {@render status()}
    </div>
  {/if}
{:else}
  <div class="flex min-h-0 flex-1 flex-col">
    {#if toolbar}<div class="shrink-0 px-2 pb-1">{@render toolbar()}</div>{/if}
    <nav
      class="sidebar-scale min-h-0 flex-1 scroll-stable overflow-y-auto px-2 pb-4 [--tracked-surface:var(--color-canvas)]"
      aria-label={label}
    >
      {@render children()}
    </nav>
    {#if status}
      <div
        class="sidebar-scale shrink-0 border-t border-divider px-2 pb-[env(safe-area-inset-bottom)] has-[[data-list-status-empty]]:hidden"
      >
        {@render status()}
      </div>
    {/if}
  </div>
{/if}
